import { createPublicKey, verify as verifySignature, type JsonWebKey as NodeJsonWebKey } from 'node:crypto';

export type Jwk = { kid?: string; kty?: string; n?: string; e?: string };
export type GoogleClaims = { sub: string; email: string; name: string; picture: string };

const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const TOKEN_MAX_CHARS = 4096;

let cache: { keys: Jwk[]; fetchedAt: number } = { keys: [], fetchedAt: 0 };

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

export async function googleKeys(force = false): Promise<Jwk[]> {
  const fresh = Date.now() - cache.fetchedAt < 3_600_000;
  if (!force && fresh && cache.keys.length) return cache.keys;
  const response = await fetch(JWKS_URL, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('jwks');
  const body = (await response.json()) as { keys?: Jwk[] };
  const keys = Array.isArray(body.keys) ? body.keys.filter(k => k.kty === 'RSA' && k.n && k.e) : [];
  if (!keys.length) throw new Error('jwks');
  cache = { keys, fetchedAt: Date.now() };
  return keys;
}

/** Signature + claim checks against an explicit key set and audience. */
export function verifyTokenWithKeys(credential: unknown, keys: Jwk[], audience: string): GoogleClaims {
  if (!audience) throw new Error('unconfigured');
  if (typeof credential !== 'string' || credential.length < 40 || credential.length > TOKEN_MAX_CHARS) throw new Error('malformed');
  const parts = credential.split('.');
  if (parts.length !== 3) throw new Error('malformed');

  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = decode(parts[0]) as { alg?: string; kid?: string };
    payload = decode(parts[1]) as Record<string, unknown>;
  } catch {
    throw new Error('malformed');
  }
  if (header.alg !== 'RS256') throw new Error('algorithm');

  const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
  const signature = Buffer.from(parts[2], 'base64url');
  const candidates = keys.filter(k => (header.kid ? k.kid === header.kid : true));
  let signed = false;
  for (const jwk of candidates) {
    try {
      const key = createPublicKey({ key: jwk as unknown as NodeJsonWebKey, format: 'jwk' });
      if (verifySignature('RSA-SHA256', signingInput, key, signature)) { signed = true; break; }
    } catch { /* wrong key, try the next one */ }
  }
  if (!signed) throw new Error('signature');

  const now = Math.floor(Date.now() / 1000);
  const iss = typeof payload.iss === 'string' ? payload.iss : '';
  const exp = typeof payload.exp === 'number' ? payload.exp : 0;
  const iat = typeof payload.iat === 'number' ? payload.iat : 0;
  const sub = typeof payload.sub === 'string' ? payload.sub : '';
  if (!ISSUERS.has(iss)) throw new Error('issuer');
  if (payload.aud !== audience) throw new Error('audience');
  if (exp <= now - 30) throw new Error('expired');
  if (iat > now + 120) throw new Error('issued');
  if (!/^[A-Za-z0-9_-]{6,128}$/.test(sub)) throw new Error('subject');
  if (payload.email_verified === false) throw new Error('email');

  const name = typeof payload.name === 'string' ? payload.name.slice(0, 80) : '';
  const email = typeof payload.email === 'string' ? payload.email.slice(0, 160) : '';
  const picture = typeof payload.picture === 'string' && /^https:\/\//.test(payload.picture) ? payload.picture.slice(0, 400) : '';
  return { sub, email, name, picture };
}

/** Verifies a Google ID token against Google's published signing keys. */
export async function verifyGoogleIdToken(credential: unknown, audience: string): Promise<GoogleClaims> {
  if (!audience) throw new Error('unconfigured');
  if (typeof credential !== 'string') throw new Error('malformed');
  const parts = credential.split('.');
  if (parts.length !== 3) throw new Error('malformed');
  let header: { kid?: string };
  try { header = decode(parts[0]) as { kid?: string }; } catch { throw new Error('malformed'); }
  const keys = await googleKeys();
  const matching = keys.filter(k => (header.kid ? k.kid === header.kid : true));
  if (!matching.length) return verifyTokenWithKeys(credential, await googleKeys(true), audience);
  return verifyTokenWithKeys(credential, matching, audience);
}
