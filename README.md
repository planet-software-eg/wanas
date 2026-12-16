# وَنس

Arabic, right-to-left AI chat: streamed answers, saved conversations, picture attachments, search, deletion, suggested prompts, dark mode, responsive mobile layout, and email or Google sign-in.

Built with React 19, TypeScript, Vite, Lucide icons, Express on Node, an OpenAI-compatible model provider, and Postgres with Drizzle ORM. It runs as one ordinary Node process on any host, with no platform-specific dependency.

## Accounts

Two ways in, both server-side.

**Email and password.** `POST /api/auth/register` creates the account and signs in; `POST /api/auth/signin` opens an existing one. Passwords are hashed with scrypt (N=32768, r=8, p=1) and a per-account random salt in `server/passwords.ts`; the plaintext is never stored, logged or echoed back, and comparison uses `timingSafeEqual`. Accounts live in the existing `preferences` table under the reserved `__acct__:` key, so this needed no migration. An unknown email spends the same scrypt work as a wrong password, so response timing does not reveal which emails have accounts, and every failure returns one generic Arabic message. Emails are shape-checked and lowercased, passwords need at least 8 characters, and registration and sign-in are rate limited per IP and per account.

**Google.** The browser receives a signed Google ID token and posts it to `POST /api/auth/google`, where the server verifies the RS256 signature against Google's published keys and checks issuer, audience, expiry and subject before creating a session. No client secret is involved and no Google token is trusted by the browser alone. The button only renders once a client ID is configured; the route itself stays in place.

Sessions are server-side rows (stored in the existing `preferences` table under a reserved `__sess__:` key prefix) referenced by a random 256-bit HttpOnly cookie. A session record names its provider, which decides the owner it resolves to: `g:<sha256(google sub)>` for Google, `a:<sha256(email)>` for a password account, `sha256(cookie token)` for a guest. Signing out deletes the row, so the old cookie stops working. Guests keep the anonymous browser identity, so the app still works before anyone signs in.

## Accounts dashboard

The owner can see who has signed up: `#owner` in the app, reachable from the account menu, which only appears for the owner. The page lists each account's email, when it joined, its last sign-in, how many conversations it has and whether it is the owner, with a summary line (accounts, new in the last 7 days, signed in during the last 7 days, conversations) and 25 accounts per page.

The owner is the first account the site ever registers. It claims a single reserved `__owner__` row in the `preferences` table, and the insert itself is the race, so two registrations at the same moment cannot both win; nothing in the API can move the marker afterwards. To name a different owner later, set `OWNER_EMAIL` to that address: it overrides the claim, and the first account to register with it is the owner.

`GET /api/owner/accounts` is guarded on the server, not just hidden in the UI: a guest gets 401, a signed-in account that is not the owner gets 403, and the answer never contains a password hash, a session value or another account's conversations. Each account keeps a `createdAt` and a `lastSignInAt`; a per-account row in the same `preferences` table (under a reserved `__user__:` key) is what makes one list cover both email and Google accounts, so this needed no migration.

## Pictures

A message can carry one picture. The composer's attach button opens a picker for PNG, JPEG or WebP; the chosen file is downscaled in the browser (longest side 1280, WebP with a JPEG fallback) and re-encoded, which also strips its EXIF tags. A thumbnail with a remove button shows what will be sent, and the picture appears in the bubble with its message.

The server re-checks everything: it sniffs the real type from the bytes rather than the declared one, accepts only PNG, JPEG or WebP, caps the decoded picture at 320KB and the canvas at 4096 pixels per side, and rate limits pictures per owner. The picture is stored on the message row (`messages.image_mime`, `messages.image_data`) so a conversation reloads with it, and it is sent to the model as an image part, which the configured chat model can read. Only the two most recent pictures are replayed into the history, and one conversation load carries at most the newest 24 pictures, so a long conversation with photos does not grow without limit. Older pictures keep their place in the conversation with a short "not loaded" note.

## Generated pictures

The chat model cannot draw, so generating one is an explicit choice: the wand button in the composer (next to the attach button) switches the next message into a picture prompt, with an Arabic banner saying so and a busy state while it draws. The prompt goes to `POST /api/conversations/:id/images`, which calls `AI_IMAGE_MODEL` on the same OpenAI-compatible endpoint chat uses. When the provider has no image model (Groq has none, so this is the default), the route answers 503 with an Arabic message and nothing is stored: no crash, no half conversation.

One picture is 1024x1024 at `low` quality, JPEG at compression 80, which is the cheap square setting on OpenAI's image models. The picture is stored on the assistant message row in the same `image_mime` / `image_data` columns a sent picture uses, so it reloads with the conversation. There are no retries on the call, because a retried image request is billed twice for one picture.

Cost control is strict, because generating bills far more than chatting: 6 pictures per hour per account, 10 per hour per IP, one in flight at a time, and a 600-character prompt cap. Both limits are spent before the gateway is reached, so a caller whose requests all fail still runs out. A policy refusal or a gateway error becomes a short Arabic message and writes nothing, so a failed attempt leaves no half conversation. The returned bytes go through the same sniffer and size caps as an uploaded picture.

## Setup

Email and password accounts work with no setup at all. Two variables turn on the optional parts:

1. **Google sign-in.** Create an OAuth 2.0 "Web application" client in Google Cloud Console, with your site's URL under **Authorized JavaScript origins**, and set `GOOGLE_CLIENT_ID` to that client ID. Without it the Google button is simply not rendered and email sign-in is unaffected.
2. **The model provider.** `AI_API_KEY` (a Groq key works out of the box), plus `AI_BASE_URL` and `AI_CHAT_MODEL` for any other OpenAI-compatible provider. `AI_IMAGE_MODEL` turns on picture generation.

`DATABASE_URL` points at any Postgres. Everything the app reads is listed in `.env.example`, and no secret lives in the repo.

## Deployment

`DEPLOY-AR.md` walks through Render plus a free Supabase database, variable by variable. In short: `render.yaml` deploys the repo as a free Node web service (`npm ci && npm run build`, `npm start`, health check on `/api/health`), and `Dockerfile` does the same on any container host.

The process serves the API and the built client from one origin, so the client's relative `/api` calls need no proxy and no CORS. Migrations run at boot (`AUTO_MIGRATE=0` to opt out), so a brand-new empty database is ready before the first request.

## Local development

```bash
npm install
cp .env.example .env      # then fill DATABASE_URL and AI_API_KEY
npm run build:server      # the API runs from the build, exactly as in production
npm start                 # http://localhost:3000
npm run dev               # Vite on :5173, forwarding /api to the server above
```

Node.js 24 or newer. `npm run typecheck` type-checks everything and `npm test` runs the unit and end-to-end suites; the end-to-end tests need `DATABASE_URL` (or `TEST_DATABASE_URL`) pointing at a database they may wipe.
