import { existsSync } from 'node:fs';
import { openLocalDatabase } from './local-db.mjs';
import { copySqlite } from './sqlite-copy.mjs';

if (existsSync('.dev.vars')) process.loadEnvFile('.dev.vars');
const connection = process.env.DATABASE_URL;
if (connection && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(connection).hostname)) {
  throw new Error('The SQLite copy only targets a development database on this computer.');
}

const database = await openLocalDatabase();
try {
  await database.migrate();
  const result = await copySqlite(process.env.CATALOG_LEGACY_DB || '.wrangler/catalogmatch.sqlite', database.pool);
  console.log(`SQLite copy ${result.status}.`, result.counts);
  if (result.status === 'source-missing') process.exitCode = 1;
} finally {
  await database.close();
}
