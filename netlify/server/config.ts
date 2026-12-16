const env = (key: string) => (process.env[key] || '').trim();

// Google OAuth "Web application" client ID. Public value: safe to send to the browser.
export const googleClientId = env('GOOGLE_CLIENT_ID') || env('VITE_GOOGLE_CLIENT_ID');

// Optional operator secret (32+ chars) used to sign session cookies.
export const sessionSecret = env('SESSION_SECRET');

// Who owns the accounts dashboard. Left empty, the first account the site ever registers owns it;
// set to an address, that account owns it no matter who registered first.
export const ownerEmail = env('OWNER_EMAIL').toLowerCase();

// The dashboard lists this many accounts per page.
export const OWNER_PAGE_SIZE = 25;

export const isProduction = process.env.NODE_ENV === 'production';

export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
export const SESSION_COOKIE = 'wanas_session';
export const LEGACY_COOKIE = 'wanas_session';

export const MAX_MESSAGE_CHARS = 4000;

// Attached pictures: the browser downscales before upload, and the server re-checks these
// caps so a crafted request cannot store or replay something far larger.
export const MAX_IMAGE_BYTES = 320_000;
export const MAX_IMAGE_BODY_BYTES = '1mb';
export const MAX_IMAGE_SIDE = 4096;
export const MAX_HISTORY_IMAGES = 2;
// How much picture data one conversation load may carry; older pictures come back typed but empty.
export const MAX_LOADED_PICTURES = 24;
export const MAX_LOADED_PICTURE_BYTES = 4_000_000;
export const MAX_SETTINGS_INSTRUCTIONS = 1500;
export const MAX_BODY_BYTES = '16kb';

export const model = 'gpt-4.1-mini';

// Generated pictures. The chat model above cannot draw, so one explicit composer mode sends the
// prompt to the AI Gateway's image endpoint instead. `gpt-image-2` at 1024x1024 / low quality /
// JPEG 80 is the cheapest square setting that is still worth showing: about $0.006 per picture
// at the provider's published rate, before the short prompt's few text input tokens.
export const imageModel = 'gpt-image-2';
export const IMAGE_GEN_SIZE = '1024x1024';
export const IMAGE_GEN_QUALITY = 'low' as const;
export const IMAGE_GEN_COMPRESSION = 80;
export const MAX_IMAGE_PROMPT_CHARS = 600;
// A picture takes far longer than a chat turn, so the request gets its own longer ceiling.
export const IMAGE_GEN_TIMEOUT_MS = 120_000;
