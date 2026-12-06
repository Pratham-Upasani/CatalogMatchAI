import { existsSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { openLocalDatabase } from './scripts/local-db.mjs';
import { localGmail } from './scripts/local-gmail.mjs';
import { localImages } from './scripts/local-images.mjs';
import type { Bindings } from './src/server/core';
import type { createDatabase } from './src/server/db';
import type { createApp } from './src/server/index';

function localApi(): Plugin {
  return {
    name: 'catalogmatch-local-api',
    apply: 'serve',
    async configureServer(server) {
      if (existsSync('.dev.vars')) process.loadEnvFile('.dev.vars');
      const gmail = localGmail(process.env.GMAIL_SENDER, process.env.GMAIL_APP_PASSWORD);
      const db = await openLocalDatabase();
      try {
        await db.migrate();
      } catch (error) {
        await db.close();
        throw error;
      }
      const config: Omit<Bindings, 'DB'> = {
        ...process.env,
        APP_ENV: 'local',
        AUTH_SECRET: process.env.AUTH_SECRET ?? '',
        EMAIL_MODE: process.env.EMAIL_MODE || (gmail ? 'gmail' : 'local-inbox'),
        GMAIL_SEND: gmail?.send,
        AI_PROVIDER: process.env.AI_PROVIDER || 'simulated',
        AUTH_DB: db.pool,
        IMAGES: localImages(),
      };
      server.httpServer?.on('close', () => {
        void db.close().catch((error: unknown) => {
          server.config.logger.error(error instanceof Error ? error.message : 'Failed to close local PostgreSQL.');
        });
      });

      let appFactory: typeof createApp | undefined;
      let app: ReturnType<typeof createApp> | undefined;
      server.middlewares.use(async (incoming, outgoing, next) => {
        if (!/^\/api(?:\/|\?|$)/.test(incoming.url ?? '')) {
          next();
          return;
        }
        try {
          const { createApp: factory } = (await server.ssrLoadModule('/src/server/index.ts')) as {
            createApp: typeof createApp;
          };
          if (!app || appFactory !== factory) {
            const { createDatabase: bindDatabase } = (await server.ssrLoadModule('/src/server/db.ts')) as {
              createDatabase: typeof createDatabase;
            };
            app = factory({ ...config, DB: bindDatabase(db.pool) });
            appFactory = factory;
          }
          app(incoming, outgoing);
        } catch (error) {
          server.config.logger.error(error instanceof Error ? (error.stack ?? error.message) : 'Local API failed');
          outgoing.statusCode = 500;
          outgoing.setHeader('Content-Type', 'application/json');
          outgoing.end(JSON.stringify({ error: 'Local API failed. Check server logs.' }));
        }
      });
    },
  };
}
export default defineConfig({
  plugins: [react(), localApi()],
  server: {
    fs: {
      deny: [
        '.env',
        '.env.*',
        '.dev.vars',
        '.dev.vars.*',
        '*.{crt,pem,key,p12,pfx,cer,der}',
        '.npmrc',
        '.yarnrc.yml',
        '**/.git/**',
        '**/.wrangler/**',
      ],
    },
  },
});
