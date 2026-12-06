import { mkdtempSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { openLocalDatabase } from '../../scripts/local-db.mjs';
import { copySqlite } from '../../scripts/sqlite-copy.mjs';

it('preserves the old data, rolls back a failed PostgreSQL copy and makes retries safe', async () => {
  const fixture = mkdtempSync(join(tmpdir(), 'catalogmatch-copy-'));
  const path = join(fixture, 'legacy.sqlite');
  const legacy = new DatabaseSync(path);
  legacy.exec(readFileSync('migrations/0001_auth.sql', 'utf8'));
  legacy.exec(readFileSync('migrations/0002_catalogmatch.sql', 'utf8'));
  legacy.exec(`
    INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt)
      VALUES ('legacy-user','Legacy Seller','legacy-seller@example.test',1,'2026-12-01T10:00:00Z','2026-12-01T10:00:00Z');
    INSERT INTO account(id,accountId,providerId,userId,password,createdAt,updatedAt)
      VALUES ('legacy-account','legacy-user','credential','legacy-user','fixture-hash','2026-12-01T10:00:00Z','2026-12-01T10:00:00Z');
    INSERT INTO stores(id,owner_id,slug,name,owner_name,phone,category,product_limit)
      VALUES ('legacy-store','legacy-user','legacy-shop','Legacy Shop','Legacy Seller','9999999999','Hardware',50);
    INSERT INTO catalogues(store_id,id,name,active_revision) VALUES ('legacy-store','legacy-list','Legacy List','published-a');
    INSERT INTO products(store_id,id,catalogue_id,revision,sku,identity_key,name,price_paise,stock,search_terms)
      VALUES ('legacy-store','legacy-product','legacy-list','published-a','BOLT-5','sku:bolt-5','Steel Bolt',12500,12,'steel bolt bolt 5');
  `);
  legacy.close();
  const original = readFileSync(path);
  const database = await openLocalDatabase(':memory:');
  try {
    await database.migrate();
    await database.pool.query('ALTER TABLE products ADD CONSTRAINT fixture_limit CHECK (stock < 10)');
    await expect(copySqlite(path, database.pool)).rejects.toThrow('fixture_limit');
    expect((await database.pool.query('SELECT COUNT(*) AS total FROM stores')).rows[0].total).toBe(0);
    await database.pool.query('ALTER TABLE products DROP CONSTRAINT fixture_limit');
    await expect(copySqlite(path, database.pool)).resolves.toMatchObject({
      status: 'copied',
      counts: { products: 1, user: 1 },
    });
    expect((await database.pool.query('SELECT id,stock,price_paise FROM published_products')).rows).toEqual([
      { id: 'legacy-product', stock: 12, price_paise: 12500 },
    ]);
    expect((await database.pool.query('SELECT "emailVerified" FROM "user"')).rows[0].emailVerified).toBe(true);
    expect((await database.pool.query('SELECT password FROM account')).rows[0].password).toBe('fixture-hash');
    await expect(copySqlite(path, database.pool)).resolves.toMatchObject({ status: 'already-copied' });
    expect(readFileSync(path)).toEqual(original);
  } finally {
    await database.close();
    unlinkSync(path);
    rmdirSync(fixture);
  }
}, 30_000);
