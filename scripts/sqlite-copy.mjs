import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const tables = [
  'user',
  'account',
  'stores',
  'admins',
  'entitlement_audit',
  'catalogues',
  'imports',
  'products',
  'buyer_profiles',
  'enquiries',
  'ai_usage',
];
const marker = 'catalogmatch-sqlite-v1';
const identifier = (name) => `"${name.replaceAll('"', '""')}"`;

async function insertRows(client, table, rows) {
  if (!rows.length) return;
  const columns = Object.keys(rows[0]);
  const values = [];
  const records = rows.map(
    (row) =>
      `(${columns
        .map((column) => {
          const value = column === 'emailVerified' ? Boolean(row[column]) : row[column];
          values.push(value);
          return `$${values.length}`;
        })
        .join(',')})`,
  );
  await client.query(
    `INSERT INTO ${identifier(table)} (${columns.map(identifier).join(',')}) VALUES ${records.join(',')}`,
    values,
  );
}

async function publishedCounts(database, source) {
  const query = 'SELECT store_id,count(*) AS total FROM published_products GROUP BY store_id ORDER BY store_id';
  const rows = source ? database.prepare(query).all() : (await database.query(query)).rows;
  return new Map(rows.map(({ store_id, total }) => [store_id, Number(total)]));
}

/** Copy durable rows from a read-only SQLite snapshot into an empty PostgreSQL database. */
export async function copySqlite(path, pool) {
  if (!existsSync(path)) return { status: 'source-missing', counts: {} };
  const source = new DatabaseSync(path, { readOnly: true });
  let client;
  try {
    source.exec('BEGIN');
    client = await pool.connect();
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('catalogmatch-local-import',0))");
    await client.query(`CREATE TABLE IF NOT EXISTS local_data_migrations (
      name TEXT PRIMARY KEY, copied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    const prior = await client.query('SELECT 1 FROM local_data_migrations WHERE name=$1', [marker]);
    if (prior.rowCount) {
      await client.query('COMMIT');
      return { status: 'already-copied', counts: {} };
    }
    if ((await client.query('SELECT 1 FROM "user" LIMIT 1')).rowCount) {
      throw new Error(
        'The destination already contains users. Choose an empty local PostgreSQL database for the SQLite copy.',
      );
    }
    const counts = {};
    for (const table of tables) {
      let chunk = [];
      let copied = 0;
      for (const row of source.prepare(`SELECT * FROM ${identifier(table)}`).iterate()) {
        chunk.push(row);
        if (chunk.length === 100) {
          await insertRows(client, table, chunk);
          copied += chunk.length;
          chunk = [];
        }
      }
      await insertRows(client, table, chunk);
      copied += chunk.length;
      const { rows } = await client.query(`SELECT count(*) AS count FROM ${identifier(table)}`);
      if (Number(rows[0].count) !== copied)
        throw new Error(`The copied ${table} row count does not match SQLite.`);
      counts[table] = copied;
    }
    const previous = await publishedCounts(source, true);
    const published = await publishedCounts(client, false);
    if (
      previous.size !== published.size ||
      [...previous].some(([store, total]) => published.get(store) !== total)
    ) {
      throw new Error('Published product counts did not match the source catalogue.');
    }
    await client.query('INSERT INTO local_data_migrations(name) VALUES ($1)', [marker]);
    await client.query('COMMIT');
    return { status: 'copied', counts };
  } catch (error) {
    await client?.query('ROLLBACK');
    throw error;
  } finally {
    client?.release();
    source.close();
  }
}
