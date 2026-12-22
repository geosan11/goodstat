# goodstat

Offline-first stats for pickup basketball. Local stats only: no NBA scores or external feeds.

Phase 1 scaffold: PWA shell, auth screens, player profile setup, teams with owner-only
invites, local pickup games, Dexie offline storage, batched incremental sync, and the
Supabase schema with RLS.

## Stack
React 19 · TypeScript · Vite · Tailwind CSS 4 · vite-plugin-pwa · Dexie.js · Supabase
(Auth + Postgres + RLS) · Vercel · Paystack (planned, ₦2,000/month Pro)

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
npm run typecheck  # tsc -b
npm test           # vitest
npm run test:sql   # applies the migration to in-memory Postgres and checks RLS/invites
npm run build      # type-check + production build + service worker
```

## Product rules
- Only the team owner can add people to a team. No join codes. Owner invites by handle or
  email; the player accepts or declines (`team_invites`).
- Pickup games have `team_id = null`.
- Offline-first: local Dexie writes, queued batched sync, incremental pulls by `updated_at`,
  Realtime only while viewing a live game, stats aggregated on the client, no polling.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Supabase
The schema is in [supabase/migrations/0001_initial_schema.sql](supabase/migrations/0001_initial_schema.sql).
**A goodstat Supabase project has not been created yet**: the free plan's 2 active project
slots are taken. See [docs/SUPABASE_SETUP.md](docs/SUPABASE_SETUP.md) for the exact steps.

## Deploy to Vercel
1. Vercel → Add New → Project → import `geosan11/goodstat`. Framework preset: Vite
   (`vercel.json` sets build command, output, SPA rewrites and service-worker headers).
2. Add environment variables for Production and Preview:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
3. Deploy. Then add the deployment URL to Supabase Auth redirect URLs.
4. Vite bakes env vars in at build time, so redeploy after changing them.

Or with the CLI: `npx vercel` (preview) and `npx vercel --prod`.

## Layout
```
src/db/dexie.ts        Dexie schema + offline-first write helpers (queue to sync_queue)
src/lib/sync.ts        batched push + incremental pull, event-driven triggers (no polling)
src/lib/realtime.ts    active-game-only Realtime hook
src/lib/stats.ts       client-side box scores and averages
src/lib/invites.ts     owner-only invite validation
src/auth/              Supabase auth provider (email/password + magic link)
src/pages/             Games, Teams & invites, Profile, Auth
supabase/migrations/   schema + RLS
scripts/sql-test.mjs   migration/RLS checks on in-memory Postgres
```
