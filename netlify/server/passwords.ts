import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * Password storage. scrypt is deliberately slow and memory-hard, and every account gets its
 * own random salt, so a stolen table cannot be attacked with precomputed hashes.
 *
 * A stored value looks like `scrypt$<N>$<r>$<p>$<salt>$<key>`. The parameters travel with the
 * hash so they can be raised later without invalidating the accounts already created.
 */

const COST = 32_768;   // N, the CPU/memory cost (2^15)
const BLOCK = 8;       // r, block size
const PARALLEL = 1;    // p
const KEY_BYTES = 64;
const SALT_BYTES = 16;
const MAX_MEMORY = 96 * 1024 * 1024; // N=32768 with r=8 needs about 33.5 MB

export const MIN_PASSWORD_CHARS = 8;
export const MAX_PASSWORD_CHARS = 200;
export const MAX_EMAIL_CHARS = 160;

const STORED = /^scrypt\$(\d{1,7})\$(\d{1,2})\$(\d{1,2})\$([A-Za-z0-9+/]{16,64}={0,2})\$([A-Za-z0-9+/]{40,128}={0,2})$/;

const derive = (password: string, salt: Buffer, cost: number, block: number, parallel: number) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, KEY_BYTES, { N: cost, r: block, p: parallel, maxmem: MAX_MEMORY }, (error, key) => {
      if (error) reject(error); else resolve(key);
    });
  });

/** Hashes a password with a fresh salt. The plaintext is never stored or logged. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await derive(password.normalize('NFKC'), salt, COST, BLOCK, PARALLEL);
  return ['scrypt', COST, BLOCK, PARALLEL, salt.toString('base64'), key.toString('base64')].join('$');
}

/** Compares in constant time. A damaged or hostile record fails closed instead of throwing. */
export async function verifyPassword(password: unknown, stored: unknown): Promise<boolean> {
  if (typeof password !== 'string' || typeof stored !== 'string') return false;
  if (!password || password.length > MAX_PASSWORD_CHARS) return false;
  const match = STORED.exec(stored);
  if (!match) return false;
  const cost = Number(match[1]);
  const block = Number(match[2]);
  const parallel = Number(match[3]);
  if (cost < 16_384 || cost > 1_048_576 || block < 1 || block > 32 || parallel < 1 || parallel > 16) return false;
  const salt = Buffer.from(match[4], 'base64');
  const expected = Buffer.from(match[5], 'base64');
  if (salt.length < 8 || expected.length !== KEY_BYTES) return false;
  let key: Buffer;
  try {
    key = await derive(password.normalize('NFKC'), salt, cost, block, parallel);
  } catch {
    return false;
  }
  return timingSafeEqual(key, expected);
}

let decoy: Promise<string> | null = null;

/** Spends the same work when an account does not exist, so response time does not reveal which emails are registered. */
export async function spendDecoyWork(password: unknown): Promise<void> {
  decoy ??= hashPassword(randomBytes(24).toString('hex'));
  const candidate = typeof password === 'string' && password ? password : 'decoy-password';
  await verifyPassword(candidate, await decoy);
}

/* ASCII addresses only: no homographs, and every provider the app targets accepts them. */
const EMAIL = /^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,24}$/;

/** Trims, lowercases and shape-checks an address. Returns '' when it is not usable. */
export function normalizeEmail(value: unknown): string {
  if (typeof value !== 'string') return '';
  const email = value.trim().toLowerCase();
  if (!email || email.length > MAX_EMAIL_CHARS) return '';
  return EMAIL.test(email) ? email : '';
}

/** Returns the password when it meets the minimum rules, otherwise ''. */
export function readPassword(value: unknown): string {
  if (typeof value !== 'string') return '';
  const password = value.normalize('NFKC');
  if (password.length < MIN_PASSWORD_CHARS || password.length > MAX_PASSWORD_CHARS) return '';
  return password.trim() ? password : '';
}

/** The greeting name for an account created with just an email: its local part, made readable. */
export function displayNameFromEmail(email: string): string {
  const local = (email.split('@')[0] ?? '')
    .replace(/[._+-]+/g, ' ')
    .replace(/[^\p{L}\p{N} ]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return local.slice(0, 40);
}
