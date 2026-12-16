# Architecture

Wanas is an Arabic RTL AI messenger. The React client lives in `src/main.tsx` (account UI in `src/Auth.tsx`), with the responsive visual system in `src/style.css`. The static entry and share metadata live in `index.html`; `public` contains static assets. Vite publishes to `dist`.

`netlify/server/index.ts` exports one Express app serving `/api/*`. `netlify/server/auth.ts` verifies Google ID tokens (RS256 against Google's JWKS, with issuer, audience, expiry and subject checks) and manages server-side sessions; `netlify/server/rate-limit.ts` holds the per-instance sliding-window limits; `netlify/server/config.ts` reads the environment. Every conversation query is scoped to the resolved owner: `g:<sha256(google sub)>` for signed-in people, `sha256(cookie token)` for guests. Never expose session values, session rows or provider credentials.

Sessions live in the `preferences` table under the reserved owner prefix `__sess__:`, so no migration is needed for them. Do not let user-controlled data reach that prefix.

AI responses use newline-delimited JSON streaming with user, delta, done, and error events. The client preserves the prompt for retry on error. Chat input is capped at 4000 characters and the replayed history at a 24k-character budget.

Security posture: `x-powered-by` disabled, JSON-only mutating requests, strict same-origin check, security headers both in `netlify.toml` (static) and in Express (API), generic error bodies with server-side-only detail, per-owner and per-IP rate limits, and no secrets or provider keys in the client bundle. Rate limits are per instance and reset on a cold start.

Structured data uses Netlify Database through `drizzle-orm/netlify-db`. `db/schema.ts` is the source of truth. Generate migrations with `npx drizzle-kit generate --name descriptive_snake_case` and never apply them manually. Both Drizzle packages must stay on the beta release line.

Keep user-facing copy in natural Arabic and preserve RTL reading order. All icon buttons need accessible labels. Do not add mock conversation history. Avoid catch-all rewrites: the API must reach Netlify Server. Node.js 24 is required. The platform validates builds; do not run builds or development servers as validation during agent sessions.
