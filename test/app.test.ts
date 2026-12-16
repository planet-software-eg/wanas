import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * End-to-end over the real stack: a real Postgres, the real Express app, the real session
 * cookies and the real migrations. `DATABASE_URL` (or `TEST_DATABASE_URL`) must point at a
 * database this test may wipe.
 */
const databaseUrl = (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || '').trim();
const skip = databaseUrl ? false : 'set DATABASE_URL or TEST_DATABASE_URL to run the app tests';

const clientDir = mkdtempSync(join(tmpdir(), 'wanas-client-'));
mkdirSync(join(clientDir, 'assets'), { recursive: true });
writeFileSync(join(clientDir, 'index.html'), '<!doctype html><title>WANAS_CLIENT</title><div id="root"></div>');
writeFileSync(join(clientDir, 'assets', 'app-abc123.js'), 'console.log("wanas")');
process.env.CLIENT_DIR = clientDir;
process.env.DATABASE_URL = databaseUrl;
process.env.NODE_ENV = 'test';
delete process.env.AI_API_KEY;
delete process.env.AI_IMAGE_MODEL;

let server: Server;
let base = '';
let pool: import('pg').Pool;
let runMigrations: (folder?: string) => Promise<void>;
const jars: Record<string, string> = {};

type Answer = { status: number; json: any; text: string; headers: Headers };

async function call(jar: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  const response = await fetch(base + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(jars[jar] ? { cookie: jars[jar] } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const raw of response.headers.getSetCookie()) {
    const pair = raw.split(';')[0];
    if (pair.startsWith('wanas_session=')) jars[jar] = pair;
  }
  const text = await response.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: response.status, json, text, headers: response.headers };
}

