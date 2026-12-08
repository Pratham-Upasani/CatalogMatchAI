import { DomainError } from '../shared/domain';

export const imageMaxBytes = 512 * 1024;
export const imageTypeList = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type ImageType = (typeof imageTypeList)[number];

export interface ImageStore {
  readonly attachedByteLimit?: number;
  put(key: string, bytes: Uint8Array, contentType: ImageType): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
}

const textAt = (bytes: Uint8Array, offset: number, length: number) =>
  String.fromCharCode(...bytes.subarray(offset, offset + length));

export function validateImage(bytes: Uint8Array, claimedType: string): ImageType {
  if (bytes.length > imageMaxBytes) throw new DomainError('Choose a photo no larger than 512 KiB.', 413);
  if (bytes.length < 12) throw new DomainError('The image file is incomplete.');
  let detected: ImageType | undefined;
  const pngHeader = [137, 80, 78, 71, 13, 10, 26, 10];
  if (
    bytes.length > 32 &&
    pngHeader.every((value, index) => bytes[index] === value) &&
    textAt(bytes, 12, 4) === 'IHDR'
  ) {
    detected = 'image/png';
  } else if (
    bytes[0] === 255 &&
    bytes[1] === 216 &&
    bytes[2] === 255 &&
    bytes.at(-2) === 255 &&
    bytes.at(-1) === 217
  ) {
    detected = 'image/jpeg';
  } else if (bytes.length >= 20 && textAt(bytes, 0, 4) === 'RIFF' && textAt(bytes, 8, 4) === 'WEBP') {
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (
      header.getUint32(4, true) + 8 === bytes.length &&
      ['VP8 ', 'VP8L', 'VP8X'].includes(textAt(bytes, 12, 4))
    ) {
      detected = 'image/webp';
    }
  }
  if (!detected || detected !== claimedType.toLowerCase()) {
    throw new DomainError('Choose a valid JPEG, PNG or WebP image.');
  }
  return detected;
}

export function kvImages(namespace: KVNamespace): ImageStore {
  return {
    attachedByteLimit: 850_000_000,
    async put(key, bytes) {
      try {
        await namespace.put(key, new Uint8Array(bytes).buffer);
      } catch {
        throw new DomainError('Photo storage is temporarily unavailable. Try again later.', 503);
      }
    },
    async get(key) {
      const value = await namespace.get(key, 'arrayBuffer');
      return value ? new Uint8Array(value) : null;
    },
    async delete(key) {
      await namespace.delete(key);
    },
  };
}

export function r2Images(bucket: R2Bucket): ImageStore {
  return {
    async put(key, bytes, contentType) {
      await bucket.put(key, new Uint8Array(bytes).buffer, {
        httpMetadata: { contentType, cacheControl: 'public, max-age=3600' },
      });
    },
    async get(key) {
      const object = await bucket.get(key);
      return object ? new Uint8Array(await object.arrayBuffer()) : null;
    },
    async delete(key) {
      await bucket.delete(key);
    },
  };
}
