import { eq, or, sql } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { preferences } from '../../db/schema.js';
import { ownerEmail } from './config.js';
import { accountOwner } from './accounts.js';

/**
 * Who owns the site.
 *
 * The first account the site ever registers claims the owner marker: one reserved row, written
 * once, and the insert itself is the race, so two registrations at the same moment cannot both
 * win. Nothing in the API can hand the marker to another account, so no user can promote anyone,
 * including themselves.
 *
 * `OWNER_EMAIL` overrides all of it. Setting it names the owner outright, which is how the site
 * moves to a different address later without touching the database.
 */

export type OwnerRecord = { owner: string; email: string; at: number };

const OWNER_KEY = '__owner__';
const DIRECTORY_PREFIX = '__user__:';
const ACCOUNT_PREFIX = '__acct__:';

const isOwnerRecord = (value: unknown): value is OwnerRecord => {
  const record = value as OwnerRecord | null;
  return !!record && typeof record === 'object'
    && typeof record.owner === 'string' && typeof record.email === 'string';
};

export async function readOwnerRecord(): Promise<OwnerRecord | null> {
  const [row] = await db.select({ settings: preferences.settings })
    .from(preferences).where(eq(preferences.owner, OWNER_KEY));
  return row && isOwnerRecord(row.settings) ? row.settings : null;
}

/** Pure: a configured email wins when it is set, otherwise only the claimed record is the owner. */
export function marksOwner(record: OwnerRecord | null, identity: { owner: string; email: string }): boolean {
  if (ownerEmail) return identity.email.trim().toLowerCase() === ownerEmail;
  return !!record && record.owner === identity.owner;
}

export async function isOwner(identity: { owner: string; email: string }): Promise<boolean> {
  return marksOwner(await readOwnerRecord(), identity);
}

/**
 * The oldest account on the site, read from both stores, so an account that was created before the
 * marker existed still becomes the owner instead of losing to whoever registers next.
 */
async function earliestAccount(): Promise<{ owner: string; email: string } | null> {
  const [row] = await db.select({ owner: preferences.owner, settings: preferences.settings })
    .from(preferences)
    .where(or(
      sql`left(${preferences.owner}, ${DIRECTORY_PREFIX.length}) = ${DIRECTORY_PREFIX}`,
      sql`left(${preferences.owner}, ${ACCOUNT_PREFIX.length}) = ${ACCOUNT_PREFIX}`,
    ))
    .orderBy(sql`(${preferences.settings}->>'createdAt')::bigint asc`)
    .limit(1);
  if (!row) return null;
  const settings = row.settings as unknown as { email?: unknown; owner?: unknown } | null;
  if (!settings || typeof settings.email !== 'string') return null;
  const email = settings.email.trim().toLowerCase();
  if (row.owner.startsWith(DIRECTORY_PREFIX) && typeof settings.owner === 'string') return { owner: settings.owner, email };
  if (row.owner.startsWith(ACCOUNT_PREFIX)) return { owner: accountOwner(email), email };
  return null;
}

/** Pure: the oldest account wins, so a candidate only claims the marker when it is the oldest one. */
export function chooseClaimer(
  candidate: { owner: string; email: string },
  oldest: { owner: string; email: string } | null,
): { owner: string; email: string } {
  return oldest && oldest.owner !== candidate.owner ? oldest : candidate;
}

/**
 * Claims the marker for `candidate` when nobody holds it yet, and answers whether the candidate is
 * the owner. Safe to call on every registration and sign-in: once the marker exists it is only read.
 */
export async function claimOwner(candidate: { owner: string; email: string }): Promise<boolean> {
  const existing = await readOwnerRecord();
  if (existing) return marksOwner(existing, candidate);

  const chosen = chooseClaimer(candidate, await earliestAccount());
  const inserted = await db.insert(preferences)
    .values({
      owner: OWNER_KEY,
      settings: { owner: chosen.owner, email: chosen.email, at: Date.now() } as unknown as typeof preferences.$inferInsert['settings'],
    })
    .onConflictDoNothing()
    .returning({ owner: preferences.owner });

  const record = inserted.length ? { ...chosen, at: Date.now() } : await readOwnerRecord();
  return marksOwner(record, candidate);
}
