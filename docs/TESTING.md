# Testing Guide for goodstat

Goodstat uses a three-layer test suite covering client logic, database RLS/migrations, and real-browser E2E flows on both desktop and mid-range Android viewports.

## Quick start (run everything)
```bash
npm run check      # lint + typecheck + unit/integration tests + SQL/RLS tests + build
npm run test:e2e   # Playwright E2E tests (desktop + 360×800 Android viewport)
```

## 1. Unit & Integration Tests (Vitest)
Run with:
```bash
npm test
```

Files:
- `src/lib/stats.test.ts` — Client-side box scores, shooting percentages, game totals, voided event exclusion, season averages.
- `src/lib/invites.test.ts` — Owner-only invite validation, handle/email parsing, accept/decline/revoke rules, and owner-only member removal.
- `src/lib/plans.test.ts` — Freemium entitlement status and the 5-offer NGN Paystack catalog constants.
- `src/db/offline.test.ts` — Dexie offline-first writes, batched sync push, incremental cursor pulls, queue compaction, billing-field stripping, and zero-polling guarantee.
- `src/db/stress.test.ts` — Phase 3 stress suite: 60 rapid concurrent taps (unique UUIDs + monotonic order + exact score), Undo spam beyond empty (zero double-voids or negative scores), 65-event offline-to-online sync with partial failure recovery + exponential backoff, offline error/analytics batch flushing, and local cache clearing on sign-out.
- `src/pages/GameLogPage.test.tsx` — Quick-Log court UI (+1/+2/+3, REB, AST, STL, BLK, FOUL, TOV), live box score updates, and instant Undo.
- `src/App.test.tsx` — App shell, local preview banner, no demo bypass, player profile setup, optional team selector (`team_id = null` for pickup), and 2-game Free limit.
- `api/_lib/paystack.test.ts`, `paystack-events.test.ts`, `paystack-verify.test.ts`, `paystack-health.test.ts`, `paystack-settlement-hardening.test.ts`, `paystack-team-registration.test.ts`, `paystack-billing-settings.test.ts`, `paystack-timeout.test.ts`, `vercel-routing.test.ts`, `api/paystack/raw-body.test.ts` — Paystack HMAC-SHA512 raw-body verification, Vercel-only callback URL sanitization, subscription + event ticket/team registration initialize & webhook flows (NGN currency, minimum amount, idempotency, out-of-order guards), `billing_settings` plan codes, and Vercel SPA rewrite isolation for `/api/*`.

## 2. Database Schema & RLS Checks (PGlite)
Run with:
```bash
npm run test:sql
```

`scripts/sql-test.mjs` applies `0001_initial_schema.sql`, `0002_phase2_billing_and_team_remove.sql`, `0003_phase3_observability.sql`, `0004_phase4_beta_metrics.sql`, and `0005_phase5_game_structure_fouls_feedback.sql` twice each (verifying idempotency) against an in-memory Postgres (PGlite) instance with a stubbed Supabase `auth` schema. It verifies:
- Strict owner-only team invites and member removal (no join codes, no self-insert into `team_members`, no owner self-removal).
- Billing column self-escalation protection (authenticated users blocked; `service_role` allowed).
- `error_logs` and `analytics_events` insert-only own-row RLS policies.
- Zero anon table access, zero anon-callable `SECURITY DEFINER` functions, pinned `search_path` on all functions, and Realtime limited to `games` + `game_events`.

## 3. End-to-End Tests (Playwright)
Build once, then run:
```bash
npm run build
npm run test:e2e
```

`e2e/critical-paths.spec.ts` runs against the real production preview bundle (`vite preview`) across two projects in `playwright.config.ts`:
- `desktop` (1280×800)
- `android-midrange` (360×800, touch enabled)

Covered journeys:
1. First-run onboarding + player profile persistence.
2. Pickup game Quick-Log rapid tapping, Live Box Score totals, Undo spam, and game completion.
3. Offline logging (`context.setOffline(true)`), reload persistence via Dexie, and reconnect.
4. Owner-only team creation, handle invite, revoke, and optional team selector when starting a game.
5. Free-tier 2-game limit and Upgrade to Pro CTA visibility.
6. Mobile 360×800 layout verification (zero horizontal overflow, all Quick-Log tap targets ≥ 44px).

## Extending the suite
- Add unit tests beside the module as `*.test.ts` / `*.test.tsx` (Vitest picks up `src/**/*.test.{ts,tsx}` and `api/**/*.test.ts`).
- Add new SQL migrations to the `migrations` array in `scripts/sql-test.mjs` with RLS assertions for every new table/policy.
- Add new user flows in `e2e/*.spec.ts`.

## Phase 5 tests

- `src/lib/phase5.test.ts` (Vitest): target-score and period bands (100 quarters/halves, other targets), automatic period progression, team foul rollup by side and period, quarter reset with kept history, 5-foul bonus (and custom limit), Undo across a period boundary, Dexie `period_number` tagging, scheduled Start Game and early End Game, offline feedback queueing and batched push with the signed-in user id, cm <-> ft/in conversion, and avatar helpers.
- `e2e/critical-paths.spec.ts` tests 7–9 (Playwright, desktop + Android 360x800): game format picker and bands, period badge, foul rollup/bonus/history/Undo, early End Game, scheduled game with explicit Start Game, profile height two-way sync persisted across reload, and the feedback form.
- `scripts/sql-test.mjs`: migration 0005 columns/defaults/checks, `period_number` range, and `feedback` RLS (own-row insert, no spoofing, zero anon access, no client reads/updates/deletes), plus re-applying 0001–0005 on a populated database.

## Phase 5 demo additions tests

- `src/lib/demo-lineups.test.tsx` (Vitest): roster parsing, first-5 starters / bench split, roster saved to Dexie and queued, atomic `substitutePlayerLocal` with stats preserved, initials, and the progressive-disclosure substitution UI (hidden by default, opens on avatar tap, swaps and closes, Escape closes).
- `e2e/critical-paths.spec.ts` test 10: full no-signup demo flow on desktop and Android 360x800.
- `scripts/sql-test.mjs`: migration 0006 columns, defaults, substitution updates, and anon denial; 0001–0006 re-applied on populated data.
