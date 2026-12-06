import { mkdir, readdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import pg from 'pg';
import { postgresTypes } from '../src/server/pg-types.mjs';

const migrations = new URL('../migrations/postgres/', import.meta.url);

export async function openLocalDatabase(
  path = process.env.CATALOG_DB || '.wrangler/catalogmatch.pgdata',
  { connectionString = path === ':memory:' ? '' : process.env.DATABASE_URL } = {},
) {
  let embedded;
  let socket;
  if (!connectionString) {
    const dataDir = path === ':memory:' ? 'memory://' : resolve(path);
    if (path !== ':memory:') await mkdir(dirname(dataDir), { recursive: true });
    embedded = await PGlite.create(dataDir);
    socket = new PGLiteSocketServer({ db: embedded, host: '127.0.0.1', port: 0 });
    try {
      await socket.start();
    } catch (error) {
      await embedded.close();
      throw error;
    }
    connectionString = `postgresql://postgres@${socket.getServerConn()}/postgres?sslmode=disable`;
  }

  const pool = new pg.Pool({
    connectionString,
    max: embedded ? 1 : 10,
    connectionTimeoutMillis: embedded ? 15_000 : 5000,
    types: postgresTypes,
  });
  pool.on('error', (error) => console.error('Idle PostgreSQL connection failed', error.code ?? error.name));

  return {
    pool,
    async migrate() {
      const names = (await readdir(migrations)).filter((name) => name.endsWith('.sql')).sort();
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(1740158024)');
        await client.query('CREATE TABLE IF NOT EXISTS local_migrations (name TEXT PRIMARY KEY)');
        const existing = await client.query('SELECT name FROM local_migrations');
        const applied = new Set(existing.rows.map(({ name }) => name));
        for (const name of names) {
          if (applied.has(name)) continue;
          await client.query(await readFile(new URL(name, migrations), 'utf8'));
          await client.query('INSERT INTO local_migrations (name) VALUES ($1)', [name]);
        }
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      try {
        await pool.end();
      } finally {
        try {
          await socket?.stop();
        } finally {
          await embedded?.close();
        }
      }
    },
  };
}
