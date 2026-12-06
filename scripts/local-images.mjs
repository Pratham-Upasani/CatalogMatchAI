import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const imageKey = new RegExp(`^${uuid}/${uuid}$`, 'i');

export function localImages(directory = process.env.CATALOG_IMAGES || '.wrangler/images') {
  const root = resolve(directory);
  const pathFor = (key) => {
    if (!imageKey.test(key)) throw new Error('Invalid product image key.');
    return resolve(root, key);
  };

  return {
    async put(key, bytes) {
      const path = pathFor(key);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes, { flag: 'wx' });
    },
    async get(key) {
      try {
        return await readFile(pathFor(key));
      } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
      }
    },
    async delete(key) {
      await rm(pathFor(key), { force: true });
    },
  };
}
