const env = (key: string) => (process.env[key] || '').trim();

/* ---------- the process ---------- */

/** A plain long-lived Node server: the host gives it a port and it listens on it. */
export const port = Number(env('PORT')) > 0 ? Number(env('PORT')) : 3000;

/** Migrations run at boot unless a deploy pipeline applies them itself (`AUTO_MIGRATE=0`). */
export const autoMigrate = !/^(0|false|no|off)$/i.test(env('AUTO_MIGRATE'));

export const isProduction = process.env.NODE_ENV === 'production';

/* ---------- accounts ---------- */

// Google OAuth "Web application" client ID. Public value: safe to send to the browser.
export const googleClientId = env('GOOGLE_CLIENT_ID') || env('VITE_GOOGLE_CLIENT_ID');

// Optional operator secret (32+ chars). Reserved for signing cookies; sessions are opaque
// random tokens, so the app runs without it.
export const sessionSecret = env('SESSION_SECRET');

// Who owns the accounts dashboard. Left empty, the first account the site ever registers owns it;
// set to an address, that account owns it no matter who registered first.
export const ownerEmail = env('OWNER_EMAIL').toLowerCase();

// The dashboard lists this many accounts per page.
export const OWNER_PAGE_SIZE = 25;

export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
export const SESSION_COOKIE = 'wanas_session';
export const LEGACY_COOKIE = 'wanas_session';

/* ---------- limits ---------- */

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

/* ---------- AI ---------- */

/**
 * One OpenAI-compatible endpoint for chat and pictures.
 *
 * `AI_BASE_URL` defaults to Groq, and `AI_CHAT_MODEL` to Groq's current multimodal model, so a
 * Groq key alone is enough to chat, pictures included. Any other provider is a matter of
 * pointing the two variables somewhere else.
 */
export const aiBaseUrl = (env('AI_BASE_URL') || 'https://api.groq.com/openai/v1').replace(/\/+$/, '');
export const aiApiKey = env('AI_API_KEY');
export const model = env('AI_CHAT_MODEL') || 'qwen/qwen3.8-27b';

/**
 * The picture model. Empty by default, because most OpenAI-compatible providers cannot draw at
 * all: the generation route then answers with a clear Arabic message instead of failing at the
 * provider. Set `AI_IMAGE_MODEL=gpt-image-1` (OpenAI) to turn the wand button into a real feature.
 */
export const imageModel = env('AI_IMAGE_MODEL');

export const IMAGE_GEN_SIZE = '1024x1024';
export const IMAGE_GEN_QUALITY = 'low' as const;
export const IMAGE_GEN_COMPRESSION = 80;
export const MAX_IMAGE_PROMPT_CHARS = 600;
// A picture takes far longer than a chat turn, so the request gets its own longer ceiling.
export const IMAGE_GEN_TIMEOUT_MS = 120_000;
