import { Buffer } from 'node:buffer';
import { raw, Router } from 'express';
import { DomainError, identifier } from '../shared/domain';
import { seller } from './auth';
import { type AppContext, id, publicStore, route } from './core';
import { imageMaxBytes, imageTypeList, validateImage } from './images';

const photoStorageLimit = 8_000_000_000;
const productIdentity = `SELECT identity_key FROM published_products WHERE store_id=$1 AND id=$2`;
const storage = (c: AppContext) => {
  if (!c.env.IMAGES) throw new DomainError('Product photo storage is unavailable.', 503);
  return c.env.IMAGES;
};

export function imageRoutes() {
  const router = Router();
  router.put(
    '/seller/products/:id/image',
    raw({ type: [...imageTypeList], limit: imageMaxBytes }),
    route(async (c) => {
      const store = await seller(c);
      const productId = identifier.parse(c.req.params.id);
      const bytes: unknown = c.req.body;
      if (!(bytes instanceof Uint8Array)) throw new DomainError('Choose a JPEG, PNG or WebP image.');
      const mime = validateImage(bytes, c.req.get('content-type')?.split(';')[0] ?? '');
      const db = c.env.DB;
      const owned = await db.prepare(productIdentity).bind(store.id, productId).first<string>('identity_key');
      if (!owned) throw new DomainError('Product not found.', 404);
      const images = storage(c);
      const version = id();
      const key = `${store.id}/${version}`;
      await images.put(key, bytes, mime);

      let oldKey: string | null;
      try {
        oldKey = await db.transaction(async (tx) => {
          await tx
            .prepare("SELECT pg_advisory_xact_lock(hashtextextended('catalogmatch-product-photos',0))")
            .run();
          await tx.prepare('SELECT id FROM stores WHERE id=$1 FOR UPDATE').bind(store.id).run();
          const identity = await tx
            .prepare(productIdentity)
            .bind(store.id, productId)
            .first<string>('identity_key');
          if (identity !== owned) throw new DomainError('The product changed. Reopen it to add a photo.', 409);
          const previous = await tx
            .prepare('SELECT object_key,size_bytes FROM product_images WHERE store_id=$1 AND identity_key=$2')
            .bind(store.id, owned)
            .first<{ object_key: string; size_bytes: number }>();
          const size = await tx
            .prepare('SELECT COALESCE(sum(size_bytes),0) AS total FROM product_images')
            .first<number>('total');
          if (
            (size ?? 0) + bytes.length - (previous?.size_bytes ?? 0) >
            (images.attachedByteLimit ?? photoStorageLimit)
          ) {
            throw new DomainError('The catalogue photo storage allowance has been reached.', 409);
          }
          await tx
            .prepare(`INSERT INTO product_images(store_id,identity_key,image_id,object_key,content_type,size_bytes)
          VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(store_id,identity_key) DO UPDATE SET image_id=excluded.image_id,
            object_key=excluded.object_key,content_type=excluded.content_type,size_bytes=excluded.size_bytes`)
            .bind(store.id, owned, version, key, mime, bytes.length)
            .run();
          return previous?.object_key ?? null;
        });
      } catch (error) {
        await images.delete(key).catch(() => undefined);
        throw error;
      }
      if (oldKey) await images.delete(oldKey).catch(() => undefined);
      return c.res.status(204).end();
    }),
  );

  router.delete(
    '/seller/products/:id/image',
    route(async (c) => {
      const store = await seller(c);
      const productId = identifier.parse(c.req.params.id);
      const images = storage(c);
      const key = await c.env.DB.transaction(async (tx) => {
        await tx.prepare('SELECT id FROM stores WHERE id=$1 FOR UPDATE').bind(store.id).run();
        const identity = await tx.prepare(productIdentity).bind(store.id, productId).first<string>('identity_key');
        if (!identity) throw new DomainError('Product not found.', 404);
        return tx
          .prepare('DELETE FROM product_images WHERE store_id=$1 AND identity_key=$2 RETURNING object_key')
          .bind(store.id, identity)
          .first<string>('object_key');
      });
      if (key) await images.delete(key).catch(() => undefined);
      return c.res.status(204).end();
    }),
  );

  router.get(
    '/store/:slug/images/:imageId',
    route(async (c) => {
      const store = await publicStore(c);
      const version = identifier.parse(c.req.params.imageId);
      const photo = await c.env.DB.prepare(`SELECT i.object_key,i.content_type FROM product_images i
      JOIN published_products p ON p.store_id=i.store_id AND p.identity_key=i.identity_key
      WHERE i.store_id=$1 AND i.image_id=$2`)
        .bind(store.id, version)
        .first<{ object_key: string; content_type: string }>();
      if (!photo) throw new DomainError('Photo not found.', 404);
      const origin = c.env.PUBLIC_IMAGE_ORIGIN;
      if (origin && URL.canParse(origin)) {
        const destination = new URL(origin);
        if (destination.protocol === 'https:' && !destination.username && !destination.password) {
          destination.pathname = `/${photo.object_key}`;
          destination.search = '';
          destination.hash = '';
          c.res.set('Cache-Control', 'public, max-age=3600');
          return c.res.redirect(302, destination.toString());
        }
      }
      const bytes = await storage(c).get(photo.object_key);
      if (!bytes) throw new DomainError('Photo not found.', 404);
      c.res.set('Cache-Control', 'public, max-age=3600');
      return c.res.type(photo.content_type).send(Buffer.from(bytes));
    }),
  );
  return router;
}
