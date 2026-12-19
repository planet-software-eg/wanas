type Bucket = { hits: number[]; };

const buckets = new Map<string, Bucket>();
const MAX_KEYS = 5000;

export type Rule = { name: string; limit: number; windowMs: number };

/** Sliding-window counter. Per-instance only: a cold start resets it. */
export function hit(key: string, rule: Rule): { ok: boolean; retryAfter: number } {
  const now = Date.now();
  if (buckets.size > MAX_KEYS) buckets.clear();
  const bucket = buckets.get(key) ?? { hits: [] };
  bucket.hits = bucket.hits.filter(t => now - t < rule.windowMs);
  if (bucket.hits.length >= rule.limit) {
    buckets.set(key, bucket);
    const oldest = bucket.hits[0] ?? now;
    return { ok: false, retryAfter: Math.max(1, Math.ceil((rule.windowMs - (now - oldest)) / 1000)) };
  }
  bucket.hits.push(now);
  buckets.set(key, bucket);
  return { ok: true, retryAfter: 0 };
}

export const rules = {
  api: { name: 'api', limit: 240, windowMs: 60_000 },
  chat: { name: 'chat', limit: 24, windowMs: 5 * 60_000 },
  chatIp: { name: 'chatIp', limit: 48, windowMs: 5 * 60_000 },
  image: { name: 'image', limit: 20, windowMs: 15 * 60_000 },
  // A generated picture costs money on every call, so its allowance is small and is spent before
  // the gateway is reached: a caller that only ever gets errors still runs out.
  imageGen: { name: 'imageGen', limit: 6, windowMs: 60 * 60_000 },
  imageGenIp: { name: 'imageGenIp', limit: 10, windowMs: 60 * 60_000 },
  // A search costs one upstream call, so it is cheap but not free.
  search: { name: 'search', limit: 40, windowMs: 5 * 60_000 },
  searchIp: { name: 'searchIp', limit: 60, windowMs: 5 * 60_000 },
  create: { name: 'create', limit: 20, windowMs: 60 * 60_000 },
  settings: { name: 'settings', limit: 40, windowMs: 60 * 60_000 },
  // The owner dashboard reads a few aggregate queries per page, so it is cheap but not free.
  dashboard: { name: 'dashboard', limit: 60, windowMs: 10 * 60_000 },
  auth: { name: 'auth', limit: 12, windowMs: 10 * 60_000 },
  register: { name: 'register', limit: 10, windowMs: 60 * 60_000 },
  registerAccount: { name: 'registerAccount', limit: 3, windowMs: 60 * 60_000 },
  signin: { name: 'signin', limit: 10, windowMs: 10 * 60_000 },
  signinAccount: { name: 'signinAccount', limit: 10, windowMs: 15 * 60_000 },
} satisfies Record<string, Rule>;
