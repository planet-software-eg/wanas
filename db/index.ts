import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';

/**
 * The database is whatever `DATABASE_URL` points at: Supabase, Neon, Render Postgres, RDS or a
 * local server. Nothing in this file knows about a hosting platform, and no credential is read
 * from anywhere else.
 */
const connectionString = (process.env.DATABASE_URL ?? '').trim();
if (!connectionString) {
  throw new Error('DATABASE_URL is not set. Point it at a Postgres connection string (see .env.example).');
}

const hostOf = (value: string): string => {
  try { return new URL(value).hostname.replace(/^\[|\]$/g, '').toLowerCase(); } catch { return ''; }
};

const host = hostOf(connectionString);
/** A private or loopback address is a database on the same machine or network: no TLS by default. */
const local = host === '' || host === 'localhost' || host === '::1' || host === '0.0.0.0'
  || host.endsWith('.local') || host.endsWith('.internal')
  || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)
  || /^172\.(1[6-9]|2\d|3[01])\./.test(host);

/**
 * TLS. A hosted Postgres almost always terminates TLS, and several providers sign their
 * certificate themselves (Supabase's pooler is the common case), so anything that is not a
 * local address gets TLS with certificate verification off. `DATABASE_SSL=require` verifies the
 * chain for a provider with a real certificate, and `DATABASE_SSL=disable` turns TLS off.
 */
const sslMode = (process.env.DATABASE_SSL ?? '').trim().toLowerCase();
const ssl = sslMode === 'disable' ? false
  : sslMode === 'require' ? { rejectUnauthorized: true }
    : local ? false
      : { rejectUnauthorized: false };

export const pool = new pg.Pool({
  connectionString,
  ssl,
  max: Number(process.env.DATABASE_POOL_MAX ?? 10) || 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 15_000,
  application_name: 'wanas',
});

// A pooled client that dies while idle is normal on a hosted database; the pool replaces it.
// Without this listener the error surfaces as an unhandled event and takes the process down.
pool.on('error', (error) => console.error('[wanas] idle database client error:', error.message));

export const db = drizzle({ client: pool, schema });
export { schema };
