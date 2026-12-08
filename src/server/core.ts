import type { Request, RequestHandler, Response } from 'express';
import type { Pool } from 'pg';
import type { z } from 'zod';
import { DomainError, identifier, type Plan } from '../shared/domain';
import type { Database } from './db';
import type { ImageStore } from './images';

export interface Bindings {
  DB: Database;
  AUTH_DB: Pool;
  IMAGES?: ImageStore;
  PUBLIC_IMAGE_ORIGIN?: string;
  APP_ENV: 'local' | 'staging' | 'production';
  APP_URL?: string;
  SUPPORT_NAME?: string;
  SUPPORT_EMAIL?: string;
  SUPPORT_PHONE?: string;
  N8N_CHAT_URL?: string;
  N8N_CHAT_AUTHORIZATION?: string;
  N8N_CHAT_DAILY_LIMIT?: string;
  SUPPORT_AI_URL?: string;
  SUPPORT_AI_MODEL?: string;
  SUPPORT_AI_KEY?: string;
  AUTH_SECRET: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  EMAIL_MODE?: string;
  EMAIL_API_KEY?: string;
  EMAIL_API_URL?: string;
  EMAIL_FROM?: string;
  GMAIL_SEND?: (message: { to: string; subject: string; text: string }) => Promise<void>;
  AI?: Ai;
  AI_PROVIDER?: string;
  AI_MODEL?: string;
  AI_API_KEY?: string;
  AI_BASE_URL?: string;
}

declare global {
  namespace Express {
    interface Locals {
      bindings: Bindings;
    }
  }
}

export interface AppContext {
  req: Request;
  res: Response;
  env: Bindings;
}

export const route = (handle: (context: AppContext) => unknown): RequestHandler => {
  return (req, res) => handle({ req, res, env: res.locals.bindings });
};

export function requestUrl(req: Request, appUrl?: string) {
  const origin = appUrl ? new URL(appUrl).origin : `${req.protocol}://${req.get('host') ?? 'localhost'}`;
  return new URL(origin + req.originalUrl);
}
export interface StoreRow {
  id: string;
  slug: string;
  name: string;
  owner_id: string;
  owner_name: string;
  phone: string;
  category: string;
  gstin: string | null;
  plan: Plan;
  product_limit: number;
}

export const now = () => Math.floor(Date.now() / 1000);
export const id = () => crypto.randomUUID();
export const isLocal = (c: AppContext) =>
  c.env.APP_ENV === 'local' && ['localhost', '127.0.0.1', '[::1]'].includes(requestUrl(c.req).hostname);

export async function json<T>(c: AppContext, schema: z.ZodType<T>) {
  if (c.req.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw new DomainError('Send a JSON request.');
  const result = schema.safeParse(c.req.body);
  if (!result.success)
    throw new DomainError(
      'Check the submitted fields.',
      400,
      result.error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
    );
  return result.data;
}

export function visitor(c: AppContext) {
  const cookie = c.req
    .get('cookie')
    ?.split(/;\s*/)
    .find((part) => part.startsWith('cm_visitor='));
  const existing = identifier.safeParse(cookie?.slice('cm_visitor='.length));
  if (existing.success) return existing.data;
  const key = id();
  c.res.cookie('cm_visitor', key, {
    httpOnly: true,
    sameSite: 'lax',
    secure: !isLocal(c),
    path: '/',
    maxAge: 86_400_000,
  });
  return key;
}

export async function publicStore(c: AppContext) {
  const store = await c.env.DB.prepare('SELECT * FROM stores WHERE slug=$1')
    .bind(c.req.params.slug)
    .first<StoreRow>();
  if (!store) throw new DomainError('Storefront not found.', 404);
  return store;
}

export async function countProducts(db: Database, storeId: string) {
  return (
    (await db
      .prepare('SELECT COUNT(*) AS total FROM published_products WHERE store_id=$1')
      .bind(storeId)
      .first<number>('total')) ?? 0
  );
}

export function lockStore(db: Database, storeId: string) {
  return db.prepare('SELECT id FROM stores WHERE id=$1 FOR UPDATE').bind(storeId);
}

export async function consume(db: Database, key: string, weight: number, cap: number, expiry: number) {
  if (weight > cap) throw new DomainError('Usage limit reached. Try again after the limit resets.', 429);
  const result = await db
    .prepare(`INSERT INTO ai_counters(counter_key, used, expires_at) VALUES ($1,$2,$3)
    ON CONFLICT(counter_key) DO UPDATE SET used=ai_counters.used+excluded.used
    WHERE ai_counters.used+excluded.used<=$4 RETURNING used`)
    .bind(key, weight, expiry, cap)
    .first();
  if (!result) throw new DomainError('Usage limit reached. Try again after the limit resets.', 429);
}

export function dbError(error: unknown): never {
  const detail = error instanceof Error ? error.message : '';
  if (detail.includes('product_limit'))
    throw new DomainError('This change would exceed the store’s combined product limit.', 409);
  if (detail.includes('duplicate_product') || detail.includes('identity_key'))
    throw new DomainError('Duplicate product SKU or name and variant in this store.', 409);
  throw error;
}
