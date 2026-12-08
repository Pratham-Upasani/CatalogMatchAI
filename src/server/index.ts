import { Buffer } from 'node:buffer';
import { fromNodeHeaders } from 'better-auth/node';
import express, { type ErrorRequestHandler, Router } from 'express';
import { z } from 'zod';
import { businessSchema, DomainError, emailField, normalize, planSchema, plans } from '../shared/domain';
import { suggestMapping } from '../shared/imports';
import { mapWithModel } from './ai/mapping';
import { configuredProvider } from './ai/provider';
import { admin, auth, hasBusinessLogin, integrations, seller, session, user } from './auth';
import catalogue from './catalogue';
import {
  type Bindings,
  countProducts,
  dbError,
  id,
  isLocal,
  json,
  lockStore,
  now,
  requestUrl,
  route,
  type StoreRow,
  visitor,
} from './core';
import { imageRoutes } from './image-routes';
import publicRoutes, { rateLimits } from './public';
import supportChat from './support-chat';

const requestLimit = 160_000;
const utcDay = "((CURRENT_TIMESTAMP AT TIME ZONE 'UTC')::date)::text";

const apiError: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof DomainError)
    return res.status(error.status).json({ error: error.message, details: error.details });
  if (error?.status === 413) return res.status(413).json({ error: 'Request exceeds the allowed size.' });
  if (error?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Check the submitted fields.' });
  if (error instanceof z.ZodError) return res.status(400).json({ error: 'Invalid request.' });
  if (error?.status === 400 || error?.status === 415)
    return res.status(error.status).json({ error: 'Invalid request.' });
  console.error('Request failed', req.method, req.path, error instanceof Error ? error.name : 'unknown');
  if (res.locals.bindings?.APP_ENV === 'local')
    console.error(error instanceof Error ? error.stack : String(error));
  return res.status(500).json({ error: 'Something went wrong. Please try again.' });
};

const authRoute = route(async (c) => {
  // Better Auth suppresses delivery errors. They can be shown after it checks the password.
  let deliveryError: DomainError | undefined;
  const handler = auth(c, (error) => {
    deliveryError = error;
  });
  const body = Buffer.isBuffer(c.req.body) ? Uint8Array.from(c.req.body) : undefined;
  const response = await handler.handler(
    new Request(requestUrl(c.req, c.env.APP_ENV === 'local' ? undefined : c.env.APP_URL), {
      method: c.req.method,
      headers: fromNodeHeaders(c.req.headers),
      body: c.req.method === 'POST' ? body : undefined,
    }),
  );
  if (
    deliveryError &&
    c.req.method === 'POST' &&
    c.req.path === '/auth/sign-in/email' &&
    response.status === 403
  ) {
    await response.body?.cancel();
    throw deliveryError;
  }
  for (const [name, value] of response.headers) if (name !== 'set-cookie') c.res.set(name, value);
  for (const cookie of response.headers.getSetCookie()) c.res.append('Set-Cookie', cookie);
  c.res.status(response.status).end(Buffer.from(await response.arrayBuffer()));
});

