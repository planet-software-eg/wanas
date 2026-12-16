import { createHash, randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { preferences } from '../../db/schema.js';
import { SESSION_TTL_SECONDS } from './config.js';
import { verifyGoogleIdToken } from './google-token.js';

export { verifyGoogleIdToken };

export type Identity =
  | { kind: 'google'; owner: string; name: string; email: string; picture: string }
  | { kind: 'password'; owner: string; name: string; email: string }
  | { kind: 'guest'; owner: string };

/** `uid` is the Google subject for a Google account and the normalized email for a password account. */
export type SessionRecord = {
  uid: string; name: string; email: string; picture: string; exp: number; provider?: 'google' | 'password';
};

const SESSION_PREFIX = '__sess__:';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

export const guestOwner = (token: string) => sha256(token);
export const googleOwner = (sub: string) => 'g:' + sha256(sub);
export const newToken = () => randomBytes(32).toString('hex');

/* ---------- Server-side sessions (stored in the existing preferences table) ---------- */

const SESSION_TOKEN = /^s[a-f0-9]{64}$/;

export async function createSession(record: SessionRecord): Promise<string> {
  const token = 's' + newToken();
  await db.insert(preferences).values({
    owner: SESSION_PREFIX + sha256(token.slice(1)),
    settings: record as unknown as typeof preferences.$inferInsert['settings'],
  });
  return token;
}

export async function readSession(token: unknown): Promise<SessionRecord | null> {
  if (typeof token !== 'string' || !SESSION_TOKEN.test(token)) return null;
  const owner = SESSION_PREFIX + sha256(token.slice(1));
  const [row] = await db.select().from(preferences).where(eq(preferences.owner, owner));
  if (!row) return null;
  const record = row.settings as unknown as SessionRecord;
  if (!record || typeof record !== 'object' || typeof record.exp !== 'number' || typeof record.uid !== 'string') {
    await db.delete(preferences).where(eq(preferences.owner, owner));
    return null;
  }
  if (record.exp * 1000 <= Date.now()) {
    await db.delete(preferences).where(eq(preferences.owner, owner));
    return null;
  }
  return record;
}

export async function destroySession(token: unknown): Promise<void> {
  if (typeof token !== 'string' || !SESSION_TOKEN.test(token)) return;
  await db.delete(preferences).where(eq(preferences.owner, SESSION_PREFIX + sha256(token.slice(1))));
}

export const sessionExpiry = () => Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
