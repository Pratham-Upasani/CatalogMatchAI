import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer } from 'node:http';
import { httpServerHandler } from 'cloudflare:node';
import pg from 'pg';
import type { Bindings } from './core';
import { createDatabase } from './db';
import { kvImages, r2Images } from './images';
import { createApp } from './index';
import { postgresTypes } from './pg-types.mjs';

type WorkerBindings = Omit<Bindings, 'DB' | 'AUTH_DB' | 'IMAGES'> & {
  ASSETS: Fetcher;
  HYPERDRIVE: Hyperdrive;
  PRODUCT_IMAGES?: R2Bucket;
  PRODUCT_IMAGE_KV?: KVNamespace;
};

const requestBindings = new AsyncLocalStorage<Bindings>();
const app = createApp(() => {
  const bindings = requestBindings.getStore();
  if (!bindings) throw new Error('Missing Worker request bindings.');
  return bindings;
});
const port = 3000;
createServer(app).listen(port);
const adapter = httpServerHandler({ port }) as Required<Pick<ExportedHandler<WorkerBindings>, 'fetch'>>;

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path !== '/api' && !path.startsWith('/api/')) return env.ASSETS.fetch(request);

    const pool = new pg.Pool({
      connectionString: env.HYPERDRIVE.connectionString,
      connectionTimeoutMillis: 5000,
      max: 4,
      types: postgresTypes,
    });
    let closingPool = false;
    pool.on('error', (error) => {
      // The Workers socket reader can report its own close during pool shutdown.
      if (closingPool && error instanceof TypeError && error.message === 'This socket has been closed.') return;
      console.error('Idle PostgreSQL connection failed', error.name);
    });
    try {
      const images = env.PRODUCT_IMAGE_KV
        ? kvImages(env.PRODUCT_IMAGE_KV)
        : env.PRODUCT_IMAGES && r2Images(env.PRODUCT_IMAGES);
      return await requestBindings.run({ ...env, DB: createDatabase(pool), AUTH_DB: pool, IMAGES: images }, () =>
        adapter.fetch(request, env, ctx),
      );
    } finally {
      closingPool = true;
      ctx.waitUntil(pool.end());
    }
  },
} satisfies ExportedHandler<WorkerBindings>;
