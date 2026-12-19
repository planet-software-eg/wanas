# وَنس

Arabic, right-to-left AI chat on a dark teal surface with a bright green accent: streamed answers, saved conversations, picture attachments, in-app web search, picture generation, deletion, suggested prompts, a light variant, responsive mobile layout, and email or Google sign-in.

Built with React 19, TypeScript, Vite, Lucide icons, Express on Netlify Server, OpenAI through Netlify AI Gateway, and Netlify Database with Drizzle ORM.

## Accounts

Two ways in, both server-side.

**Email and password.** `POST /api/auth/register` creates the account and signs in; `POST /api/auth/signin` opens an existing one. Passwords are hashed with scrypt (N=32768, r=8, p=1) and a per-account random salt in `netlify/server/passwords.ts`; the plaintext is never stored, logged or echoed back, and comparison uses `timingSafeEqual`. Accounts live in the existing `preferences` table under the reserved `__acct__:` key, so this needed no migration. An unknown email spends the same scrypt work as a wrong password, so response timing does not reveal which emails have accounts, and every failure returns one generic Arabic message. Emails are shape-checked and lowercased, passwords need at least 8 characters, and registration and sign-in are rate limited per IP and per account.

**Google.** The browser receives a signed Google ID token and posts it to `POST /api/auth/google`, where the server verifies the RS256 signature against Google's published keys and checks issuer, audience, expiry and subject before creating a session. No client secret is involved and no Google token is trusted by the browser alone. The button only renders once a client ID is configured; the route itself stays in place.

Sessions are server-side rows (stored in the existing `preferences` table under a reserved `__sess__:` key prefix) referenced by a random 256-bit HttpOnly cookie. A session record names its provider, which decides the owner it resolves to: `g:<sha256(google sub)>` for Google, `a:<sha256(email)>` for a password account, `sha256(cookie token)` for a guest. Signing out deletes the row, so the old cookie stops working. Guests keep the anonymous browser identity, so the app still works before anyone signs in.

## Accounts dashboard

The owner can see who has signed up: `#owner` in the app, reachable from the account menu, which only appears for the owner. The page lists each account's email, when it joined, its last sign-in, how many conversations it has and whether it is the owner, with a summary line (accounts, new in the last 7 days, signed in during the last 7 days, conversations) and 25 accounts per page.

The owner is the first account the site ever registers. It claims a single reserved `__owner__` row in the `preferences` table, and the insert itself is the race, so two registrations at the same moment cannot both win; nothing in the API can move the marker afterwards. To name a different owner later, set `OWNER_EMAIL` to that address: it overrides the claim, and the first account to register with it is the owner.

`GET /api/owner/accounts` is guarded on the server, not just hidden in the UI: a guest gets 401, a signed-in account that is not the owner gets 403, and the answer never contains a password hash, a session value or another account's conversations. Each account keeps a `createdAt` and a `lastSignInAt`; a per-account row in the same `preferences` table (under a reserved `__user__:` key) is what makes one list cover both email and Google accounts, so this needed no migration.

## Look

One palette, from the reference he sent: a deep base `#182a2a`, slate-teal surfaces `#354948` and `#3e5251`, a lighter teal `#596d6e` for muted text and borders, and `#40c556` as the accent for the send button, active states and highlights. Every colour is a CSS token on `.app` in `src/style.css`, so the app is dark by default and the settings page's light variant is the same family inverted (light surfaces, `#16292a` text, a slightly deeper green so text on it still passes). The logo sits on a slate-teal tile with a green mark, which reads on both.

Contrast was measured rather than eyeballed: body text on both surfaces, muted text, and the button label on the accent all clear WCAG AA for their size, and the accent is used for fills and icons rather than for small body text on the dark base.

## Pictures

A message can carry one picture. The picker accepts any image file and the type is read from the file's leading bytes, never from the picker's report: a phone hands over `image/jpg`, an empty type or `application/octet-stream` for a perfectly good JPEG. The chosen file is downscaled in the browser (longest side 2048, WebP at quality 0.9 with a JPEG fallback, stepping down through 1600, 1280 and 1024 if the result would pass 860KB of base64), which also applies the EXIF rotation and drops the EXIF tags.

HEIC, the iPhone default, gets its own Arabic message: no browser can draw it on a canvas, so its bytes cannot be re-encoded here. Anything the browser can decode (JPEG, PNG, WebP, GIF, BMP) is accepted and converted.

The server re-checks everything: it sniffs the real type from the bytes rather than the declared one, accepts only PNG, JPEG or WebP, caps the decoded picture at 640KB and the canvas at 4096 pixels per side, and rate limits pictures per owner. The picture is stored on the message row (`messages.image_mime`, `messages.image_data`) so a conversation reloads with it, and it is sent to the model as an image part at `detail: high`, which is where the extra resolution actually buys detail. Only the two most recent pictures are replayed into the history, and one conversation load carries at most the newest 16 pictures and 6MB, so a long conversation with photos does not grow without limit. Older pictures keep their place in the conversation with a short "not loaded" note.

## In-app search

