import { describe, expect, it } from 'vitest';
import { validateImage } from '../../src/server/images';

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
