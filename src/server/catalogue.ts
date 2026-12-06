import { Router } from 'express';
import { z } from 'zod';
import {
  DomainError,
  identifier,
  mappingSchema,
  normalize,
  normalizeProduct,
  type NormalizedProduct,
  type Product,
} from '../shared/domain';
import { seller } from './auth';
import { dbError, id, json, lockStore, route } from './core';
import type { Database } from './db';

export const publicColumns = `p.id,p.name,p.sku,p.variant,p.category,p.specs,p.price_paise AS "pricePaise",p.stock,
  (SELECT '/api/store/' || s.slug || '/images/' || pi.image_id FROM product_images pi
  JOIN stores s ON s.id=pi.store_id WHERE pi.store_id=p.store_id AND pi.identity_key=p.identity_key) AS "imageUrl"`;
const routes = Router();
const catalogueName = z.string().trim().min(1).max(100);
const maxChunk = 100;
const productValues = (item: NormalizedProduct) => [
  item.sku,
  item.identity,
  item.name,
  item.variant,
  item.category,
  item.specs,
  item.pricePaise,
  item.stock,
  item.searchTerms,
];

export async function findProducts(db: Database, storeId: string, input: string, limit = 8, skuInput = input) {
  const terms = normalize(input).split(' ').filter(Boolean).slice(0, 12);
  if (!terms.length) return [];
  const sku = skuInput.trim().normalize('NFKC').toLowerCase();
  const { results } = await db
    .prepare(`SELECT ${publicColumns} FROM published_products p
    WHERE p.store_id=$1 AND (p.identity_key=$3 OR p.search_document @@ plainto_tsquery('simple', $2))
    ORDER BY (p.identity_key=$3) DESC,ts_rank(p.search_document,plainto_tsquery('simple', $2)) DESC,p.price_paise,p.id
    LIMIT $4`)
    .bind(storeId, terms.join(' '), `sku:${sku}`, limit)
    .all<Product>();
  const exact = results[0];
  return exact?.sku && exact.sku.normalize('NFKC').toLowerCase() === sku ? [exact] : results;
}

export async function listProducts(db: Database, storeId: string, offset: number, catalogueId?: string) {
  const statement = db.prepare(`SELECT ${publicColumns},p.catalogue_id AS "catalogueId" FROM published_products p
    WHERE p.store_id=$1 AND ($2::text IS NULL OR p.catalogue_id=$2)
    ORDER BY lower(p.name),p.id LIMIT 24 OFFSET $3`);
  return (await statement.bind(storeId, catalogueId ?? null, offset).all<Product & { catalogueId: string }>())
    .results;
}

