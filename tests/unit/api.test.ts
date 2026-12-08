import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { openLocalDatabase } from '../../scripts/local-db.mjs';
import type { Product, Quote, Recommendation } from '../../src/shared/domain';
import type { Bindings } from '../../src/server/core';
import { createDatabase } from '../../src/server/db';
import { createApp } from '../../src/server/index';

let origin: string;
let database: Awaited<ReturnType<typeof openLocalDatabase>>;
let resetDatabase: string;
let server: Server | undefined;
let env: Bindings;
const mapping = { name: 0, sku: 1, price: 2, stock: 3 };
const item = (sku: string, name: string) => ({ sku, name, price: 10, stock: 100 });
interface FixtureBody {
  token: string | null;
  reply: string;
  source: string;
  id: string;
  store: { id: string; slug: string; productCount: number };
  products: Product[];
  threadId: string;
  recommendation: Recommendation;
  quote: Quote;
  enquiry: { id: string };
  enquiries: { id: string; seller_phone: string | null }[];
  aiUsage: { provider: string; turns: number; model_calls: number; input_tokens: number; output_tokens: number }[];
  code: string;
  url: string;
  user: { email: string };
}

function client(network?: string) {
  const cookies = new Map<string, string>();
  return async (path: string, method = 'GET', payload?: unknown, requestOrigin = origin) => {
    const photo = Buffer.isBuffer(payload) ? payload : undefined;
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      const request = httpRequest(
        `${origin}/api${path}`,
        {
          method,
          headers: {
            Origin: requestOrigin,
            'content-type': photo ? 'image/png' : 'application/json',
            cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join('; '),
            ...(network && { 'cf-connecting-ip': network }),
          },
        },
        resolve,
      );
      request.on('error', reject);
      request.end(photo ?? (payload === undefined ? undefined : JSON.stringify(payload)));
    });
    for (const cookie of response.headers['set-cookie'] ?? []) {
      const [pair] = cookie.split(';');
      const separator = pair.indexOf('=');
      cookies.set(pair.slice(0, separator), pair.slice(separator + 1));
    }
    const chunks: Buffer[] = [];
    for await (const chunk of response) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    const contentType = response.headers['content-type'] ?? '';
    return {
      status: response.statusCode,
      location: response.headers.location ?? null,
      bytes,
      data: (bytes.length && contentType.includes('application/json')
        ? JSON.parse(bytes.toString())
        : null) as FixtureBody,
    };
  };
}

async function seller(name: string) {
  const request = client();
  const email = `${randomUUID()}@store.test`;
  const password = randomBytes(16).toString('hex');
  expect((await request('/auth/sign-up/email', 'POST', { name, email, password })).status).toBe(200);
  const store = await request('/seller/store', 'POST', {
    ownerName: name,
    name,
    phone: '9999999999',
    category: 'Electronics',
  });
  expect(store.status).toBe(201);
  return { request, store: store.data.store as { slug: string; id: string }, email, password };
}
async function catalogue(request: ReturnType<typeof client>, name = 'Inventory') {
  const result = await request('/seller/catalogues', 'POST', { name });
  expect(result.status).toBe(201);
  return String(result.data.id);
}
async function importStart(request: ReturnType<typeof client>, catalogueId: string, expected: number) {
  const result = await request('/seller/imports', 'POST', { catalogueId, expected, mapping, confirmed: true });
  expect(result.status).toBe(201);
  return `/seller/imports/${result.data.id}`;
}

beforeAll(async () => {
  database = await openLocalDatabase(':memory:');
  await database.migrate();
  const { rows } = await database.pool.query<{ name: string }>(
    `SELECT quote_ident(tablename) AS name FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> 'local_migrations'`,
  );
  resetDatabase = `TRUNCATE ${rows.map(({ name }) => `public.${name}`).join(', ')} RESTART IDENTITY`;
}, 30_000);
beforeEach(async () => {
  await database.pool.query(resetDatabase);
  env = {
    DB: createDatabase(database.pool),
    AUTH_DB: database.pool,
    APP_ENV: 'local',
    SUPPORT_AI_URL: '',
    AUTH_SECRET: randomBytes(32).toString('hex'),
    AI_PROVIDER: 'simulated',
    EMAIL_MODE: 'local-inbox',
  };
  server = createServer(createApp(env));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  env.APP_URL = origin;
});
afterEach(async () => {
  vi.unstubAllGlobals();
  if (server?.listening) {
    const closed = once(server, 'close');
    server.close();
    await closed;
  }
  server = undefined;
});
afterAll(async () => await database?.close());