export function createApp(bindings: Bindings | ((req: express.Request, res: express.Response) => Bindings)) {
  const app = express();
  const api = Router();
  app.disable('x-powered-by');
  app.set('query parser', 'simple');

  api.use((req, res, next) => {
    res.locals.bindings = typeof bindings === 'function' ? bindings(req, res) : bindings;
    res.set({
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    });
    const origin = req.get('origin');
    const { APP_ENV, APP_URL } = res.locals.bindings;
    if (
      origin &&
      origin !== requestUrl(req, APP_ENV === 'local' ? undefined : APP_URL).origin &&
      origin !== APP_URL
    )
      throw new DomainError('Cross-origin request rejected.', 403);
    next();
  });

  api.get('/auth/*endpoint', authRoute);
  api.post('/auth/*endpoint', express.raw({ type: () => true, limit: requestLimit, inflate: false }), authRoute);
  api.use(imageRoutes());
  api.use(express.json({ limit: requestLimit, strict: false }));
  api.use(supportChat);

  api.get('/health', (_req, res) => res.json({ ok: true }));
  api.get(
    '/contact',
    route(({ env, res }) =>
      res.json({
        name: env.SUPPORT_NAME?.trim() ?? '',
        email: env.SUPPORT_EMAIL?.trim() ?? '',
        phone: env.SUPPORT_PHONE?.trim() ?? '',
      }),
    ),
  );
  api.get(
    '/integrations',
    route((c) =>
      c.res.json({
        ...integrations(c),
        ai: configuredProvider(c.env) ? 'live-configured' : 'simulated',
        payments: 'disabled',
      }),
    ),
  );
  api.get(
    '/me',
    route(async (c) => {
      const current = await session(c);
      if (!current) return c.res.json({ user: null, store: null, admin: false, businessAccount: false });
      const db = c.env.DB;
      const [store, role, businessAccount] = await Promise.all([
        db
          .prepare(`SELECT s.id,s.slug,s.name,s.owner_name AS "ownerName",
          (SELECT COUNT(*) FROM catalogues c WHERE c.store_id=s.id) AS "catalogueCount"
          FROM stores s WHERE s.owner_id=$1`)
          .bind(current.user.id)
          .first(),
        db.prepare('SELECT user_id FROM admins WHERE user_id=$1').bind(current.user.id).first(),
        hasBusinessLogin(db, current.user.id),
      ]);
      return c.res.json({ user: current.user, store, admin: Boolean(role), businessAccount });
    }),
  );
  api.post(
    '/local/inbox',
    route(async (c) => {
      if (!isLocal(c) || integrations(c).email !== 'local-inbox')
        throw new DomainError('Endpoint not found.', 404);
      const { email } = await json(c, z.object({ email: emailField }));
      const code = await c.env.DB.prepare(
        'SELECT code FROM local_inbox WHERE visitor_id=$1 AND email=$2 AND expires_at>$3',
      )
        .bind(visitor(c), email.toLowerCase(), now())
        .first<string>('code');
      if (!code) throw new DomainError('Send a code to this browser’s test inbox first.', 404);
      return c.res.json({ code });
    }),
  );
  api.post(
    '/seller/store',
    route(async (c) => {
      const actor = await user(c);
      const business = await json(c, businessSchema);
      const base =
        normalize(business.name)
          .replace(/[^a-z0-9 ]/g, '')
          .trim()
          .replace(/ +/g, '-')
          .slice(0, 65)
          .replace(/-$/, '') || 'store';
      const db = c.env.DB;
      if (!(await hasBusinessLogin(db, actor.id))) {
        const existing = await db
          .prepare('SELECT id,slug,name FROM stores WHERE owner_id=$1')
          .bind(actor.id)
          .first();
        if (existing) return c.res.json({ store: existing });
        throw new DomainError('Create a business account to open a storefront.', 403);
      }
      for (let attempt = 0; attempt < 4; attempt++) {
        const slug = attempt ? `${base}-${id().slice(0, 8)}` : base;
        const created = await db
          .prepare(`INSERT INTO stores(id,owner_id,slug,name,owner_name,phone,category,gstin,product_limit)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING id,slug,name`)
          .bind(
            id(),
            actor.id,
            slug,
            business.name,
            business.ownerName,
            business.phone,
            business.category,
            business.gstin || null,
            plans.free.products,
          )
          .first();
        if (created) return c.res.status(201).json({ store: created });
        const existing = await db
          .prepare('SELECT id,slug,name FROM stores WHERE owner_id=$1')
          .bind(actor.id)
          .first();
        if (existing) return c.res.json({ store: existing });
      }
      throw new DomainError('Could not allocate a storefront. Try again.', 409);
    }),
  );
  api.get(
    '/seller/store',
    route(async (c) => {
      const store = await seller(c);
      const db = c.env.DB;
      const [productCount, pending, usage] = await Promise.all([
        countProducts(db, store.id),
        db
          .prepare("SELECT COUNT(*) AS total FROM enquiries WHERE store_id=$1 AND status='pending'")
          .bind(store.id)
          .first<number>('total'),
        db
          .prepare(`SELECT provider,turns,model_calls,input_tokens,output_tokens,estimated_calls FROM ai_usage
        WHERE store_id=$1 AND day=${utcDay} ORDER BY provider`)
          .bind(store.id)
          .all(),
      ]);
      return c.res.json({ store, productCount, pending, aiUsage: usage.results, plan: plans[store.plan] });
    }),
  );
  api.post(
    '/seller/import-mapping',
    route(async (c) => {
      const store = await seller(c);
      const { headers } = await json(c, z.object({ headers: z.array(z.string().max(120)).min(1).max(100) }));
      const provider = configuredProvider(c.env);
      if (!provider) return c.res.json({ mapping: suggestMapping(headers), mode: 'header matching' });
      const usage = await rateLimits(c, store, visitor(c), provider.name);
      return c.res.json(await mapWithModel(headers, provider, usage));
    }),
  );
  api.get(
    '/admin/stores',
    route(async (c) => {
      await admin(c);
      const { results } = await c.env.DB.prepare(`SELECT s.id,s.slug,s.name,s.category,s.plan,s.product_limit,
      (SELECT COUNT(*) FROM published_products p WHERE p.store_id=s.id) AS product_count,
      (SELECT COALESCE(SUM(turns),0)::bigint FROM ai_usage a WHERE a.store_id=s.id AND a.day=${utcDay}) AS ai_turns,
      (SELECT COALESCE(SUM(input_tokens+output_tokens),0)::bigint FROM ai_usage a WHERE a.store_id=s.id AND a.day=${utcDay}) AS ai_tokens
      FROM stores s ORDER BY s.created_at DESC,s.id LIMIT 100`).all();
      return c.res.json({ stores: results });
    }),
  );
  api.patch(
    '/admin/stores/:id/plan',
    route(async (c) => {
      const actor = await admin(c);
      const { plan } = await json(c, z.object({ plan: planSchema }));
      const storeId = String(c.req.params.id);
      const db = c.env.DB;
      const result = await db
        .batch([
          lockStore(db, storeId),
          db
            .prepare(`INSERT INTO entitlement_audit(id,store_id,actor_id,old_plan,new_plan)
          SELECT $1,id,$2,plan,$3 FROM stores WHERE id=$4 AND plan<>$3`)
            .bind(id(), actor.id, plan, storeId),
          db
            .prepare('UPDATE stores SET plan=$1,product_limit=$2 WHERE id=$3 RETURNING id,plan')
            .bind(plan, plans[plan].products, storeId),
        ])
        .catch(dbError);
      const row = result[2].results[0] as Pick<StoreRow, 'id' | 'plan'> | undefined;
      if (!row) throw new DomainError('Storefront not found.', 404);
      return c.res.json({ store: row });
    }),
  );

  api.use('/seller', catalogue);
  api.use(publicRoutes);
  api.use((_req, res) => res.status(404).json({ error: 'This endpoint was not found.' }));
  api.use(apiError);
  app.use('/api', api);
  return app;
}

export type { Bindings } from './core';
