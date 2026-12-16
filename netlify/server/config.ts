const env = (key: string) => (process.env[key] || '').trim();

// Google OAuth "Web application" client ID. Public value: safe to send to the browser.
export const googleClientId = env('GOOGLE_CLIENT_ID') || env('VITE_GOOGLE_CLIENT_ID');

// Optional operator secret (32+ chars) used to sign session cookies.
export const sessionSecret = env('SESSION_SECRET');

export const isProduction = process.env.NODE_ENV === 'production';

export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
export const SESSION_COOKIE = 'wanas_session';
export const LEGACY_COOKIE = 'wanas_session';

export const MAX_MESSAGE_CHARS = 4000;
export const MAX_SETTINGS_INSTRUCTIONS = 1500;
export const MAX_BODY_BYTES = '16kb';

export const model = 'gpt-4.1-mini';