The globe button in the composer switches the next message into a search: `GET /api/search?q=` runs it on the server (never in the browser, so no key or third-party host has to be reachable from the page), and the hits appear as a tappable list above the composer with the host, title and snippet. Tapping one opens it in a new tab. "خلّي وَنس يلخص النتائج" then sends the message with the query attached: the server re-runs the search itself, hands the model the top hits as grounding, and the model answers from them, so the answer still comes from the model rather than from a scraped page.

What it can reach, honestly:

- **With `BRAVE_SEARCH_API_KEY` set**, the web results come from Brave's index. `site:` scoping works, so `site:instagram.com …`, `site:tiktok.com …`, `site:x.com …` and `site:youtube.com …` find pages on those networks. The free Brave plan is 2,000 queries a month.
- **With no key**, the keyless sources are YouTube's own public search page and the Arabic Wikipedia API: real results, no key, but a video index and an encyclopedia, not the web. The panel says so in Arabic instead of pretending otherwise.
- **Facebook, Instagram, X and TikTok have no unauthenticated search API.** Nothing here can read inside them; their pages are findable only through an index that crawled them, which is what Brave (or Google) is for. A `site:` query for one of them without a key returns no results and an Arabic explanation, never unrelated hits dressed up as matches.

Both paths are rate limited per account and per IP, and the query is capped at 160 characters. `netlify/server/search.ts` holds the providers, the pure parsers and the notices; a provider failure becomes a message, never a silent empty list.

## Generated pictures

The chat model cannot draw, so generating one is an explicit choice: the wand button in the composer switches the next message into a picture prompt, with an Arabic banner saying so and a busy state while it draws. The prompt goes to `POST /api/conversations/:id/images`, which calls `gpt-image-2` through the AI Gateway's image endpoint with the same injected OpenAI client chat already uses, so no new secret is needed.

Settings are a ladder, largest and sharpest first: 1536x1536 at `medium` quality and JPEG compression 92, then 1024x1024 at `medium`, then 1024x1024 at `low`. The first rung the provider accepts wins. A refused set of parameters costs nothing because nothing was drawn, so the fallback is free; a transport failure ends the attempt instead of walking the ladder, because a retried generation is billed twice. When the fallback was used, the assistant's Arabic caption says the picture came out at a lower setting, so a smaller picture is never passed off as the full one. The larger setting costs several times the old 1024/low picture: check the provider's published rate before opening the allowance.

Cost control is strict, because generating bills far more than chatting: 6 pictures per hour per account, 10 per hour per IP, one in flight at a time, and a 600-character prompt cap. Both limits are spent before the gateway is reached, so a caller whose requests all fail still runs out. A policy refusal or a gateway error becomes a short Arabic message and writes nothing, so a failed attempt leaves no half conversation. The returned bytes go through the same sniffer as an upload, with their own 1.6MB cap, so a provider that answers with a bigger or differently typed picture still lands in a correct row.

## Setup

Email and password accounts work with no setup at all. The steps below are only for Google sign-in.

1. Create an OAuth 2.0 "Web application" client in Google Cloud Console, with your Netlify URL added under **Authorized JavaScript origins**.
2. Set `GOOGLE_CLIENT_ID` (or `VITE_GOOGLE_CLIENT_ID`) to that client ID — Netlify UI: *Site configuration → Environment variables*. The `netlify.toml` line is a placeholder for the same value.

Without a client ID the app runs normally: email sign-in is unaffected and the Google button is simply not rendered.

## Local development

`npm install`, then `netlify dev --port 8889` with Node.js 24 or newer. The project must be linked to its Netlify site for platform services. Netlify provisions database access and AI Gateway credentials; never place credentials in frontend code. Database migrations in `netlify/database/migrations` are applied by the platform during deployment.

AI Gateway requires an initial production deployment before inference is available.

## Hosting

The app is served from **GitHub Pages** at https://planet-software-eg.github.io/wanas/ and the API
runs as one **Supabase Edge Function** named `api` in the project `wanas`
(`https://eblppqduhyotozadgewv.supabase.co/functions/v1/api`), so nothing depends on Netlify.

- `supabase/functions/api/index.ts` is the whole server: the same `/api/*` paths the client always
  used, the same Arabic copy, ported to Deno. Data is the project's own Postgres, reached through
  the `SUPABASE_DB_URL` the runtime provides; `supabase/schema.sql` creates the three tables.
- The model is any OpenAI-compatible provider, Groq by default: `GROQ_API_KEY` (a project secret),
  `AI_MODEL` for chat (`openai/gpt-oss-120b`) and `AI_VISION_MODEL` for a message with a picture
  (`qwen/qwen3.8-27b`, which can see it). `AI_IMAGE_MODEL` turns on drawn pictures; it is unset
  here, so that button answers its own "not set up" message.
- The session is a bearer token in `localStorage` (`src/api.ts`), not a cookie: the API is on
  another origin from the page, and browsers drop a third-party cookie.
- Publish with `npm run build` and push `dist/` to the `gh-pages` branch; the build is already
  configured for the `/wanas/` prefix (`vite.config.ts`).
- A free Supabase project pauses after a week without requests. Opening the app counts as a
  request; a scheduled job that calls `GET /api/auth/session` once a day keeps it awake without
  anyone visiting. Adding one needs a GitHub token with the `workflow` scope.

`netlify/` is kept as the previous deployment of the same app.
