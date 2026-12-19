import { MAX_IMAGE_BYTES, MAX_IMAGE_SIDE } from './config.js';

/**
 * Attached pictures. The browser downscales to a small JPEG/WebP before upload, but nothing
 * here trusts that: the bytes are sniffed, sized and capped again on the server, and only a
 * PNG, JPEG or WebP that passes every check is ever stored or sent to the model.
 */

export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type ImageMime = (typeof IMAGE_TYPES)[number];

/** What a stored message row carries: the real media type and base64 bytes, no data: prefix. */
export type StoredImage = { mime: ImageMime; data: string };

/** Why an uploaded picture was refused. `large` covers both byte and pixel limits. */
export type ImageProblem = 'type' | 'large';

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

const u16 = (bytes: Uint8Array, at: number) => (bytes[at] << 8) | bytes[at + 1];
const u24 = (bytes: Uint8Array, at: number) => (bytes[at] << 16) | (bytes[at + 1] << 8) | bytes[at + 2];
const u32 = (bytes: Uint8Array, at: number) =>
  ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;

/** The real type, from the leading bytes, never from the declared one. */
export function sniffImage(bytes: Uint8Array): ImageMime | null {
  if (bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'image/webp';
  return null;
}

const jpegSize = (bytes: Uint8Array): { width: number; height: number } | null => {
  let at = 2;
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) { at += 1; continue; }
    let marker = bytes[at + 1];
    while (marker === 0xff) { at += 1; marker = bytes[at + 1]; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = u16(bytes, at + 2);
    if (length < 2) return null;
    // SOF0-SOF15 carry the frame size; C4 (DHT), C8 (JPG) and CC (DAC) share the range but are not frames.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = u16(bytes, at + 5);
      const width = u16(bytes, at + 7);
      return width && height ? { width, height } : null;
    }
    at += 2 + length;
  }
  return null;
};

const webpSize = (bytes: Uint8Array): { width: number; height: number } | null => {
  const chunk = ascii(bytes, 12, 4);
  if (chunk === 'VP8 ') {
    if (bytes.length < 30 || bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) return null;
    // VP8 keeps both dimensions as 14-bit little-endian values.
    const little = (at: number) => (bytes[at] | (bytes[at + 1] << 8)) & 0x3fff;
    return { width: little(26), height: little(28) };
  }
  if (chunk === 'VP8L') {
    if (bytes.length < 25 || bytes[20] !== 0x2f) return null;
    const bits = (bytes[21] | (bytes[22] << 8) | (bytes[23] << 16) | (bytes[24] << 24)) >>> 0;
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X') {
    if (bytes.length < 30) return null;
    // The extended header stores both canvas dimensions as 24-bit *little-endian* values,
    // one less than the real size. Read them the other way round and a 512px picture looks
    // like a 16-million-pixel one, which the size cap then refuses.
    const little24 = (at: number) => bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16);
    return { width: little24(24) + 1, height: little24(27) + 1 };
  }
  return null;
};

/** Pixel size, so a tiny file cannot hide a huge canvas. Null when the header is unusable. */
export function imageSize(bytes: Uint8Array, mime: ImageMime): { width: number; height: number } | null {
  if (mime === 'image/png') {
    if (bytes.length < 24 || ascii(bytes, 12, 4) !== 'IHDR') return null;
    const width = u32(bytes, 16);
    const height = u32(bytes, 20);
    return width && height ? { width, height } : null;
  }
  return mime === 'image/jpeg' ? jpegSize(bytes) : webpSize(bytes);
}

/**
 * Validates one picture. Accepts `{data}` or `{data, mime}`; the declared type is only a claim,
 * so a mismatch with the real bytes is refused rather than trusted. `maxBytes` is the caller's
 * cap: an upload and a picture drawn here are bounded differently.
 */
export function readImage(value: unknown, maxBytes = MAX_IMAGE_BYTES): { image: StoredImage } | { problem: ImageProblem } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { problem: 'type' };
  const { data, mime } = value as { data?: unknown; mime?: unknown };
  if (typeof data !== 'string' || !data) return { problem: 'type' };
  if (data.length > Math.ceil(maxBytes / 3) * 4) return { problem: 'large' };
  if (data.length % 4 !== 0 || !BASE64.test(data)) return { problem: 'type' };

  const bytes = new Uint8Array(Buffer.from(data, 'base64'));
  if (bytes.length > maxBytes) return { problem: 'large' };
  const real = sniffImage(bytes);
  if (!real) return { problem: 'type' };
  if (typeof mime === 'string' && mime && mime !== real) return { problem: 'type' };
  const size = imageSize(bytes, real);
  if (!size || size.width < 1 || size.height < 1) return { problem: 'type' };
  if (size.width > MAX_IMAGE_SIDE || size.height > MAX_IMAGE_SIDE) return { problem: 'large' };
  return { image: { mime: real, data } };
}

/** The form the model and the browser both read. */
export const imageDataUrl = (image: { mime: string; data: string }) =>
  `data:${image.mime};base64,${image.data}`;
