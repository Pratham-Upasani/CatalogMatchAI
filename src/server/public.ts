import { Router } from 'express';
import { z } from 'zod';
import { DomainError, identifier, phoneField, plans, selectionSchema } from '../shared/domain';
import { agentCatalogue, type AgentMemory, redact, runAgent, type UsageMeter } from './ai/agent';
import { configuredProvider, simulatedProvider } from './ai/provider';
import { seller, user } from './auth';
import { listProducts } from './catalogue';
import {
  type AppContext,
  consume,
  countProducts,
  id,
  isLocal,
  json,
  lockStore,
  now,
  publicStore,
  route,
  type StoreRow,
  visitor,
} from './core';
import { createQuote, priceSelection } from './quotes';

const routes = Router();

routes.get(
  '/store/:slug',
  route(async (c) => {
    const store = await publicStore(c);
    const page = z.coerce.number().int().min(0).max(999).default(0).parse(c.req.query.page);
    const [products, productCount] = await Promise.all([
      listProducts(c.env.DB, store.id, page * 24),
      countProducts(c.env.DB, store.id),
    ]);
    return c.res.json({
      store: { name: store.name, slug: store.slug, category: store.category, productCount },
      products,
    });
  }),
);

export async function rateLimits(c: AppContext, store: StoreRow, visitorId: string, provider: string) {
  const db = c.env.DB;
  const time = now();
  const minute = Math.floor(time / 60);
  const day = new Date(time * 1000).toISOString().slice(0, 10);
  const end = (Math.floor(time / 86_400) + 1) * 86_400;
  const ip = isLocal(c) ? 'local' : c.req.get('cf-connecting-ip') || 'unknown';
  const bytes = new TextEncoder().encode(`${c.env.AUTH_SECRET}:${ip}`);
  const fingerprint = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  const cap = plans[store.plan];
  await consume(db, `visitor:${visitorId}:${minute}`, 1, 12, (minute + 1) * 60);
  await consume(db, `network:${fingerprint}:${minute}`, 1, 60, (minute + 1) * 60);
  await consume(db, `store:${store.id}:${day}`, 1, cap.dailyTurns, end);
  // Keep expiring rows bounded while the request's database connection is available.
  if (time % 17 === 0)
    await db
      .batch([
        db
          .prepare(
            'DELETE FROM ai_counters WHERE counter_key IN (SELECT counter_key FROM ai_counters WHERE expires_at < $1 LIMIT 100)',
          )
          .bind(time),
        db
          .prepare(
            'DELETE FROM agent_threads WHERE expires_at < $1 AND (store_id,id) IN (SELECT store_id,id FROM agent_threads WHERE expires_at < $1 LIMIT 100)',
          )
          .bind(time),
        db
          .prepare(
            'DELETE FROM local_inbox WHERE expires_at < $1 AND (visitor_id,email) IN (SELECT visitor_id,email FROM local_inbox WHERE expires_at < $1 LIMIT 100)',
          )
          .bind(time),
        db
          .prepare(
            'DELETE FROM quotes WHERE (store_id,id) IN (SELECT store_id,id FROM quotes WHERE expires_at < $1 LIMIT 100)',
          )
          .bind(time),
      ])
      .catch(() => undefined);
  await db
    .prepare(`INSERT INTO ai_usage(store_id,day,provider,turns) VALUES ($1,$2,$3,1)
    ON CONFLICT(store_id,day,provider) DO UPDATE SET turns=ai_usage.turns+1`)
    .bind(store.id, day, provider)
    .run();
  const key = `tokens:${store.id}:${day}`;
  const meter: UsageMeter = {
    reserve: (tokens) => consume(db, key, tokens, cap.dailyTokens, end),
    async record(reserved, input, output, estimated) {
      await db.batch([
        db
          .prepare('UPDATE ai_counters SET used=GREATEST(0,used+$1) WHERE counter_key=$2')
          .bind(input + output - reserved, key),
        db
          .prepare(`UPDATE ai_usage SET model_calls=model_calls+1,input_tokens=input_tokens+$1,output_tokens=output_tokens+$2,
          estimated_calls=estimated_calls+$3 WHERE store_id=$4 AND day=$5 AND provider=$6`)
          .bind(input, output, Number(estimated), store.id, day, provider),
      ]);
    },
  };
  return meter;
}

