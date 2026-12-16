# وَنس

Arabic, right-to-left AI chat: streamed answers, saved conversations, search, deletion, suggested prompts, dark mode, responsive mobile layout, and email or Google sign-in.

Built with React 19, TypeScript, Vite, Lucide icons, Express on Netlify Server, OpenAI through Netlify AI Gateway, and Netlify Database with Drizzle ORM.

## Accounts

Two ways in, both server-side.

**Email and password.** `POST /api/auth/register` creates the account and signs in; `POST /api/auth/signin` opens an existing one. Passwords are hashed with scrypt (N=32768, r=8, p=1) and a per-account random salt in `netlify/server/passwords.ts`; the plaintext is never stored, logged or echoed back, and comparison uses `timingSafeEqual`. Accounts live in the existing `preferences` table under the reserved `__acct__:` key, so this needed no migration. An unknown email spends the same scrypt work as a wrong password, so response timing does not reveal which emails have accounts, and every failure returns one generic Arabic message. Emails are shape-checked and lowercased, passwords need at least 8 characters, and registration and sign-in are rate limited per IP and per account.

**Google.** The browser receives a signed Google ID token and posts it to `POST /api/auth/google`, where the server verifies the RS256 signature against Google's published keys and checks issuer, audience, expiry and subject before creating a session. No client secret is involved and no Google token is trusted by the browser alone. The button only renders once a client ID is configured; the route itself stays in place.

Sessions are server-side rows (stored in the existing `preferences` table under a reserved `__sess__:` key prefix) referenced by a random 256-bit HttpOnly cookie. A session record names its provider, which decides the owner it resolves to: `g:<sha256(google sub)>` for Google, `a:<sha256(email)>` for a password account, `sha256(cookie token)` for a guest. Signing out deletes the row, so the old cookie stops working. Guests keep the anonymous browser identity, so the app still works before anyone signs in.

## Setup

Email and password accounts work with no setup at all. The steps below are only for Google sign-in.

1. Create an OAuth 2.0 "Web application" client in Google Cloud Console, with your Netlify URL added under **Authorized JavaScript origins**.
2. Set `GOOGLE_CLIENT_ID` (or `VITE_GOOGLE_CLIENT_ID`) to that client ID — Netlify UI: *Site configuration → Environment variables*. The `netlify.toml` line is a placeholder for the same value.

Without a client ID the app runs normally: email sign-in is unaffected and the Google button is simply not rendered.

## Local development

`npm install`, then `netlify dev --port 8889` with Node.js 24 or newer. The project must be linked to its Netlify site for platform services. Netlify provisions database access and AI Gateway credentials; never place credentials in frontend code. Database migrations in `netlify/database/migrations` are applied by the platform during deployment.

AI Gateway requires an initial production deployment before inference is available.
