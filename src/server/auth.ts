import { betterAuth } from 'better-auth';
import { fromNodeHeaders } from 'better-auth/node';
import { emailOTP } from 'better-auth/plugins';
import { DomainError } from '../shared/domain';
import { type AppContext, type Bindings, isLocal, now, requestUrl, type StoreRow, visitor } from './core';
import type { Database } from './db';

function emailApiUrl(env: Bindings) {
  if (env.EMAIL_MODE !== 'api' || !env.EMAIL_API_URL || !env.EMAIL_API_KEY || !env.EMAIL_FROM) return null;
  const url = URL.parse(env.EMAIL_API_URL);
  return url?.protocol === 'https:' && !url.username && !url.password ? url : null;
}

export function integrations(c: AppContext) {
  const env = c.env;
  const local = isLocal(c);
  return {
    google: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    supplierEmailVerification: !local,
    email:
      env.EMAIL_MODE === 'local-inbox' && local
        ? 'local-inbox'
        : (env.EMAIL_MODE === 'gmail' && local && env.GMAIL_SEND) || emailApiUrl(env)
          ? 'api'
          : 'disabled',
  } as const;
}

export function auth(c: AppContext, onVerificationDeliveryError?: (error: DomainError) => void) {
  const env = c.env;
  if (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32 || (!isLocal(c) && !env.APP_URL)) {
    throw new DomainError('Account service needs environment configuration.', 503);
  }
  const config = integrations(c);
  const baseURL = env.APP_URL || requestUrl(c.req).origin;
  return betterAuth({
    appName: 'CatalogMatchAI',
    database: env.AUTH_DB,
    baseURL,
    secret: env.AUTH_SECRET,
    advanced: { useSecureCookies: !isLocal(c), ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
    trustedOrigins: [baseURL],
    rateLimit: { enabled: true, storage: 'database', modelName: 'rateLimit', window: 60, max: 55 },
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      requireEmailVerification: config.supplierEmailVerification,
    },
    emailVerification: {
      sendOnSignUp: config.supplierEmailVerification,
      sendOnSignIn: config.supplierEmailVerification,
      async sendVerificationEmail({ user, url }) {
        try {
          await sendEmail(
            c,
            user.email,
            'Verify your CatalogMatchAI account',
            `Open this link to verify your account: ${url}`,
          );
        } catch (error) {
          if (error instanceof DomainError) onVerificationDeliveryError?.(error);
          throw error;
        }
      },
    },
    socialProviders: config.google
      ? { google: { clientId: env.GOOGLE_CLIENT_ID ?? '', clientSecret: env.GOOGLE_CLIENT_SECRET ?? '' } }
      : {},
    plugins: [
      emailOTP({
        expiresIn: 300,
        allowedAttempts: 3,
        storeOTP: 'hashed',
        async sendVerificationOTP({ email, otp, type }) {
          if (type !== 'sign-in') throw new DomainError('Use the sign-in code flow.');
          if (config.email === 'local-inbox') {
            await env.DB.prepare(`INSERT INTO local_inbox(visitor_id,email,code,expires_at) VALUES ($1,$2,$3,$4)
            ON CONFLICT(visitor_id,email) DO UPDATE SET code=excluded.code,expires_at=excluded.expires_at`)
              .bind(visitor(c), email.toLowerCase(), otp, now() + 300)
              .run();
          } else {
            await sendEmail(
              c,
              email,
              'Your CatalogMatchAI sign-in code',
              `Your sign-in code is ${otp}. It expires in five minutes.`,
            );
          }
        },
      }),
    ],
  });
}

async function sendEmail(c: AppContext, to: string, subject: string, text: string) {
  if (c.env.EMAIL_MODE === 'gmail' && isLocal(c) && c.env.GMAIL_SEND) {
    try {
      await c.env.GMAIL_SEND({ to, subject, text });
      return;
    } catch {
      throw new DomainError('Email delivery is temporarily unavailable.', 503);
    }
  }
  const { EMAIL_API_KEY, EMAIL_FROM } = c.env;
  const url = emailApiUrl(c.env);
  if (!url) throw new DomainError('Email delivery is not configured.', 503);
  const result = await fetch(url, {
    method: 'POST',
    redirect: 'manual',
    headers: { authorization: `Bearer ${EMAIL_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: EMAIL_FROM, to: [to], subject, text }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  await result?.body?.cancel().catch(() => undefined);
  if (!result?.ok) throw new DomainError('Email delivery is temporarily unavailable.', 503);
}

export const session = (c: AppContext) => auth(c).api.getSession({ headers: fromNodeHeaders(c.req.headers) });

export async function hasBusinessLogin(db: Database, userId: string) {
  return Boolean(
    await db
      .prepare(`SELECT 1 FROM account WHERE "userId"=$1
      AND (("providerId"='credential' AND password IS NOT NULL) OR "providerId"='google') LIMIT 1`)
      .bind(userId)
      .first(),
  );
}

export async function user(c: AppContext) {
  const current = await session(c);
  if (!current) throw new DomainError('Sign in to continue.', 401);
  return current.user;
}
export async function seller(c: AppContext) {
  const actor = await user(c);
  const store = await c.env.DB.prepare('SELECT * FROM stores WHERE owner_id=$1').bind(actor.id).first<StoreRow>();
  if (!store) throw new DomainError('Complete your business profile first.', 403);
  return store;
}
export async function admin(c: AppContext) {
  const actor = await user(c);
  const role = await c.env.DB.prepare('SELECT user_id FROM admins WHERE user_id=$1').bind(actor.id).first();
  if (!role) throw new DomainError('Administrator access is required.', 403);
  return actor;
}