routes.get(
  '/catalogues',
  route(async (c) => {
    const store = await seller(c);
    const { results } = await c.env.DB.prepare(`SELECT c.id,c.name,c.generation,
    (SELECT COUNT(*) FROM published_products p WHERE p.store_id=c.store_id AND p.catalogue_id=c.id) AS "productCount"
    FROM catalogues c WHERE c.store_id=$1 ORDER BY c.name,c.id`)
      .bind(store.id)
      .all();
    return c.res.json({ catalogues: results });
  }),
);
routes.post(
  '/catalogues',
  route(async (c) => {
    const store = await seller(c);
    const { name } = await json(c, z.object({ name: catalogueName }));
    const catalogueId = id();
    await c.env.DB.prepare('INSERT INTO catalogues(store_id,id,name,active_revision) VALUES ($1,$2,$3,$4)')
      .bind(store.id, catalogueId, name, id())
      .run();
    return c.res.status(201).json({ id: catalogueId, name });
  }),
);
routes.patch(
  '/catalogues/:id',
  route(async (c) => {
    const store = await seller(c);
    const { name } = await json(c, z.object({ name: catalogueName }));
    const result = await c.env.DB.prepare('UPDATE catalogues SET name=$1 WHERE store_id=$2 AND id=$3 RETURNING id')
      .bind(name, store.id, c.req.params.id)
      .first();
    if (!result) throw new DomainError('Catalogue not found.', 404);
    return c.res.json({ ok: true });
  }),
);
routes.delete(
  '/catalogues/:id',
  route(async (c) => {
    const store = await seller(c);
    const db = c.env.DB;
    const [, result] = await db.batch([
      lockStore(db, store.id),
      db
        .prepare('DELETE FROM catalogues WHERE store_id=$1 AND id=$2 RETURNING id')
        .bind(store.id, c.req.params.id),
    ]);
    if (!result.results.length) throw new DomainError('Catalogue not found.', 404);
    return c.res.json({ ok: true });
  }),
);
routes.get(
  '/products',
  route(async (c) => {
    const store = await seller(c);
    const { page, catalogue } = z
      .object({ page: z.coerce.number().int().min(0).max(999).default(0), catalogue: identifier.optional() })
      .parse(c.req.query);
    return c.res.json({ products: await listProducts(c.env.DB, store.id, page * 24, catalogue) });
  }),
);
routes.post(
  '/products',
  route(async (c) => {
    const store = await seller(c);
    const input = await json(c, z.object({ catalogueId: identifier, product: z.unknown() }));
    const product = normalizeProduct(input.product);
    const productId = id();
    const db = c.env.DB;
    const [, inserted] = await db
      .batch([
        lockStore(db, store.id),
        db
          .prepare(`INSERT INTO products(store_id,id,catalogue_id,revision,sku,identity_key,name,variant,category,specs,price_paise,stock,search_terms)
        SELECT store_id,$1,id,active_revision,$2,$3,$4,$5,$6,$7,$8,$9,$10 FROM catalogues WHERE store_id=$11 AND id=$12 RETURNING id`)
          .bind(productId, ...productValues(product), store.id, input.catalogueId),
        db
          .prepare('UPDATE catalogues SET generation=generation+1 WHERE store_id=$1 AND id=$2')
          .bind(store.id, input.catalogueId),
      ])
      .catch(dbError);
    if (!inserted.results.length) throw new DomainError('Catalogue not found.', 404);
    return c.res.status(201).json({ id: productId });
  }),
);
routes.patch(
  '/products/:id',
  route(async (c) => {
    const store = await seller(c);
    const product = normalizeProduct(await json(c, z.unknown()));
    const productId = c.req.params.id;
    const db = c.env.DB;
    const [, updated] = await db
      .batch([
        lockStore(db, store.id),
        db
          .prepare(`UPDATE products SET sku=$1,identity_key=$2,name=$3,variant=$4,category=$5,specs=$6,price_paise=$7,stock=$8,search_terms=$9
        WHERE store_id=$10 AND id=$11 AND EXISTS (SELECT 1 FROM published_products p WHERE p.store_id=$10 AND p.id=$11) RETURNING id`)
          .bind(...productValues(product), store.id, productId),
        db
          .prepare(`UPDATE catalogues SET generation=generation+1 WHERE store_id=$1 AND id=
        (SELECT catalogue_id FROM published_products WHERE store_id=$1 AND id=$2)`)
          .bind(store.id, productId),
      ])
      .catch(dbError);
    if (!updated.results.length) throw new DomainError('Product not found.', 404);
    return c.res.json({ ok: true });
  }),
);
routes.delete(
  '/products/:id',
  route(async (c) => {
    const store = await seller(c);
    const productId = c.req.params.id;
    const db = c.env.DB;
    const [, , removed] = await db.batch([
      lockStore(db, store.id),
      db
        .prepare(`UPDATE catalogues SET generation=generation+1 WHERE store_id=$1 AND id=
      (SELECT catalogue_id FROM published_products WHERE store_id=$1 AND id=$2)`)
        .bind(store.id, productId),
      db
        .prepare(`DELETE FROM products WHERE store_id=$1 AND id=$2 AND EXISTS
      (SELECT 1 FROM published_products p WHERE p.store_id=$1 AND p.id=$2) RETURNING id`)
        .bind(store.id, productId),
    ]);
    if (!removed.results.length) throw new DomainError('Product not found.', 404);
    return c.res.json({ ok: true });
  }),
);

