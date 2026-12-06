import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer as createHttpServer } from 'node:http';
import { join } from 'node:path';
import { createServer } from 'vite';

const fixtures = process.env.CATALOG_E2E_FIXTURES;
const origin = process.env.CATALOG_E2E_URL;
if (!fixtures || !origin) throw new Error('Playwright must supply isolated fixture and localhost settings.');
const url = new URL(origin);
if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
  throw new Error('Browser tests use a local server.');
Object.assign(process.env, {
  CATALOG_DB: join(fixtures, 'test.pgdata'),
  CATALOG_FIXTURES: fixtures,
  CATALOG_IMAGES: join(fixtures, 'images'),
  DATABASE_URL: '',
  AUTH_SECRET: randomBytes(32).toString('base64url'),
  APP_URL: url.origin,
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
  SUPPORT_NAME: 'Demo Support',
  SUPPORT_EMAIL: 'support@catalogmatch.test',
  SUPPORT_PHONE: '+91 0000000000',
  SUPPORT_AI_URL: '',
  EMAIL_MODE: 'local-inbox',
  AI_PROVIDER: 'simulated',
});
const seed = spawnSync(process.execPath, ['scripts/seed.mjs'], { env: process.env, stdio: 'inherit' });
if (seed.status !== 0) process.exit(seed.status ?? 1);
const sessions = new Set();
const chatFixture = createHttpServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const { chatInput, sessionId, action } = JSON.parse(Buffer.concat(chunks).toString());
  if (action !== 'sendMessage' || !chatInput || !sessionId || request.headers.authorization !== 'Bearer fixture') {
    response.writeHead(400).end();
    return;
  }
  // Exercise the built-in answers separately from the configured workflow path.
  if (['I need help with finding a catalogue', 'Where do I upload my catalogue?'].includes(chatInput)) {
    response.writeHead(503).end();
    return;
  }
  const prefix = sessions.has(sessionId) ? 'Same session' : 'Test workflow';
  sessions.add(sessionId);
  response
    .writeHead(200, { 'Content-Type': 'application/json' })
    .end(JSON.stringify({ output: `${prefix}: ${chatInput}` }));
});
chatFixture.listen(0, '127.0.0.1');
await once(chatFixture, 'listening');
process.env.N8N_CHAT_URL = `http://127.0.0.1:${chatFixture.address().port}/chat`;
process.env.N8N_CHAT_AUTHORIZATION = 'Bearer fixture';
const server = await createServer({ server: { host: url.hostname, port: Number(url.port), strictPort: true } });
server.httpServer?.on('close', () => chatFixture.close());
await server.listen();
