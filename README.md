# goodstat

Offline-first stats for pickup basketball. Local stats only: no NBA scores or external feeds.

Phase 3 ready: PWA shell with install prompts & first-run onboarding, hardened Quick-Log court interface (+1/+2/+3, REB, AST, STL, BLK, FOUL, TOV, atomic Undo), live client-side box score, owner-only team invites & member removal, NGN Freemium tiers (Free forever core tracking + Hooper Pro & Organizer Pass) + hardened Paystack Vercel Functions, lightweight error & analytics tracking, and full unit + PGlite RLS + Playwright E2E test coverage.

## Stack
React 19 · TypeScript · Vite · Tailwind CSS 4 · vite-plugin-pwa · Dexie.js · Supabase
(Auth + Postgres + RLS + Active-game Realtime) · Vercel (SPA + Serverless Functions) · Paystack (NGN Freemium)

## Run locally
```bash
npm install
cp .env.example .env.local   # optional: fill in Supabase URL + anon key
npm run dev
```

Without Supabase env vars the app runs as a **local preview**: a banner says so, sign-in and
sync are off, and data stays in the browser's IndexedDB. There is no demo login or auth bypass.

## Checks & Testing
See [docs/TESTING.md](docs/TESTING.md) for the full test suite guide.
```bash
npm run lint       # oxlint
npm run typecheck  # tsc -b (app + api)
npm test           # vitest unit & integration tests (incl. rapid-tap & 65-event sync stress tests)
npm run test:sql   # applies migrations 0001 + 0002 + 0003 + 0004 + 0005 + 0006 to in-memory Postgres (PGlite) and checks RLS
npm run build      # type-check + production build + service worker
npm run test:e2e   # Playwright E2E suite (desktop + 360x800 Android viewport)
```

## Install on Phone (WhatsApp-Friendly Guide for Lagos Pickup Groups)
Copy and share this message in your court WhatsApp group:

> 🏀 **Goodstat — Track our pickup stats right on court (works offline!)**
>
> **Android (Chrome):**
> 1. Open our Goodstat link in Chrome.
> 2. Tap **Install** on the banner at the top (or tap ⋮ menu → **Add to Home screen** / **Install app**).
> 3. Open **goodstat** from your home screen — you can log +1/+2/+3, REB, AST, STL, BLK, FOUL, TOV even with zero mobile data on court. Stats sync automatically when you're back online.
>
> **iPhone (Safari):**
> 1. Open our Goodstat link in **Safari** (not the WhatsApp in-app browser).
> 2. Tap the **Share** button (square with arrow up) at the bottom.
> 3. Scroll down and tap **Add to Home Screen** → **Add**.
> 4. Launch **goodstat** from your home screen before tip-off!

## Product rules
- Only the team owner can add or remove members. No open join codes. Owner invites by handle or
  email; the player accepts or declines (`team_invites`).
- Pickup games have `team_id = null`; team games attach `team_id` via the optional selector.
- Offline-first: atomic local Dexie writes with client UUIDs, queued batched sync with exponential backoff, incremental pulls by `updated_at`, Realtime subscribed only while viewing a live game, stats aggregated on the client, zero global polling.
- Core pickup Quick-Log, unlimited game history, 2-screen Player Card & 9:16 Share Cards are Free forever; Hooper Pro (from ₦1,500/mo) and Organizer Pass (₦10,000/event or ₦15,000/mo) unlock pro analytics & paid tournament tools via Paystack.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md), [docs/PAYSTACK_SETUP.md](docs/PAYSTACK_SETUP.md), [docs/TESTING.md](docs/TESTING.md), the beta playbook [docs/BETA.md](docs/BETA.md), and the [roadmap](docs/ROADMAP.md) (Phase 5 shipped, Phases 6–8 deferred).

## CI/CD (GitHub Actions)
- `.github/workflows/ci.yml`: runs `npm ci`, lint, typecheck, unit tests, PGlite migration/RLS checks, production build, and Playwright E2E tests on every PR and push to `main`.
- `.github/workflows/preview.yml`: auto-deploys Vercel previews on PRs when `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID` repo secrets are configured (gracefully skips otherwise).