async function interact(c: AppContext, chat: boolean) {
  const store = await publicStore(c);
  const input = await json(
    c,
    z.object({ prompt: z.string().trim().min(1).max(1200), threadId: identifier.optional() }),
  );
  const db = c.env.DB;
  const visitorId = visitor(c);
  let memory: AgentMemory = { messages: [], knownIds: [] };
  let version = 0;
  const threadId = chat ? (input.threadId ?? id()) : null;
  if (threadId && input.threadId) {
    const row = await db
      .prepare(
        'SELECT memory,version FROM agent_threads WHERE store_id=$1 AND id=$2 AND visitor_id=$3 AND expires_at>$4',
      )
      .bind(store.id, threadId, visitorId, now())
      .first<{ memory: AgentMemory; version: number }>();
    if (!row)
      throw new DomainError(
        'This conversation expired or belongs to a different storefront. Start a new conversation.',
        404,
      );
    memory = row.memory;
    version = row.version;
  }
  const live = configuredProvider(c.env);
  if (!live && !isLocal(c) && c.env.AI_PROVIDER === 'disabled')
    throw new DomainError('Search assistant is disabled for this environment.', 503);
  const provider =
    live ?? simulatedProvider(redact(input.prompt), memory.intent, memory.knownIds, memory.selection);
  const meter = await rateLimits(c, store, visitorId, provider.name);
  const { result, next } = await runAgent(provider, agentCatalogue(db, store.id), input.prompt, memory, meter);
  if (threadId && !input.threadId) {
    await db
      .prepare(
        'INSERT INTO agent_threads(store_id,id,visitor_id,memory,expires_at) VALUES ($1,$2,$3,$4::jsonb,$5)',
      )
      .bind(store.id, threadId, visitorId, JSON.stringify(next), now() + 3600)
      .run();
  }
  if (threadId && input.threadId) {
    const saved = await db
      .prepare(`UPDATE agent_threads SET memory=$1::jsonb,expires_at=$2,version=version+1
      WHERE store_id=$3 AND id=$4 AND visitor_id=$5 AND version=$6 RETURNING id`)
      .bind(JSON.stringify(next), now() + 3600, store.id, threadId, visitorId, version)
      .first();
    if (!saved)
      throw new DomainError('Another message just updated this conversation. Send your message again.', 409);
  }
  return c.res.json({ ...result, threadId });
}
routes.post(
  '/store/:slug/search',
  route((c) => interact(c, false)),
);
routes.post(
  '/store/:slug/agent',
  route((c) => interact(c, true)),
);

routes.post(
  '/store/:slug/quotes',
  route(async (c) => {
    const store = await publicStore(c);
    const { products } = await json(c, z.object({ products: selectionSchema }));
    return c.res.status(201).json({ quote: await createQuote(c.env.DB, store.id, visitor(c), products) });
  }),
);