it('requires hosted supplier verification and reissues the email when a correct password is used', async () => {
  env.APP_ENV = 'production';
  env.APP_URL = 'https://catalogmatch.test';
  env.EMAIL_MODE = 'api';
  env.EMAIL_API_URL = 'https://email.example.test/send';
  env.EMAIL_API_KEY = 'fixture-key';
  env.EMAIL_FROM = 'sender@example.test';
  const messages: { text: string; to: string[] }[] = [];
  let mailAvailable = true;
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    if (init.redirect !== 'manual') throw new TypeError('Unsupported redirect mode on the deployed Worker.');
    messages.push(JSON.parse(String(init.body)));
    return mailAvailable
      ? Response.json({ accepted: true })
      : new Response(null, { status: 307, headers: { location: 'https://redirect.example.test/' } });
  });
  const request = client('192.0.2.10');
  const send = (path: string, method: string, body?: unknown) => request(path, method, body, env.APP_URL);
  const email = 'supplier@example.test';
  const password = randomBytes(16).toString('hex');
  const callbackURL = '/login?verified=1';
  const business = {
    ownerName: 'Supplier Test',
    name: 'Test Supply',
    phone: '9999999999',
    category: 'Electronics',
  };
  expect((await send('/integrations', 'GET')).data).toMatchObject({ supplierEmailVerification: true });
  const signup = await send('/auth/sign-up/email', 'POST', {
    name: business.ownerName,
    email,
    password,
    callbackURL,
  });
  expect(signup.status).toBe(200);
  expect(signup.data.token).toBeNull();
  expect(messages).toHaveLength(1);
  expect((await send('/seller/store', 'POST', business)).status).toBe(401);
  const duplicateSignup = await send('/auth/sign-up/email', 'POST', { name: business.ownerName, email, password });
  expect(duplicateSignup.status).toBe(200);
  expect(duplicateSignup.data.token).toBeNull();
  expect(messages).toHaveLength(1);

  mailAvailable = false;
  const wrong = await client('192.0.2.11')(
    '/auth/sign-in/email',
    'POST',
    { email, password: 'wrong-password', callbackURL },
    env.APP_URL,
  );
  expect(wrong.status).toBe(401);
  expect(messages).toHaveLength(1);
  const failedResend = await send('/auth/sign-in/email', 'POST', { email, password, callbackURL });
  expect(failedResend.status).toBe(503);
  expect(messages).toHaveLength(2);
  mailAvailable = true;
  const pending = await send('/auth/sign-in/email', 'POST', { email, password, callbackURL });
  expect(pending.status).toBe(403);
  expect(pending.data.code).toBe('EMAIL_NOT_VERIFIED');
  expect(messages).toHaveLength(3);
  expect(messages[2].to).toEqual([email]);
  const link = new URL(messages[2].text.split(' ').at(-1) ?? '');
  const verified = await send(link.pathname.replace(/^\/api/, '') + link.search, 'GET');
  expect(verified.status).toBe(302);
  expect(verified.location).toBe(callbackURL);
  expect((await send('/auth/sign-in/email', 'POST', { email, password })).status).toBe(200);
  expect((await send('/seller/store', 'POST', business)).status).toBe(201);
});

it('shows the signed-in supplier only their own storefront and current catalogue count', async () => {
  const first = await seller('North Supply');
  const second = await seller('South Supply');
  const added = await catalogue(first.request);
  await catalogue(first.request, 'Clearance');
  await catalogue(second.request);

  expect((await client()('/me')).data.store).toBeNull();
  expect((await first.request('/me')).data.store).toMatchObject({
    name: 'North Supply',
    ownerName: 'North Supply',
    catalogueCount: 2,
  });
  expect((await second.request('/me')).data.store).toMatchObject({ name: 'South Supply', catalogueCount: 1 });
  expect((await first.request(`/seller/catalogues/${added}`, 'DELETE')).status).toBe(200);
  expect((await first.request('/me')).data.store).toMatchObject({ catalogueCount: 1 });
});

