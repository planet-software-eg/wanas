import { OWNER_PAGE_SIZE } from './config.js';

/**
 * The owner's dashboard: who has an account on the site.
 *
 * This module holds the decision and the answer shape, and nothing that touches the database, so
 * the same rules can be exercised without the platform. `index.ts` hands it the real store
 * (`directory.ts`), and a test can hand it a fake one.
 */

/** One account as the owner sees it. Never a password hash, a session value or another account's content. */
export type DashboardAccount = {
  email: string;
  name: string;
  provider: 'google' | 'password';
  createdAt: number;
  lastSignInAt: number;
  conversations: number;
  isOwner: boolean;
};

export type DashboardSummary = {
  accounts: number;
  newThisWeek: number;
  activeThisWeek: number;
  conversations: number;
};

export type DashboardPage = {
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  summary: DashboardSummary;
  accounts: DashboardAccount[];
};

/** What the route needs from storage. The real one reads the directory rows; a test passes a fake. */
export type DashboardStore = {
  isOwner(identity: { owner: string; email: string }): Promise<boolean>;
  listAccounts(limit: number, offset: number): Promise<{
    rows: DashboardAccount[];
    total: number;
    summary: DashboardSummary;
  }>;
};

export const DASHBOARD_COPY = {
  signIn: 'سجّل الدخول الأول عشان تشوف الحسابات.',
  forbidden: 'الصفحة دي للمالك بس.',
};

/** A page number far past the end is a normal empty page; a huge one is clamped rather than trusted. */
const MAX_PAGE = 10_000;

export function readPage(value: unknown): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const parsed = typeof raw === 'string' || typeof raw === 'number' ? Number.parseInt(String(raw), 10) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return Math.min(Math.floor(parsed), MAX_PAGE);
}

/** 401 for a guest, 403 for a signed-in account that is not the owner, and the page for the owner. */
export async function readDashboard(
  identity: { kind: 'google' | 'password' | 'guest'; owner: string; email?: string },
  page: unknown,
  store: DashboardStore,
): Promise<{ status: number; body: unknown }> {
  if (identity.kind === 'guest') return { status: 401, body: { error: DASHBOARD_COPY.signIn } };
  if (!(await store.isOwner({ owner: identity.owner, email: identity.email ?? '' }))) {
    return { status: 403, body: { error: DASHBOARD_COPY.forbidden } };
  }

  const current = readPage(page);
  const { rows, total, summary } = await store.listAccounts(OWNER_PAGE_SIZE, (current - 1) * OWNER_PAGE_SIZE);
  // An explicit projection: whatever else a store row carries stays behind.
  const accounts: DashboardAccount[] = rows.map(row => ({
    email: row.email,
    name: row.name,
    provider: row.provider,
    createdAt: row.createdAt,
    lastSignInAt: row.lastSignInAt,
    conversations: row.conversations,
    isOwner: row.isOwner,
  }));

  const body: DashboardPage = {
    total,
    page: current,
    pageSize: OWNER_PAGE_SIZE,
    pages: Math.max(1, Math.ceil(total / OWNER_PAGE_SIZE)),
    summary,
    accounts,
  };
  return { status: 200, body };
}
