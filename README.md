# وَنس

Arabic, right-to-left AI chat: streamed answers, saved conversations, search, deletion, suggested prompts, dark mode, responsive mobile layout, and Google sign-in.

Built with React 19, TypeScript, Vite, Lucide icons, Express on Netlify Server, OpenAI through Netlify AI Gateway, and Netlify Database with Drizzle ORM.

## Accounts

Sign-in uses Google Identity Services: the browser receives a signed Google ID token and posts it to `POST /api/auth/google`, where the server verifies the RS256 signature against Google's published keys and checks issuer, audience, expiry and subject before creating a session. No client secret is involved and no Google token is trusted by the browser alone.

Sessions are server-side rows (stored in the existing `preferences` table under a reserved `__sess__:` key prefix) referenced by a random 256-bit HttpOnly cookie. Clearing cookies signs the browser out; it cannot be used to reach another person's conversations. Guests keep the anonymous browser identity, so the app still works before Google is configured.

## Setup

1. Create an OAuth 2.0 "Web application" client in Google Cloud Console, with your Netlify URL added under **Authorized JavaScript origins**.
2. Set `GOOGLE_CLIENT_ID` (or `VITE_GOOGLE_CLIENT_ID`) to that client ID — Netlify UI: *Site configuration → Environment variables*. The `netlify.toml` line is a placeholder for the same value.

Without a client ID the app runs normally in guest mode and the sign-in panel explains why.

## Local development

`npm install`, then `netlify dev --port 8889` with Node.js 24 or newer. The project must be linked to its Netlify site for platform services. Netlify provisions database access and AI Gateway credentials; never place credentials in frontend code. Database migrations in `netlify/database/migrations` are applied by the platform during deployment.

AI Gateway requires an initial production deployment before inference is available.
