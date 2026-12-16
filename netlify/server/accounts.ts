import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { preferences } from '../../db/schema.js';
import { displayNameFromEmail } from './passwords.js';

/**
 * Email-and-password accounts reuse the `preferences` table under the reserved `__acct__:` key,
 * the same trick the sessions already use, so adding accounts needs no migration.
 * The key is sha256(email): a validated address is the only thing that can reach it.
 */

export type AccountRecord = { email: string; name: string; hash: string; createdAt: number };

const ACCOUNT_PREFIX = '__acct__:';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

const accountKey = (email: string) => ACCOUNT_PREFIX + sha256(email);

/** Conversations and settings of a password account are scoped to this owner, never to the browser. */
export const accountOwner = (email: string) => 'a:' + sha256(email);

const isAccount = (value: unknown): value is AccountRecord => {
  const record = value as AccountRecord | null;
  return !!record && typeof record === 'object'
    && typeof record.email === 'string' && typeof record.name === 'string'
    && typeof record.hash === 'string' && typeof record.createdAt === 'number';
};

export async function readAccount(email: string): Promise<AccountRecord | null> {
  const [row] = await db.select().from(preferences).where(eq(preferences.owner, accountKey(email)));
  if (!row || !isAccount(row.settings)) return null;
  return row.settings as unknown as AccountRecord;
}

/** Returns the new record, or null when that email already has an account. */
export async function createAccount(email: string, hash: string): Promise<AccountRecord | null> {
  const record: AccountRecord = { email, name: displayNameFromEmail(email), hash, createdAt: Date.now() };
  const rows = await db.insert(preferences)
    .values({ owner: accountKey(email), settings: record as unknown as typeof preferences.$inferInsert['settings'] })
    .onConflictDoNothing()
    .returning();
  return rows.length ? record : null;
}
