import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';

import { hashPassword, verifyPassword, normalizeEmail, readPassword, displayNameFromEmail } from '../server/passwords.js';
import { readDashboard, readPage, type DashboardStore } from '../server/owner-dashboard.js';
import { readImagePrompt, isRefusal } from '../server/image-generation.js';
import { readImage } from '../server/images.js';
import { hit } from '../server/rate-limit.js';
import { verifyTokenWithKeys, type Jwk } from '../server/google-token.js';

/* ---------- passwords ---------- */

test('a password hashes and verifies, and a wrong one does not', async () => {
  const stored = await hashPassword('correct horse battery');
  assert.match(stored, /^scrypt\$/);
  assert.equal(await verifyPassword('correct horse battery', stored), true);
  assert.equal(await verifyPassword('correct horse batterY', stored), false);
  assert.equal(await verifyPassword('', stored), false);
  assert.equal(await verifyPassword('x', 'not-a-hash'), false);
});

test('a damaged record fails closed instead of throwing', async () => {
  assert.equal(await verifyPassword('whatever', 'scrypt$1$1$1$aaaa$bbbb'), false);
  assert.equal(await verifyPassword('whatever', null), false);
});

test('emails are normalized and shape-checked', () => {
  assert.equal(normalizeEmail('  Foo.Bar@Example.COM '), 'foo.bar@example.com');
  assert.equal(normalizeEmail('not-an-email'), '');
  assert.equal(normalizeEmail('a@b'), '');
  assert.equal(normalizeEmail(42), '');
});

test('passwords need the minimum length and something that is not whitespace', () => {
  assert.equal(readPassword('1234567'), '');
  assert.equal(readPassword('12345678'), '12345678');
  assert.equal(readPassword('        '), '');
});

test('a display name is built from the local part', () => {
  assert.equal(displayNameFromEmail('mohammed.ellithy@example.com'), 'mohammed ellithy');
});

/* ---------- owner dashboard ---------- */

const store = (owner: boolean): DashboardStore => ({
  isOwner: async () => owner,
  listAccounts: async () => ({
    rows: [{
      email: 'a@b.co', name: 'A', provider: 'password', createdAt: 1, lastSignInAt: 2,
      conversations: 3, isOwner: true, hash: 'scrypt$secret',
    } as never],
    total: 26,
    summary: { accounts: 26, newThisWeek: 1, activeThisWeek: 2, conversations: 3 },
  }),
});

test('the dashboard answers 401 to a guest, 403 to a stranger and a page to the owner', async () => {
  const guest = await readDashboard({ kind: 'guest', owner: 'x' }, 1, store(true));
  assert.equal(guest.status, 401);
  const stranger = await readDashboard({ kind: 'password', owner: 'x', email: 'a@b.co' }, 1, store(false));
  assert.equal(stranger.status, 403);
  const owner = await readDashboard({ kind: 'password', owner: 'x', email: 'a@b.co' }, 1, store(true));
  assert.equal(owner.status, 200);
  const body = owner.body as { total: number; pages: number; accounts: Record<string, unknown>[] };
  assert.equal(body.total, 26);
  assert.equal(body.pages, 2);
  assert.deepEqual(Object.keys(body.accounts[0]).sort(),
    ['conversations', 'createdAt', 'email', 'isOwner', 'lastSignInAt', 'name', 'provider']);
});

test('a page number is clamped and never throws', () => {
  assert.equal(readPage(undefined), 1);
  assert.equal(readPage('0'), 1);
  assert.equal(readPage('-4'), 1);
  assert.equal(readPage('3'), 3);
  assert.equal(readPage('999999'), 10_000);
  assert.equal(readPage(['2']), 2);
});

/* ---------- generated pictures ---------- */

test('an image prompt is capped and never empty', () => {
  assert.deepEqual(readImagePrompt('قطة على القمر'), { prompt: 'قطة على القمر' });
  assert.deepEqual(readImagePrompt('   '), { problem: 'empty' });
  assert.deepEqual(readImagePrompt(undefined), { problem: 'empty' });
  assert.deepEqual(readImagePrompt('x'.repeat(601)), { problem: 'long' });
});

test('a policy refusal is told apart from a transport failure', () => {
  assert.equal(isRefusal({ code: 'moderation_blocked' }), true);
  assert.equal(isRefusal({ status: 400, message: 'Your request was rejected by the safety system' }), true);
  assert.equal(isRefusal({ status: 500, message: 'upstream' }), false);
  assert.equal(isRefusal(null), false);
});

/* ---------- picture sniffing ---------- */

const png = (width: number, height: number): string => {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'ascii');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  bytes[24] = 8;
  bytes[25] = 6;
  return bytes.toString('base64');
};

test('a real picture is accepted, a lie about it is not', () => {
  const ok = readImage({ data: png(2, 2) });
  assert.ok('image' in ok);
  assert.equal(ok.image.mime, 'image/png');

  assert.deepEqual(readImage({ data: png(2, 2), mime: 'image/jpeg' }), { problem: 'type' });
  assert.deepEqual(readImage({ data: 'not base64 at all!!' }), { problem: 'type' });
  assert.deepEqual(readImage({ data: png(5000, 10) }), { problem: 'large' });
  assert.deepEqual(readImage({ data: png(0, 10) }), { problem: 'type' });
});

/* ---------- rate limit ---------- */

test('the sliding window stops the call after the limit', () => {
  const rule = { name: 'unit', limit: 2, windowMs: 60_000 };
  assert.equal(hit('unit-key', rule).ok, true);
  assert.equal(hit('unit-key', rule).ok, true);
  const third = hit('unit-key', rule);
  assert.equal(third.ok, false);
  assert.ok(third.retryAfter >= 1);
  assert.equal(hit('another-key', rule).ok, true);
});

/* ---------- google id tokens ---------- */

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

function token(overrides: Record<string, unknown> = {}, audience = 'client-id'): { token: string; jwk: Jwk } {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' }) as unknown as Jwk;
  jwk.kid = 'test-key';
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', kid: 'test-key' });
  const body = b64({
    iss: 'https://accounts.google.com', aud: audience, exp: now + 600, iat: now,
    sub: '109876543210', email: 'someone@example.com', email_verified: true,
    name: 'Someone', picture: 'https://lh3.googleusercontent.com/a/x', ...overrides,
  });
  const signature = createSign('RSA-SHA256').update(`${head}.${body}`).sign(privateKey).toString('base64url');
  return { token: `${head}.${body}.${signature}`, jwk };
}

test('a correctly signed google token verifies', () => {
  const { token: value, jwk } = token();
  const claims = verifyTokenWithKeys(value, [jwk], 'client-id');
  assert.equal(claims.sub, '109876543210');
  assert.equal(claims.email, 'someone@example.com');
});

test('a wrong audience, a tampered payload and an expired token are all refused', () => {
  const { token: value, jwk } = token();
  assert.throws(() => verifyTokenWithKeys(value, [jwk], 'other-client'));

  const [head, , signature] = value.split('.');
  const tampered = `${head}.${b64({ iss: 'https://accounts.google.com', aud: 'client-id', exp: Math.floor(Date.now() / 1000) + 600, sub: '999999' })}.${signature}`;
  assert.throws(() => verifyTokenWithKeys(tampered, [jwk], 'client-id'));

  const expired = token({ exp: Math.floor(Date.now() / 1000) - 600 });
  assert.throws(() => verifyTokenWithKeys(expired.token, [expired.jwk], 'client-id'));
});
