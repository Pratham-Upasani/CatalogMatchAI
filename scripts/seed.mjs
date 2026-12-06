import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { hashPassword } from 'better-auth/crypto';
import { openLocalDatabase } from './local-db.mjs';

const fixtureDir = process.env.CATALOG_FIXTURES || '.wrangler';
const accountsFile = resolve(fixtureDir, 'demo-accounts.json');
const token = () => randomBytes(24).toString('base64url');
mkdirSync(fixtureDir, { recursive: true });
const localVars = existsSync('.dev.vars') ? readFileSync('.dev.vars', 'utf8') : '';
if (!/^AUTH_SECRET=\S{32,}$/m.test(localVars)) {
  const vars = localVars.replace(/^AUTH_SECRET=.*$/m, '').trim();
  writeFileSync('.dev.vars', `${vars ? `${vars}\n` : ''}AUTH_SECRET=${token()}\n`);
}
process.loadEnvFile('.dev.vars');
const url = process.env.DATABASE_URL;
if (url && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)) {
  throw new Error('Demo accounts can only be seeded into a local database.');
}
const credentials = existsSync(accountsFile)
  ? JSON.parse(readFileSync(accountsFile, 'utf8'))
  : {
      admin: { email: 'admin@catalogmatch.test', password: token() },
      seller: { email: 'seller@catalogmatch.test', password: token() },
    };

const demoProducts = [
  ['MOU-101', 'Wired optical mouse', 'Computer accessories', 'USB-A · 1200 DPI', 450, 160],
  ['MOU-102', 'Wireless mouse', 'Computer accessories', '2.4 GHz · USB receiver', 799, 60],
  ['KEY-101', 'USB keyboard', 'Computer accessories', 'Full size · wired', 650, 120],
  ['KEY-102', 'Compact mechanical keyboard', 'Computer accessories', '68 keys · wired', 2490, 18],
  ['USB-032', '32 GB USB drive', 'Storage', 'USB 3.0 · USB-A', 550, 100],
  ['USB-064', '64 GB USB drive', 'Storage', 'USB 3.0 · USB-A', 780, 80],
  ['LAP-014', '14-inch business laptop', 'Computers', '8 GB RAM · 256 GB SSD', 30500, 25],
  ['HUB-004', '4-port USB hub', 'Computer accessories', 'USB-A · bus powered', 540, 40],
  ['CAB-002', 'USB-C charging cable', 'Computer accessories', '2 metres', 240, 95],
  ['MON-024', '24-inch LED monitor', 'Computers', '1080p · HDMI', 6800, 0],
];

const database = await openLocalDatabase();
let client;
try {
  await database.migrate();
  client = await database.pool.connect();
  await client.query('BEGIN');
  for (const [role, login] of Object.entries(credentials)) {
    await client.query(
      `INSERT INTO "user"(id,name,email,"emailVerified","createdAt","updatedAt")
       VALUES ($1,$2,$3,true,now(),now()) ON CONFLICT(email) DO NOTHING`,
      [randomUUID(), role === 'admin' ? 'Demo Administrator' : 'Aarav Sharma', login.email],
    );
    const hash = await hashPassword(login.password);
    await client.query(
      `INSERT INTO account(id,"accountId","providerId","userId",password,"createdAt","updatedAt")
       SELECT $1,id,'credential',id,$2,now(),now() FROM "user" WHERE email=$3
       ON CONFLICT("providerId","accountId") DO NOTHING`,
      [randomUUID(), hash, login.email],
    );
  }
  await client.query('INSERT INTO admins SELECT id FROM "user" WHERE email=$1 ON CONFLICT DO NOTHING', [
    credentials.admin.email,
  ]);
  const storeId = randomUUID();
  const created = await client.query(
    `INSERT INTO stores(id,owner_id,slug,name,owner_name,phone,category,product_limit)
     SELECT $1,id,'sharma-electronics','Sharma Electronics','Aarav Sharma','+1 202-555-0142','Electronics',50
     FROM "user" WHERE email=$2 ON CONFLICT DO NOTHING RETURNING id`,
    [storeId, credentials.seller.email],
  );
  if (created.rowCount) {
    const catalogueId = randomUUID();
    const revision = randomUUID();
    await client.query('INSERT INTO catalogues(store_id,id,name,active_revision) VALUES ($1,$2,$3,$4)', [
      storeId,
      catalogueId,
      'Computer accessories',
      revision,
    ]);
    for (const [sku, name, category, specs, price, stock] of demoProducts) {
      const search = `${sku} ${name} ${category} ${specs}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
      await client.query(
        `INSERT INTO products(store_id,id,catalogue_id,revision,sku,identity_key,name,category,specs,price_paise,stock,search_terms)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          storeId,
          randomUUID(),
          catalogueId,
          revision,
          sku,
          `sku:${sku.toLowerCase()}`,
          name,
          category,
          specs,
          price * 100,
          stock,
          search,
        ],
      );
    }
  }
  await client.query('COMMIT');
} catch (error) {
  await client?.query('ROLLBACK');
  throw error;
} finally {
  client?.release();
  await database.close();
}
writeFileSync(accountsFile, `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600 });
console.log(`Local demo logins saved to ${accountsFile}`);
