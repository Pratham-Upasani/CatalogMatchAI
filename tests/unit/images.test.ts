import { describe, expect, it } from 'vitest';
import { kvImages, validateImage } from '../../src/server/images';

const pixel = Uint8Array.from(
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jq3cAAAAASUVORK5CYII=',
    'base64',
  ),
);

describe('Product image validation', () => {
  it('detects a PNG and rejects a mismatched MIME type', () => {
    expect(validateImage(pixel, 'image/png')).toBe('image/png');
    expect(() => validateImage(pixel, 'image/jpeg')).toThrow();
  });

  it('rejects active content and images over the upload limit', () => {
    expect(() => validateImage(new TextEncoder().encode('<svg />'), 'image/svg+xml')).toThrow();
    expect(() => validateImage(new Uint8Array(512 * 1024 + 1), 'image/png')).toThrow();
  });
});

it('round-trips the exact photo bytes through a Workers KV binding', async () => {
  const stored = new Map<string, ArrayBuffer>();
  const binding = {
    async put(key: string, value: ArrayBuffer) {
      stored.set(key, value);
    },
    async get(key: string) {
      return stored.get(key) ?? null;
    },
    async delete(key: string) {
      stored.delete(key);
    },
  } as KVNamespace;
  const images = kvImages(binding);
  const key = 'supplier/photo';
  const buffer = new Uint8Array(pixel.length + 2);
  buffer.set(pixel, 1);
  await images.put(key, buffer.subarray(1, -1), 'image/png');
  expect(await images.get(key)).toEqual(pixel);

  await images.delete(key);
  expect(await images.get(key)).toBeNull();
});
