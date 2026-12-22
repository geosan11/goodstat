# goodstat

Offline-first stats for pickup basketball. Local stats only: no NBA scores or external feeds.

Phase 2 ready: PWA shell, Quick-Log court interface (+1/+2/+3, REB, AST, STL, BLK, FOUL, TOV, instant Undo), live client-side box score, owner-only team invites & member removal, optional team selector when starting games, Paystack ₦2,000/month recurring checkout + webhook, and GitHub Actions CI/CD.

## Stack
React 19 · TypeScript · Vite · Tailwind CSS 4 · vite-plugin-pwa · Dexie.js · Supabase
(Auth + Postgres + RLS + Active-game Realtime) · Vercel (SPA + Serverless Functions) · Paystack (₦2,000/mo)

## Run locally
```bash
npm install
cp .env.example .env.local   # optional: fill in Supabase URL + anon key
npm run dev
```

Without Supabase env vars the app runs as a **local preview**: a banner says so, sign-in and
sync are off, and data stays in the browser's IndexedDB. There is no demo login or auth bypass.

## Checks
```bash
npm run lint       # oxlint
npm run typecheck  # tsc -b (app + api)
npm test           # vitest unit & component tests
npm run test:sql   # applies migrations 0001 + 0002 to in-memory Postgres (PGlite) and checks RLS
npm run build      # type-check + production build + service worker
npm run check      # runs all of the above
```

## Product rules
- Only the team owner can add or remove members. No open join codes. Owner invites by handle or
  email; the player accepts or declines (`team_invites`).
- Pickup games have `team_id = null`; team games attach `team_id` via the optional selector.
- Offline-first: local Dexie writes with client UUIDs, queued batched sync, incremental pulls by
  `updated_at`, Realtime subscribed only while viewing a live game, stats aggregated on the client, zero global polling.
- Free tier can log up to 2 test games; unlimited games and full history require Pro (₦2,000/month via Paystack).

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md), and [docs/PAYSTACK_SETUP.md](docs/PAYSTACK_SETUP.md).

## CI/CD (GitHub Actions)
- `.github/workflows/ci.yml`: runs `npm ci`, lint, typecheck, unit tests, PGlite migration/RLS checks, and build on every PR and push to `main`.
- `.github/workflows/preview.yml`: auto-deploys Vercel previews on PRs when `VERCEL_TOKEN`, `VERCEL_ORG_ID`, and `VERCEL_PROJECT_ID` repo secrets are configured (gracefully skips otherwise).

## Layout
```
api/paystack/          Vercel serverless functions (initialize checkout + HMAC-verified webhook)
api/_lib/paystack.ts   Shared Paystack signature verification & event mapping
src/db/dexie.ts        Dexie schema + offline-first write/void/remove helpers
src/lib/sync.ts        Batched push + incremental pull, event-driven triggers (no polling)
src/lib/realtime.ts    Active-game-only Realtime hook
src/lib/stats.ts       Client-side box scores, game totals, and season averages
src/lib/invites.ts     Owner-only invite & member-removal validation
src/lib/plans.ts       Free-tier 2-game limit, history gating, and Paystack checkout trigger
src/pages/GameLogPage  Quick-Log court interface + Live Box Score + instant Undo
src/pages/HomePage     Games list, optional team selector, and Free/Pro gating
src/pages/TeamsPage    Owner-only invite/accept/decline/revoke and member removal
supabase/migrations/   0001 initial schema + 0002 billing columns & owner-only member removal
```
