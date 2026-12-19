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
// caps so a crafted request cannot store or replay something far larger. 640KB decoded is a
// 2048px photo at quality 0.9: real detail for the model, still one phone-sized request.
export const MAX_IMAGE_BYTES = 640_000;
// A drawn picture is produced here, not uploaded, so it may be larger than an inbound one.
export const MAX_GENERATED_IMAGE_BYTES = 1_600_000;
export const MAX_IMAGE_BODY_BYTES = '1mb';
export const MAX_IMAGE_SIDE = 4096;
export const MAX_HISTORY_IMAGES = 2;
// How much picture data one conversation load may carry; older pictures come back typed but empty.
export const MAX_LOADED_PICTURES = 16;
export const MAX_LOADED_PICTURE_BYTES = 6_000_000;
export const MAX_SETTINGS_INSTRUCTIONS = 1500;
export const MAX_BODY_BYTES = '16kb';

export const model = 'gpt-4.1-mini';

// Generated pictures. The chat model above cannot draw, so one explicit composer mode sends the
// prompt to the AI Gateway's image endpoint instead. The settings are a ladder: the first rung
// that the provider accepts wins, and a refused rung bills nothing because no picture is drawn.
// 1536px at medium quality is sharper and larger than the old 1024/low; the 1024 rungs stay as
// the fallback for a provider or model that does not allow the bigger canvas.
export const imageModel = 'gpt-image-2';
export const IMAGE_GEN_STEPS = [
  { size: '1536x1536', quality: 'medium' as const, compression: 92, label: 'large' },
  { size: '1024x1024', quality: 'medium' as const, compression: 92, label: 'medium' },
  { size: '1024x1024', quality: 'low' as const, compression: 82, label: 'basic' },
];
export const IMAGE_GEN_SIZE = IMAGE_GEN_STEPS[0].size;
export const IMAGE_GEN_QUALITY = IMAGE_GEN_STEPS[0].quality;
export const IMAGE_GEN_COMPRESSION = IMAGE_GEN_STEPS[0].compression;
export const MAX_IMAGE_PROMPT_CHARS = 600;
// A picture takes far longer than a chat turn, so the request gets its own longer ceiling.
export const IMAGE_GEN_TIMEOUT_MS = 120_000;

// In-app web search. No paid key is required for the keyless sources, but only Brave (free
// plan) returns a real, scoped web index: see netlify/server/search.ts for what each source
// can and cannot do. Set BRAVE_SEARCH_API_KEY in the site environment to switch it on.
export const braveSearchKey = env('BRAVE_SEARCH_API_KEY');
export const MAX_SEARCH_QUERY_CHARS = 160;
export const SEARCH_RESULTS = 8;
export const SEARCH_TIMEOUT_MS = 7000;
// How many hits may be handed to the model as grounding for one answer.
export const MAX_SEARCH_CONTEXT = 6;