before(async () => {
  if (skip) return;
  const db = await import('../db/index.js');
  pool = db.pool;
  ({ runMigrations } = await import('../db/migrate.js'));

  // An empty database, twice over: no tables at all, then the migrations must build everything.
  await pool.query('drop schema if exists public cascade');
  await pool.query('create schema public');
  await pool.query('drop schema if exists drizzle cascade');
  await runMigrations();
  await runMigrations();

  const { default: app } = await import('../server/index.js');
  server = createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

after(async () => {
  if (skip) return;
  await new Promise<void>(resolve => server.close(() => resolve()));
  await pool.end();
});

test('migrations build the schema on an empty database', { skip }, async () => {
  const tables = await pool.query<{ table_name: string }>(
    "select table_name from information_schema.tables where table_schema = 'public' order by table_name",
  );
  assert.deepEqual(tables.rows.map(row => row.table_name), ['conversations', 'messages', 'preferences']);
});

test('the health endpoint answers from the database', { skip }, async () => {
  const answer = await call('guest', 'GET', '/api/health');
  assert.equal(answer.status, 200);
  assert.equal(answer.json.ok, true);
});

test('a first visit is a guest with a session cookie and no owner', { skip }, async () => {
  const answer = await call('guest', 'GET', '/api/auth/session');
  assert.equal(answer.status, 200);
  assert.equal(answer.json.signedIn, false);
  assert.equal(answer.json.owner, false);
  assert.match(jars.guest, /^wanas_session=[a-f0-9]{64}$/);
});

test('registering makes the first account the owner', { skip }, async () => {
  const created = await call('owner', 'POST', '/api/auth/register', { email: 'owner@example.com', password: 'a-good-password' });
  assert.equal(created.status, 201);
  assert.equal(created.json.provider, 'password');
  const session = await call('owner', 'GET', '/api/auth/session');
  assert.equal(session.json.signedIn, true);
  assert.equal(session.json.owner, true);
});

test('a second account is not the owner, and the dashboard is guarded on the server', { skip }, async () => {
  const created = await call('member', 'POST', '/api/auth/register', { email: 'member@example.com', password: 'another-good-one' });
  assert.equal(created.status, 201);

  assert.equal((await call('guest', 'GET', '/api/owner/accounts')).status, 401);
  assert.equal((await call('member', 'GET', '/api/owner/accounts')).status, 403);
  const owner = await call('owner', 'GET', '/api/owner/accounts');
  assert.equal(owner.status, 200);
  assert.equal(owner.json.total, 2);
  assert.equal(owner.json.accounts.length, 2);
  assert.equal(owner.json.accounts.filter((row: { isOwner: boolean }) => row.isOwner).length, 1);
  // The answer never carries a hash or a session value.
  assert.equal(/scrypt\$|__sess__|__acct__/.test(owner.text), false);
});

test('the same email cannot register twice, and a wrong password is refused', { skip }, async () => {
  assert.equal((await call('member', 'POST', '/api/auth/register', { email: 'member@example.com', password: 'another-good-one' })).status, 409);
  assert.equal((await call('other', 'POST', '/api/auth/signin', { email: 'member@example.com', password: 'wrong-password' })).status, 401);
  assert.equal((await call('other', 'POST', '/api/auth/signin', { email: 'nobody@example.com', password: 'wrong-password' })).status, 401);
  assert.equal((await call('other', 'POST', '/api/auth/signin', { email: 'member@example.com', password: 'another-good-one' })).status, 200);
});

test('mutations need a JSON body and the same origin', { skip }, async () => {
  const plain = await call('owner', 'POST', '/api/conversations', undefined, { 'content-type': 'text/plain' });
  assert.equal(plain.status, 415);
  const crossSite = await call('owner', 'POST', '/api/conversations', {}, { origin: 'https://evil.example' });
  assert.equal(crossSite.status, 403);
  const sameSite = await call('owner', 'POST', '/api/conversations', {}, { origin: base });
  assert.equal(sameSite.status, 201);
});

test('settings start at the defaults and a valid change sticks', { skip }, async () => {
  const defaults = await call('owner', 'GET', '/api/settings');
  assert.equal(defaults.json.theme, 'light');
  const changed = await call('owner', 'PUT', '/api/settings', { ...defaults.json, theme: 'dark' });
  assert.equal(changed.status, 200);
  assert.equal(changed.json.theme, 'dark');
  assert.equal((await call('owner', 'GET', '/api/settings')).json.theme, 'dark');
  assert.equal((await call('owner', 'PUT', '/api/settings', { theme: 'neon' })).status, 400);
});

test('a conversation belongs to one account only', { skip }, async () => {
  const created = await call('owner', 'POST', '/api/conversations', {});
  assert.equal(created.status, 201);
  const id = created.json.id;

  const list = await call('owner', 'GET', '/api/conversations');
  assert.equal(list.json.some((row: { id: string }) => row.id === id), true);

  const opened = await call('owner', 'GET', `/api/conversations/${id}`);
  assert.equal(opened.status, 200);
  assert.deepEqual(opened.json, []);

  assert.equal((await call('member', 'GET', `/api/conversations/${id}`)).status, 404);
  assert.equal((await call('member', 'DELETE', `/api/conversations/${id}`)).status, 404);
  assert.equal((await call('owner', 'GET', '/api/conversations/not-a-uuid')).status, 404);
});

test('chat and pictures say so in Arabic when the provider is not configured', { skip }, async () => {
  const chat = await call('owner', 'POST', '/api/conversations', {});
  const id = chat.json.id;
  const message = await call('owner', 'POST', `/api/conversations/${id}/messages`, { content: 'إزيك' });
  assert.equal(message.status, 503);
  assert.equal(message.json.error, 'المساعد الذكي مش متظبط على السيرفر لسه. جرّب تاني بعد شوية.');
  const picture = await call('owner', 'POST', `/api/conversations/${id}/images`, { prompt: 'قطة' });
  assert.equal(picture.status, 503);
  assert.equal(picture.json.error, 'توليد الصور مش متظبط على السيرفر لسه.');
  // Nothing was written by either refusal.
  assert.deepEqual((await call('owner', 'GET', `/api/conversations/${id}`)).json, []);
});

test('unknown API paths stay JSON, and the client is served from the same origin', { skip }, async () => {
  const api = await call('owner', 'GET', '/api/does-not-exist');
  assert.equal(api.status, 404);
  assert.equal(typeof api.json.error, 'string');

  const page = await call('owner', 'GET', '/', undefined, { accept: 'text/html' });
  assert.equal(page.status, 200);
  assert.match(page.text, /WANAS_CLIENT/);
  assert.match(page.headers.get('content-security-policy') || '', /accounts\.google\.com/);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');

  const asset = await call('owner', 'GET', '/assets/app-abc123.js');
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('cache-control') || '', /immutable/);

  const deep = await call('owner', 'GET', '/any/client/route', undefined, { accept: 'text/html' });
  assert.equal(deep.status, 200);
  assert.match(deep.text, /WANAS_CLIENT/);
});
