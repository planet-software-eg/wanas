/**
 * The API lives on Supabase now, so the app talks to it by absolute URL and carries its own
 * session token in a header instead of a cookie (a cookie set by the API would be third-party
 * to planet-software-eg.github.io and browsers drop it).
 *
 * Paths are unchanged: the edge function named `api` answers the same `/api/*` surface the
 * Netlify build did, so only the base differs.
 */
const base = (import.meta.env.VITE_API_BASE || 'https://eblppqduhyotozadgewv.supabase.co/functions/v1').replace(/\/+$/, '');

const TOKEN_KEY = 'wanas_token';

export const apiUrl = (path: string) => `${base}/api${path}`;

export function getToken(): string {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

export function setToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* private mode: the session lasts this tab only */ }
}

/** Keeps the token the server mints for a guest or a sign-in, from the header or the body. */
export function remember(response: Response, body?: unknown): void {
  const header = response.headers.get('x-wanas-token');
  if (header) setToken(header);
  const token = (body as {token?: unknown} | null)?.token;
  if (typeof token === 'string' && token) setToken(token);
}

export function headers(extra?: Record<string, string>): Record<string, string> {
  const token = getToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? {'X-Wanas-Token': token} : {}),
    ...extra,
  };
}

export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const response = await fetch(apiUrl(path), {
    ...options,
    headers: headers(options.headers as Record<string, string> | undefined),
  });
  remember(response);
  return response;
}
