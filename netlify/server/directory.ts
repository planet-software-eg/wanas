import { desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../db/index.js';
import { conversations, preferences } from '../../db/schema.js';
import type { DashboardAccount, DashboardSummary } from './owner-dashboard.js';
import { marksOwner, readOwnerRecord } from './owner.js';

/**
 * The account directory: one row per account that has ever signed in, from either provider.
 *
 * It lives in the `preferences` table under the reserved `__user__:` key, the same trick sessions
 * and password accounts already use, so knowing who signed up needs no migration. A password
 * account also keeps its own `createdAt` and `lastSignInAt` in its `__acct__:` record; the
 * directory row is the one list that also covers Google accounts, which have no account record.
 *
 * A row carries no secret: an email, a display name, the provider, two timestamps. Sessions and
 * password hashes are never copied here.
 */

export type DirectoryEntry = {
  owner: string;
  provider: 'google' | 'password';
  email: string;
  name: string;
  createdAt: number;
  lastSignInAt: number;
};

const DIRECTORY_PREFIX = '__user__:';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_NAME_CHARS = 80;

/** `left(...)` instead of LIKE: the prefix holds underscores, which LIKE would read as wildcards. */
const inDirectory = sql`left(${preferences.owner}, ${DIRECTORY_PREFIX.length}) = ${DIRECTORY_PREFIX}`;
const createdAt = sql`(${preferences.settings}->>'createdAt')::bigint`;

export const directoryKey = (owner: string) => DIRECTORY_PREFIX + owner;

/** A stored value is only an account row when it looks like one; anything else is ignored. */
const readEntry = (value: unknown): DirectoryEntry | null => {
  const record = value as DirectoryEntry | null;
  const ok = !!record && typeof record === 'object'
    && typeof record.owner === 'string'
    && (record.provider === 'google' || record.provider === 'password')
    && typeof record.email === 'string' && typeof record.name === 'string'
    && typeof record.createdAt === 'number' && typeof record.lastSignInAt === 'number';
  return ok ? record : null;
};

/**
 * Records one sign-in. The first one fixes `createdAt` and every later one only moves
 * `lastSignInAt`, so signing in again never rewrites when the account joined.
 */
export async function recordAccount(
  account: { owner: string; provider: 'google' | 'password'; email: string; name: string },
  now = Date.now(),
): Promise<void> {
  const email = account.email.trim().toLowerCase();
  const entry: DirectoryEntry = {
    owner: account.owner,
    provider: account.provider,
    email,
    name: account.name.slice(0, MAX_NAME_CHARS),
    createdAt: now,
    lastSignInAt: now,
  };
  const inserted = await db.insert(preferences)
    .values({ owner: directoryKey(account.owner), settings: entry as unknown as typeof preferences.$inferInsert['settings'] })
    .onConflictDoNothing()
    .returning({ owner: preferences.owner });
  if (inserted.length) return;

  const [row] = await db.select({ settings: preferences.settings })
    .from(preferences).where(eq(preferences.owner, directoryKey(account.owner)));
  const current = readEntry(row?.settings) ?? entry;
  await db.update(preferences)
    .set({
      settings: { ...current, email, name: entry.name, provider: account.provider, lastSignInAt: now } as unknown as typeof preferences.$inferInsert['settings'],
    })
    .where(eq(preferences.owner, directoryKey(account.owner)));
}

/** One page of accounts, newest first, with the totals the summary line shows. */
export async function listAccounts(limit: number, offset: number): Promise<{
  rows: DashboardAccount[];
  total: number;
  summary: DashboardSummary;
}> {
  const since = Date.now() - WEEK_MS;

  const [counts] = await db.select({
    total: sql<number>`count(*)::int`,
    recent: sql<number>`(count(*) filter (where (${preferences.settings}->>'createdAt')::bigint >= ${since}))::int`,
    active: sql<number>`(count(*) filter (where (${preferences.settings}->>'lastSignInAt')::bigint >= ${since}))::int`,
  }).from(preferences).where(inDirectory);

  const page = await db.select({ settings: preferences.settings })
    .from(preferences)
    .where(inDirectory)
    .orderBy(desc(createdAt))
    .limit(limit)
    .offset(offset);

  const entries = page
    .map(row => readEntry(row.settings))
    .filter((entry): entry is DirectoryEntry => entry !== null);

  // One grouped query for the whole page: a per-account count would be one round trip per row.
  const owners = entries.map(entry => entry.owner);
  const counted = owners.length
    ? await db.select({ owner: conversations.owner, total: sql<number>`count(*)::int` })
      .from(conversations)
      .where(inArray(conversations.owner, owners))
      .groupBy(conversations.owner)
    : [];
  const chatsByOwner = new Map(counted.map(row => [row.owner, Number(row.total)]));

  const [chats] = await db.select({ total: sql<number>`count(*)::int` })
    .from(conversations)
    .innerJoin(preferences, sql`${preferences.owner} = ${DIRECTORY_PREFIX} || ${conversations.owner}`);

  const record = await readOwnerRecord();
  const rows: DashboardAccount[] = entries.map(entry => ({
    email: entry.email,
    name: entry.name,
    provider: entry.provider,
    createdAt: entry.createdAt,
    lastSignInAt: entry.lastSignInAt,
    conversations: chatsByOwner.get(entry.owner) ?? 0,
    isOwner: marksOwner(record, entry),
  }));

  return {
    rows,
    total: Number(counts?.total ?? 0),
    summary: {
      accounts: Number(counts?.total ?? 0),
      newThisWeek: Number(counts?.recent ?? 0),
      activeThisWeek: Number(counts?.active ?? 0),
      conversations: Number(chats?.total ?? 0),
    },
  };
}
