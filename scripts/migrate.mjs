import { existsSync } from 'node:fs';
import { openLocalDatabase } from './local-db.mjs';

if (existsSync('.dev.vars')) process.loadEnvFile('.dev.vars');
const db = await openLocalDatabase();
try {
  await db.migrate();
  console.log('PostgreSQL migrations applied.');
} finally {
  await db.close();
}