describe('homepage support chat', () => {
  it('answers live support questions with the hosted AI binding and bounded, redacted context', async () => {
    env.APP_ENV = 'production';
    env.AI_PROVIDER = 'workers-ai';
    env.AI_MODEL = 'test-support-model';
    const run = vi.fn(async (_model: string, _input: Record<string, unknown>) => ({
      choices: [{ message: { content: 'Ask your supplier to share their storefront link.' } }],
    }));
    env.AI = { run } as unknown as NonNullable<Bindings['AI']>;

    const response = await client()('/support-chat', 'POST', {
      message: 'What if I don’t have it?',
      previousQuestions: ['How can I find my supplier? My email is buyer@example.test.'],
    });

    expect(response.data).toMatchObject({
      source: 'live',
      reply: 'Ask your supplier to share their storefront link.',
    });
    expect(run).toHaveBeenCalledOnce();
    const [model, input] = run.mock.calls[0];
    expect(model).toBe('test-support-model');
    expect(input).toMatchObject({ max_tokens: 384, stream: false });
    expect(input).not.toHaveProperty('tools');
    expect(JSON.stringify(input)).toContain('Earlier question: How can I find my supplier?');
    expect(JSON.stringify(input)).not.toContain('buyer@example.test');
  });

  it('guides a buyer looking for a supplier and follows up about the missing link', async () => {
    const request = client();
    const message = 'How can I find my supplier?';
    const first = await request('/support-chat', 'POST', { message });
    expect(first.data).toMatchObject({
      source: 'built-in',
      reply: expect.stringContaining('Ask your supplier to send you their storefront link.'),
    });
    const second = await request('/support-chat', 'POST', {
      message: 'What if I don’t have it?',
      previousQuestions: [message],
    });
    expect(second.data).toMatchObject({ source: 'built-in', reply: expect.stringContaining('your supplier') });
  });

  it('uses authenticated n8n replies without following webhook redirects', async () => {
    env.N8N_CHAT_URL = 'https://support.test/chat';
    env.N8N_CHAT_AUTHORIZATION = 'Basic fixture';
    const send = vi.fn(async (_destination: URL, options: RequestInit) => {
      if (options.redirect !== 'manual') throw new TypeError('Unsupported redirect mode on the deployed Worker.');
      return new Headers(options.headers).get('authorization') === 'Basic fixture'
        ? Response.json({ output: {}, text: 'Hello! How can I help you with CatalogMatchAI?' })
        : new Response(null, { status: 401 });
    });
    vi.stubGlobal('fetch', send);
    const request = client();
    const result = await request('/support-chat', 'POST', { message: 'hello' });
    expect(result.data).toMatchObject({
      source: 'live',
      reply: 'Hello! How can I help you with CatalogMatchAI?',
    });

    send.mockResolvedValueOnce(new Response(null, { status: 307, headers: { location: 'https://other.test/' } }));
    const redirected = await request('/support-chat', 'POST', { message: 'hello' });
    expect(redirected.data).toMatchObject({ source: 'built-in', reply: expect.stringContaining('Hello!') });
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('uses the authenticated model on localhost and forwards only bounded, redacted context', async () => {
    env.SUPPORT_AI_URL = 'http://127.0.0.1:8010/v1/chat/completions';
    env.SUPPORT_AI_MODEL = 'test-local-model';
    env.SUPPORT_AI_KEY = 'test-local-key';
    const model = vi.fn(async (_destination: URL, _options: RequestInit) =>
      Response.json({ choices: [{ message: { content: 'Use the storefront link shared by your supplier.' } }] }),
    );
    vi.stubGlobal('fetch', model);
    const response = await client()('/support-chat', 'POST', {
      message: 'How do I browse a product?',
      previousQuestions: ['My email is buyer@example.test, my phone is +91 62637 83449 or (202) 555-0142.'],
    });
    expect(response.data).toMatchObject({
      source: 'live',
      reply: 'Use the storefront link shared by your supplier.',
    });
    expect(model).toHaveBeenCalledOnce();
    const [destination, options] = model.mock.calls[0];
    expect(destination.origin).toBe('http://127.0.0.1:8010');
    expect(new Headers(options.headers).get('authorization')).toBe('Bearer test-local-key');
    expect(options.body).toContain('How do I browse a product?');
    expect(options.body).not.toContain('buyer@example.test');
    expect(options.body).not.toContain('62637 83449');
    expect(options.body).not.toContain('555-0142');
  });

  it('keeps built-in answers available when the provider gives a storefront URL or reaches its quota', async () => {
    env.N8N_CHAT_URL = 'https://support.test/chat';
    env.N8N_CHAT_AUTHORIZATION = 'Bearer test-webhook-key';
    env.N8N_CHAT_DAILY_LIMIT = '1';
    const model = vi.fn(async () => Response.json({ output: 'Try /store/example-inventory.' }));
    vi.stubGlobal('fetch', model);
    const request = client();
    for (const message of ['How do I browse a product?', 'Where do I upload my catalogue?']) {
      const answer = await request('/support-chat', 'POST', { message });
      expect(answer.status).toBe(200);
      expect(answer.data.source).toBe('built-in');
      expect(answer.data.reply).not.toContain('/store/');
    }
    expect(model).toHaveBeenCalledOnce();
  });
});

describe('published catalogue photos', () => {
  it('isolates photo writes and delivery by storefront and retains the photo for a matching replacement SKU', async () => {
    const photos = new Map<string, Uint8Array>();
    env.IMAGES = {
      async put(key, bytes) {
        photos.set(key, bytes);
      },
      async get(key) {
        return photos.get(key) ?? null;
      },
      async delete(key) {
        photos.delete(key);
      },
    };
    const a = await seller('Photo Supply');
    const b = await seller('Other Supply');
    const catalogA = await catalogue(a.request);
    const catalogB = await catalogue(b.request);
    const created = await a.request('/seller/products', 'POST', {
      catalogueId: catalogA,
      product: item('shared-sku', 'Original keyboard'),
    });
    expect(created.status).toBe(201);
    expect(
      (
        await b.request('/seller/products', 'POST', {
          catalogueId: catalogB,
          product: item('shared-sku', 'Different keyboard'),
        })
      ).status,
    ).toBe(201);
    const image = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNQ9NoOAAGyASN496ZwAAAAAElFTkSuQmCC',
      'base64',
    );
    const upload = `/seller/products/${created.data.id}/image`;
    expect((await b.request(upload, 'PUT', image)).status).toBe(404);
    expect((await b.request(upload, 'DELETE')).status).toBe(404);
    expect((await a.request(upload, 'PUT', image)).status).toBe(204);

    const guest = client();
    const getA = () => guest(`/store/${a.store.slug}`);
    const photoUrl = (await getA()).data.products[0].imageUrl;
    expect(photoUrl).toMatch(new RegExp(`^/api/store/${a.store.slug}/images/`));
    const path = photoUrl?.replace(/^\/api/, '') ?? '';
    expect((await guest(path)).bytes).toEqual(image);
    expect((await guest(path.replace(a.store.slug, b.store.slug))).status).toBe(404);
    expect((await guest(`/store/${b.store.slug}`)).data.products[0].imageUrl).toBeNull();

    const replacement = await importStart(a.request, catalogA, 1);
    expect(
      (
        await a.request(`${replacement}/rows`, 'PUT', {
          offset: 0,
          rows: [item('SHARED-SKU', 'Updated keyboard')],
        })
      ).status,
    ).toBe(200);
    expect((await a.request(`${replacement}/publish`, 'POST', {})).status).toBe(200);
    const updated = (await getA()).data.products[0];
    expect(updated).toMatchObject({ name: 'Updated keyboard', imageUrl: photoUrl });
    expect(updated.id).not.toBe(created.data.id);
    expect((await guest(path)).bytes).toEqual(image);
    expect((await a.request(`/seller/products/${updated.id}/image`, 'DELETE')).status).toBe(204);
    expect((await guest(path)).status).toBe(404);
    expect(photos.size).toBe(0);
  });
});

describe('role and tenant isolation', () => {
  it('scopes catalogue writes, public search, quote creation and conversation memory to their tenant', async () => {
    const a = await seller('Asha Trading');
    const b = await seller('Bharat Trading');
    const buyer = client();
    const catalogA = await catalogue(a.request);
    const catalogB = await catalogue(b.request);
    const created = await a.request('/seller/products', 'POST', {
      catalogueId: catalogA,
      product: item('same-1', 'Laptop Azure'),
    });
    expect(created.status).toBe(201);
    expect(
      (
        await b.request('/seller/products', 'POST', {
          catalogueId: catalogB,
          product: item('same-1', 'Keyboards'),
        })
      ).status,
    ).toBe(201);
    expect(
      (await b.request(`/seller/products/${created.data.id}`, 'PATCH', item('bad', 'Wrong store'))).status,
    ).toBe(404);
    expect((await b.request(`/seller/catalogues/${catalogA}`, 'DELETE')).status).toBe(404);
    expect((await b.request('/admin/stores')).status).toBe(403);
    const query = { prompt: 'Laptop Azure' };
    const reply = await buyer(`/store/${a.store.slug}/agent`, 'POST', query);
    expect(reply.data.recommendation.outcome).toBe('complete');
    expect((await buyer(`/store/${b.store.slug}/search`, 'POST', query)).data.recommendation.outcome).toBe(
      'no-match',
    );
    expect(
      (await buyer(`/store/${b.store.slug}/agent`, 'POST', { ...query, threadId: reply.data.threadId })).status,
    ).toBe(404);
    expect(
      (await client()(`/store/${a.store.slug}/agent`, 'POST', { ...query, threadId: reply.data.threadId })).status,
    ).toBe(404);
    expect(
      (await buyer(`/store/${b.store.slug}/quotes`, 'POST', { products: [{ id: created.data.id, quantity: 1 }] }))
        .status,
    ).toBe(409);
    expect(
      (
        await a.request(
          '/seller/products',
          'POST',
          { catalogueId: catalogA, product: item('a', 'Origin test') },
          'https://outside.test',
        )
      ).status,
    ).toBe(403);
  });

  it('keeps storefront URLs distinct when names collide and publishes no owner contact fields', async () => {
    const a = await seller('Same Retail');
    const b = await seller('Same Retail');
    expect(a.store.slug).not.toBe(b.store.slug);
    const result = await client()(`/store/${a.store.slug}`);
    expect(result.data).toEqual({
      store: { name: 'Same Retail', slug: a.store.slug, category: 'Electronics', productCount: 0 },
      products: [],
    });
  });

  it('verifies Google OAuth state and completes onboarding with a mocked Google response', async () => {
    env.GOOGLE_CLIENT_ID = 'local-test-client';
    env.GOOGLE_CLIENT_SECRET = randomBytes(24).toString('hex');
    const request = client();
    const redirect = await request('/auth/sign-in/social', 'POST', {
      provider: 'google',
      disableRedirect: true,
      callbackURL: `${origin}/seller`,
    });
    expect(redirect.status).toBe(200);
    const consent = new URL(redirect.data.url);
    expect(consent.searchParams.get('redirect_uri')).toBe(`${origin}/api/auth/callback/google`);
    expect(consent.searchParams.get('code_challenge')).toBeTruthy();
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const key = { ...publicKey.export({ format: 'jwk' }), kid: 'fixture-key', alg: 'RS256', use: 'sig' };
    const time = Math.floor(Date.now() / 1000);
    const claims = {
      iss: 'https://accounts.google.com',
      aud: env.GOOGLE_CLIENT_ID,
      sub: 'fixture-google-user',
      iat: time,
      exp: time + 300,
      email: 'oauth@fixture.test',
      email_verified: true,
      name: 'Google Fixture',
    };
    const payload = [JSON.stringify({ alg: 'RS256', kid: key.kid }), JSON.stringify(claims)]
      .map((part) => Buffer.from(part).toString('base64url'))
      .join('.');
    const jwt = `${payload}.${sign('RSA-SHA256', Buffer.from(payload), privateKey).toString('base64url')}`;
    const mock = vi.fn<typeof fetch>(async (url) => {
      const endpoint = String(url instanceof Request ? url.url : url);
      if (endpoint === 'https://oauth2.googleapis.com/token')
        return Response.json({
          access_token: 'fixture-access',
          token_type: 'Bearer',
          expires_in: 3600,
          id_token: jwt,
        });
      if (endpoint === 'https://www.googleapis.com/oauth2/v3/certs') return Response.json({ keys: [key] });
      throw new Error(`Unexpected OAuth test outbound request to ${endpoint}`);
    });
    vi.stubGlobal('fetch', mock);
    const callback = await request(
      `/auth/callback/google?code=fixture-code&state=${encodeURIComponent(consent.searchParams.get('state') ?? '')}`,
    );
    expect(callback.location).toBe(`${origin}/seller`);
    expect((await request('/me')).data.user.email).toBe(claims.email);
    expect(
      (
        await request('/seller/store', 'POST', {
          ownerName: 'Google Fixture',
          name: 'OAuth Store',
          phone: '9999999999',
          category: 'Supplies',
        })
      ).status,
    ).toBe(201);
  });
});

describe('atomic import and search synchronization', () => {
  it('holds drafts private, rejects invalid rows and duplicates, preserves prior products on a conflicting replacement, and updates search after CRUD', async () => {
    const { request, store } = await seller('Import Trading');
    const first = await catalogue(request, 'First');
    const second = await catalogue(request, 'Second');
    const path = await importStart(request, first, 1);
    expect((await request(`${path}/rows`, 'PUT', { offset: 0, rows: [item('sku-1', '')] })).status).toBe(400);
    expect((await request(`${path}/rows`, 'PUT', { offset: 0, rows: [item('sku-1', 'USB drive')] })).status).toBe(
      200,
    );
    expect((await request(`${path}/rows`, 'PUT', { offset: 0, rows: [item('sku-1', 'USB drive')] })).status).toBe(
      200,
    );
    const guest = client();
    expect(
      (await guest(`/store/${store.slug}/search`, 'POST', { prompt: 'USB drive' })).data.recommendation.outcome,
    ).toBe('no-match');
    expect((await request(`${path}/publish`, 'POST', {})).status).toBe(200);
    const found = await guest(`/store/${store.slug}/search`, 'POST', { prompt: 'USB drive' });
    expect(found.data.recommendation.outcome).toBe('complete');
    const product = found.data.recommendation.lines[0];
    const added = await request('/seller/products', 'POST', {
      catalogueId: second,
      product: item('sku-2', 'Keyboard'),
    });
    expect(added.status).toBe(201);
    const duplicate = await request('/seller/products', 'POST', {
      catalogueId: second,
      product: item('SKU-1', 'Other device'),
    });
    expect(duplicate.status).toBe(409);
    const conflict = await importStart(request, first, 1);
    expect(
      (await request(`${conflict}/rows`, 'PUT', { offset: 0, rows: [item('sku-2', 'Conflicting replacement')] }))
        .status,
    ).toBe(200);
    expect((await request(`${conflict}/publish`, 'POST', {})).status).toBe(409);
    expect(
      (await guest(`/store/${store.slug}/search`, 'POST', { prompt: 'USB drive' })).data.recommendation.outcome,
    ).toBe('complete');
    expect((await request(`/seller/products/${product.id}`, 'PATCH', item('sku-1', 'Laptop stand'))).status).toBe(
      200,
    );
    expect(
      (await guest(`/store/${store.slug}/search`, 'POST', { prompt: 'USB drive' })).data.recommendation.outcome,
    ).toBe('no-match');
    expect(
      (await guest(`/store/${store.slug}/search`, 'POST', { prompt: 'Laptop stand' })).data.recommendation.outcome,
    ).toBe('complete');
    expect((await request(`/seller/products/${product.id}`, 'DELETE')).status).toBe(200);
    expect(
      (await guest(`/store/${store.slug}/search`, 'POST', { prompt: 'Laptop stand' })).data.recommendation.outcome,
    ).toBe('no-match');
  });

  it('applies the combined free cap at 50 and rejects the 51st item', async () => {
    const { request, store } = await seller('Quota Trading');
    const first = await catalogue(request, 'First');
    const second = await catalogue(request, 'Second');
    const path = await importStart(request, first, 49);
    expect(
      (
        await request(`${path}/rows`, 'PUT', {
          offset: 0,
          rows: Array.from({ length: 49 }, (_, i) => item(`sku-${i}`, `Equipment ${i}`)),
        })
      ).status,
    ).toBe(200);
    expect((await request(`${path}/publish`, 'POST', {})).status).toBe(200);
    expect(
      (await request('/seller/products', 'POST', { catalogueId: second, product: item('sku-49', 'Fiftieth') }))
        .status,
    ).toBe(201);
    expect(
      (await request('/seller/products', 'POST', { catalogueId: second, product: item('sku-50', 'Over limit') }))
        .status,
    ).toBe(409);
    expect((await client()(`/store/${store.slug}`)).data.store.productCount).toBe(50);
  });

  it('publishes 20,000 records on the Scale tier through the normal import API', async () => {
    const { request, store, email } = await seller('Bulk Trading');
    await env.DB.prepare('INSERT INTO admins SELECT id FROM "user" WHERE email=$1').bind(email).run();
    expect((await request(`/admin/stores/${store.id}/plan`, 'PATCH', { plan: 'scale' })).status).toBe(200);
    const catalogueId = await catalogue(request);
    const path = await importStart(request, catalogueId, 20_000);
    for (let offset = 0; offset < 20_000; offset += 100) {
      const reply = await request(`${path}/rows`, 'PUT', {
        offset,
        rows: Array.from({ length: 100 }, (_, i) => item(`bulk-${offset + i}`, `Component ${offset + i}`)),
      });
      expect(reply.status, `Chunk starting at ${offset}`).toBe(200);
    }
    expect((await request(`${path}/publish`, 'POST', {})).status).toBe(200);
    const guest = client();
    expect((await guest(`/store/${store.slug}`)).data.store.productCount).toBe(20_000);
    expect(
      (await guest(`/store/${store.slug}/search`, 'POST', { prompt: 'bulk-19999' })).data.recommendation.lines[0]
        .sku,
    ).toBe('bulk-19999');
    expect((await request(`/admin/stores/${store.id}/plan`, 'PATCH', { plan: 'free' })).status).toBe(409);
  }, 60_000);
});

describe('enquiry and metering safeguards', () => {
  it('delivers a buyer code through the local Gmail sender without exposing a test inbox', async () => {
    const gmail = vi.fn(async (_message: { to: string; subject: string; text: string }) => {});
    env.EMAIL_MODE = 'gmail';
    env.GMAIL_SEND = gmail;
    const request = client();
    const email = 'buyer@school.test';
    const status = () => request('/integrations');
    expect((await status()).data).toMatchObject({ email: 'api' });
    const send = await request('/auth/email-otp/send-verification-otp', 'POST', { email, type: 'sign-in' });
    expect(send.status).toBe(200);
    expect(gmail).toHaveBeenCalledOnce();
    const [message] = gmail.mock.calls[0];
    expect(message).toMatchObject({ to: email, subject: 'Your CatalogMatchAI sign-in code' });
    const otp = /\b\d{6}\b/.exec(message.text)?.[0];
    expect(otp).toMatch(/^\d{6}$/);
    expect(JSON.stringify(send.data)).not.toContain(otp);
    expect((await request('/local/inbox', 'POST', { email })).status).toBe(404);
    expect((await request('/auth/sign-in/email-otp', 'POST', { email, otp })).status).toBe(200);
    env.APP_ENV = 'staging';
    expect((await status()).data).toMatchObject({ email: 'disabled' });
  });

  it('sends a buyer code through the configured email API and verifies it without a test inbox', async () => {
    env.APP_ENV = 'staging';
    env.APP_URL = 'https://catalogmatch.test';
    env.EMAIL_MODE = 'api';
    env.EMAIL_API_URL = 'https://mail.fixture.test/emails';
    env.EMAIL_API_KEY = 'fixture-email-key';
    env.EMAIL_FROM = 'CatalogMatchAI <verify@catalogmatch.test>';
    const mailbox = vi.fn<typeof fetch>(async () => Response.json({ id: 'fixture-message' }));
    vi.stubGlobal('fetch', mailbox);
    const request = client();
    const email = 'buyer@school.test';
    const send = await request(
      '/auth/email-otp/send-verification-otp',
      'POST',
      { email, type: 'sign-in' },
      env.APP_URL,
    );
    expect(send.status).toBe(200);
    expect(mailbox).toHaveBeenCalledOnce();
    const [endpoint, options] = mailbox.mock.calls[0];
    expect(String(endpoint)).toBe(env.EMAIL_API_URL);
    expect(options?.method).toBe('POST');
    expect(options?.redirect).toBe('manual');
    expect(new Headers(options?.headers).get('authorization')).toBe('Bearer fixture-email-key');
    const message = JSON.parse(String(options?.body));
    expect(message).toMatchObject({
      from: env.EMAIL_FROM,
      to: [email],
      subject: 'Your CatalogMatchAI sign-in code',
    });
    const otp = /\b\d{6}\b/.exec(message.text)?.[0];
    expect(otp).toMatch(/^\d{6}$/);
    expect(JSON.stringify(send.data)).not.toContain(otp);
    expect((await request('/integrations', 'GET', undefined, env.APP_URL)).data).toMatchObject({ email: 'api' });
    expect((await request('/local/inbox', 'POST', { email }, env.APP_URL)).status).toBe(404);
    const verify = () => request('/auth/sign-in/email-otp', 'POST', { email, otp }, env.APP_URL);
    const confirmed = await verify();
    expect(confirmed.status).toBe(200);
    expect(confirmed.data.user).toMatchObject({ email, emailVerified: true });
    expect((await verify()).status).toBe(400);
  });

  it('disables the test inbox and insecure mail endpoints in hosted environments', async () => {
    env.APP_ENV = 'production';
    env.APP_URL = 'https://catalogmatch.test';
    const request = client();
    const integration = () => request('/integrations', 'GET', undefined, env.APP_URL);
    expect((await integration()).data).toMatchObject({ email: 'disabled' });
    expect((await request('/local/inbox', 'POST', { email: 'buyer@school.test' }, env.APP_URL)).status).toBe(404);
    env.EMAIL_MODE = 'api';
    env.EMAIL_API_URL = 'http://mail.fixture.test/emails';
    env.EMAIL_API_KEY = 'fixture-email-key';
    env.EMAIL_FROM = 'verify@catalogmatch.test';
    expect((await integration()).data).toMatchObject({ email: 'disabled' });
  });

  it('requires buyer verification and confirmation, rejects stale price and deduplicates the send', async () => {
    const { request, store } = await seller('Enquiry Trading');
    const catalogueId = await catalogue(request);
    const product = (await request('/seller/products', 'POST', { catalogueId, product: item('SKU-1', 'USB hub') }))
      .data.id;
    const guest = client();
    const path = `/store/${store.slug}`;
    const selection = { products: [{ id: product, quantity: 5 }] };
    const quote = (await guest(`${path}/quotes`, 'POST', selection)).data.quote;
    const enquiry = { quoteId: quote.id, fullName: 'Local Test Buyer', phone: '9999999999', confirmed: true };
    expect((await guest(`${path}/enquiries`, 'POST', enquiry)).status).toBe(401);
    const email = 'buyer@school.test';
    expect((await guest('/auth/email-otp/send-verification-otp', 'POST', { email, type: 'sign-in' })).status).toBe(
      200,
    );
    expect((await client()('/local/inbox', 'POST', { email })).status).toBe(404);
    const inbox = await guest('/local/inbox', 'POST', { email });
    expect(inbox.status).toBe(200);
    expect((await guest('/auth/sign-in/email-otp', 'POST', { email, otp: inbox.data.code })).status).toBe(200);
    expect((await guest('/me')).data).toMatchObject({ store: null, businessAccount: false });
    const storefront = await guest('/seller/store', 'POST', {
      ownerName: 'Local Test Buyer',
      name: 'Buyer Store',
      phone: '9999999999',
      category: 'Supplies',
    });
    expect(storefront.status).toBe(403);
    expect((await guest(`${path}/enquiries`, 'POST', { ...enquiry, confirmed: false })).status).toBe(400);
    expect(
      (await request(`/seller/products/${product}`, 'PATCH', { ...item('SKU-1', 'USB hub'), price: 11 })).status,
    ).toBe(200);
    expect((await guest(`${path}/enquiries`, 'POST', enquiry)).status).toBe(409);
    const fresh = (await guest(`${path}/quotes`, 'POST', selection)).data.quote;
    const sent = await guest(`${path}/enquiries`, 'POST', { ...enquiry, quoteId: fresh.id });
    expect(sent.status).toBe(201);
    const retry = await guest(`${path}/enquiries`, 'POST', { ...enquiry, quoteId: fresh.id });
    expect(retry.data.enquiry.id).toBe(sent.data.enquiry.id);
    expect((await request('/seller/enquiries')).data.enquiries).toHaveLength(1);
    expect((await guest('/customer/enquiries')).data.enquiries[0].seller_phone).toBeNull();
    expect(
      (await request(`/seller/enquiries/${sent.data.enquiry.id}`, 'PATCH', { status: 'accepted' })).status,
    ).toBe(200);
    expect((await guest('/customer/enquiries')).data.enquiries[0].seller_phone).toBe('9999999999');
  });

  it('blocks excess visitor turns and enforces the shared business quota across visitors', async () => {
    const { request, store } = await seller('Meter Trading');
    const guest = client();
    const path = `/store/${store.slug}/search`;
    for (let index = 0; index < 12; index++)
      expect((await guest(path, 'POST', { prompt: 'Mouse' })).status).toBe(200);
    expect((await guest(path, 'POST', { prompt: 'Mouse' })).status).toBe(429);
    expect((await request('/seller/store')).data.aiUsage[0]).toMatchObject({ turns: 12, model_calls: 0 });
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare('UPDATE ai_counters SET used=100 WHERE counter_key=$1')
      .bind(`store:${store.id}:${day}`)
      .run();
    expect((await client()(path, 'POST', { prompt: 'Mouse' })).status).toBe(429);
  });

  it('records real-provider token reports via mocked transport and rejects calls at the token cap', async () => {
    const { request, store } = await seller('AI Trading');
    const catalogueId = await catalogue(request);
    await request('/seller/products', 'POST', { catalogueId, product: item('MSE-1', 'Wired mouse') });
    env.AI_PROVIDER = 'openai-compatible';
    env.AI_BASE_URL = 'https://model.fixture.test/v1';
    env.AI_MODEL = 'tool-calling-fixture';
    let step = 0;
    const provider = vi.fn<typeof fetch>(async () => {
      const toolCalls =
        step++ === 0
          ? [
              {
                id: 'invoke',
                type: 'function',
                function: {
                  name: 'optimize_budget',
                  arguments: JSON.stringify({ items: [{ query: 'mouse', quantity: 2 }], budgetPaise: 5000 }),
                },
              },
            ]
          : [];
      return Response.json({
        choices: [{ message: { tool_calls: toolCalls } }],
        usage: { prompt_tokens: 200, completion_tokens: 35 },
      });
    });
    vi.stubGlobal('fetch', provider);
    const path = `/store/${store.slug}/agent`;
    const result = await client()(path, 'POST', { prompt: '2 mice under ₹50' });
    expect(result.data.recommendation).toMatchObject({ outcome: 'complete', totalPaise: 2000 });
    expect((await request('/seller/store')).data.aiUsage[0]).toMatchObject({
      model_calls: 2,
      input_tokens: 400,
      output_tokens: 70,
    });
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare('UPDATE ai_counters SET used=160000 WHERE counter_key=$1')
      .bind(`tokens:${store.id}:${day}`)
      .run();
    expect((await client()(path, 'POST', { prompt: 'Mouse' })).status).toBe(429);
    expect(provider).toHaveBeenCalledTimes(2);
  });
});