routes.post(
  '/imports',
  route(async (c) => {
    const store = await seller(c);
    const { catalogueId, expected, mapping } = await json(
      c,
      z.object({
        catalogueId: identifier,
        expected: z.number().int().min(1).max(20_000),
        mapping: mappingSchema,
        confirmed: z.literal(true),
      }),
    );
    const importId = id();
    if (expected > store.product_limit) throw new DomainError('This file exceeds the store’s plan limit.', 409);
    const result =
      await c.env.DB.prepare(`INSERT INTO imports(store_id,id,catalogue_id,base_generation,expected_rows,confirmed_mapping)
    SELECT store_id,$1,id,generation,$2,$3::jsonb FROM catalogues WHERE store_id=$4 AND id=$5 RETURNING id`)
        .bind(importId, expected, JSON.stringify(mapping), store.id, catalogueId)
        .first();
    if (!result) throw new DomainError('Catalogue not found.', 404);
    return c.res.status(201).json({ id: importId });
  }),
);
routes.put(
  '/imports/:id/rows',
  route(async (c) => {
    const store = await seller(c);
    const input = await json(
      c,
      z.object({ offset: z.number().int().min(0).max(19_999), rows: z.array(z.unknown()).min(1).max(maxChunk) }),
    );
    const importId = c.req.params.id;
    await c.env.DB.transaction(async (db) => {
      await lockStore(db, store.id).run();
      const draft = await db
        .prepare("SELECT expected_rows FROM imports WHERE store_id=$1 AND id=$2 AND status='draft'")
        .bind(store.id, importId)
        .first<number>('expected_rows');
      if (!draft) throw new DomainError('Import draft not found.', 404);
      if (input.offset + input.rows.length > draft)
        throw new DomainError('The chunk exceeds the declared row count.');
      const errors: { row: number; message: string }[] = [];
      const identities = new Set<string>();
      const items = input.rows.flatMap((row, index) => {
        const slot = input.offset + index + 1;
        try {
          const item = normalizeProduct(row);
          if (identities.has(item.identity)) throw new DomainError('Duplicate product in this upload.');
          identities.add(item.identity);
          return [{ ...item, id: id(), slot }];
        } catch (error) {
          if (!(error instanceof DomainError)) throw error;
          errors.push({ row: slot + 1, message: error.message });
          return [];
        }
      });
      if (errors.length) throw new DomainError('Fix the invalid rows and try again.', 400, errors);
      const payload = JSON.stringify(items);
      const collision = await db
        .prepare(`SELECT (j.value->>'slot')::integer AS row FROM jsonb_array_elements($1::jsonb) j
      JOIN products p ON p.store_id=$2 AND p.revision=$3 AND p.identity_key=j.value->>'identity'
      WHERE p.row_number<>(j.value->>'slot')::integer LIMIT 1`)
        .bind(payload, store.id, importId)
        .first<number>('row');
      if (collision)
        throw new DomainError('Duplicate product in this upload.', 409, [
          { row: collision + 1, message: 'SKU or product identity already appears in another row.' },
        ]);
      await db
        .prepare(`INSERT INTO products(store_id,id,catalogue_id,revision,sku,identity_key,name,variant,category,specs,price_paise,stock,search_terms,row_number)
      SELECT i.store_id,j.value->>'id',i.catalogue_id,i.id,j.value->>'sku',j.value->>'identity',j.value->>'name',j.value->>'variant',
        j.value->>'category',j.value->>'specs',(j.value->>'pricePaise')::bigint,(j.value->>'stock')::integer,
        j.value->>'searchTerms',(j.value->>'slot')::integer
      FROM imports i CROSS JOIN jsonb_array_elements($1::jsonb) j WHERE i.store_id=$2 AND i.id=$3 AND i.status='draft'
      ON CONFLICT(store_id,catalogue_id,revision,row_number) DO UPDATE SET sku=excluded.sku,identity_key=excluded.identity_key,
        name=excluded.name,variant=excluded.variant,category=excluded.category,specs=excluded.specs,price_paise=excluded.price_paise,
        stock=excluded.stock,search_terms=excluded.search_terms`)
        .bind(payload, store.id, importId)
        .run();
    }).catch(dbError);
    return c.res.json({ accepted: input.rows.length });
  }),
);
routes.post(
  '/imports/:id/publish',
  route(async (c) => {
    const store = await seller(c);
    const importId = c.req.params.id;
    await c.env.DB.transaction(async (db) => {
      await lockStore(db, store.id).run();
      const draft = await db
        .prepare('SELECT catalogue_id,status FROM imports WHERE store_id=$1 AND id=$2')
        .bind(store.id, importId)
        .first<{ catalogue_id: string; status: string }>();
      if (!draft) throw new DomainError('Import draft not found.', 404);
      if (draft.status === 'published') return;
      const published = await db
        .prepare(`UPDATE catalogues SET active_revision=$1,generation=generation+1 WHERE store_id=$2 AND id=$3 AND EXISTS (
      SELECT 1 FROM imports i WHERE i.store_id=catalogues.store_id AND i.catalogue_id=catalogues.id AND i.id=$1 AND i.status='draft'
      AND i.base_generation=catalogues.generation AND i.expected_rows=(SELECT COUNT(*) FROM products p
      WHERE p.store_id=i.store_id AND p.catalogue_id=i.catalogue_id AND p.revision=i.id)) RETURNING id`)
        .bind(importId, store.id, draft.catalogue_id)
        .first();
      if (!published)
        throw new DomainError(
          'The import is incomplete or the catalogue changed. Review the latest catalogue and retry.',
          409,
        );
      await db
        .prepare("UPDATE imports SET status='published' WHERE store_id=$1 AND id=$2")
        .bind(store.id, importId)
        .run();
    }).catch(dbError);
    return c.res.json({ ok: true });
  }),
);

export default routes;