routes.post(
  '/store/:slug/enquiries',
  route(async (c) => {
    const store = await publicStore(c);
    const actor = await user(c);
    if (!actor.emailVerified) throw new DomainError('Verify your email before sending an enquiry.', 403);
    const { quoteId, fullName, phone } = await json(
      c,
      z.object({
        quoteId: identifier,
        confirmed: z.literal(true),
        fullName: z.string().trim().min(2).max(120),
        phone: phoneField,
      }),
    );
    const guest = visitor(c);
    const result = await c.env.DB.transaction(async (db) => {
      await lockStore(db, store.id).run();
      const existing = await db
        .prepare('SELECT id,status FROM enquiries WHERE store_id=$1 AND quote_id=$2 AND buyer_id=$3')
        .bind(store.id, quoteId, actor.id)
        .first<{ id: string; status: string }>();
      if (existing) return { enquiry: existing, status: 200 };

      const quoted = await db
        .prepare('SELECT lines FROM quotes WHERE store_id=$1 AND id=$2 AND visitor_id=$3 AND expires_at>$4')
        .bind(store.id, quoteId, guest, now())
        .first<{ lines: { id: string; quantity: number }[] }>();
      if (!quoted) throw new DomainError('Review a fresh quote before sending the enquiry.', 409);
      const selection = selectionSchema.parse(quoted.lines.map(({ id, quantity }) => ({ id, quantity })));
      await priceSelection(db, store.id, selection);
      const enquiry = await db
        .prepare(`INSERT INTO enquiries(store_id,id,quote_id,buyer_id,buyer_name,buyer_phone,buyer_email,lines,total_paise)
      SELECT q.store_id,$1,q.id,$2,$3,$4,$5,q.lines,q.total_paise FROM quotes q
      WHERE q.store_id=$6 AND q.id=$7 AND q.visitor_id=$8 AND q.expires_at>$9 AND NOT EXISTS (
        SELECT 1 FROM jsonb_array_elements(q.lines) item LEFT JOIN published_products p
        ON p.store_id=q.store_id AND p.id=item.value->>'id'
        WHERE p.id IS NULL OR p.stock < (item.value->>'quantity')::bigint OR p.price_paise <> (item.value->>'pricePaise')::bigint
        OR p.name <> item.value->>'name' OR p.specs <> item.value->>'specs' OR p.sku <> item.value->>'sku'
        OR p.variant <> item.value->>'variant' OR p.category <> item.value->>'category'
      ) ON CONFLICT(store_id,quote_id) DO NOTHING RETURNING id,status`)
        .bind(id(), actor.id, fullName, phone, actor.email, store.id, quoteId, guest, now())
        .first<{ id: string; status: string }>();
      if (!enquiry)
        throw new DomainError('Product details or stock changed. Review a fresh quote before sending.', 409);
      await db
        .prepare(`INSERT INTO buyer_profiles(user_id,full_name,phone) VALUES ($1,$2,$3)
      ON CONFLICT(user_id) DO UPDATE SET full_name=excluded.full_name,phone=excluded.phone`)
        .bind(actor.id, fullName, phone)
        .run();
      return { enquiry, status: 201 };
    });
    return c.res.status(result.status).json({ enquiry: result.enquiry });
  }),
);

routes.get(
  '/seller/enquiries',
  route(async (c) => {
    const store = await seller(c);
    const { results } =
      await c.env.DB.prepare(`SELECT id,buyer_name,buyer_email,buyer_phone,lines::text AS lines,total_paise,status,created_at
    FROM enquiries WHERE store_id=$1 ORDER BY created_at DESC,id DESC LIMIT 100`)
        .bind(store.id)
        .all();
    return c.res.json({ enquiries: results });
  }),
);
routes.patch(
  '/seller/enquiries/:id',
  route(async (c) => {
    const store = await seller(c);
    const { status } = await json(c, z.object({ status: z.enum(['accepted', 'declined']) }));
    const updated = await c.env.DB.prepare(
      "UPDATE enquiries SET status=$1 WHERE store_id=$2 AND id=$3 AND status='pending' RETURNING id,status",
    )
      .bind(status, store.id, c.req.params.id)
      .first();
    if (!updated) throw new DomainError('Pending enquiry not found.', 404);
    return c.res.json({ enquiry: updated });
  }),
);
routes.get(
  '/customer/enquiries',
  route(async (c) => {
    const actor = await user(c);
    const { results } =
      await c.env.DB.prepare(`SELECT e.id,e.lines::text AS lines,e.total_paise,e.status,e.created_at,s.name AS store_name,s.slug,
    CASE WHEN e.status='accepted' THEN s.phone END AS seller_phone
    FROM enquiries e JOIN stores s ON s.id=e.store_id WHERE e.buyer_id=$1 ORDER BY e.created_at DESC,e.id DESC LIMIT 100`)
        .bind(actor.id)
        .all();
    return c.res.json({ enquiries: results });
  }),
);

export default routes;
