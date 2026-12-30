# goodstat architecture (Phase 1)

## Product rules
- Local stats only. No NBA scores or external data feeds.
- Only the team owner can add people to a team. No join codes. The owner invites by handle
  or email; the invited player accepts or declines.
- Pickup games have `team_id = null`.
- Offline-first, with minimal data egress.

## Stack
React 19, TypeScript, Vite, Tailwind CSS 4, vite-plugin-pwa, Dexie.js (IndexedDB),
Supabase (Auth, Postgres, RLS, Realtime), Vercel (SPA + `api/` serverless functions — the only
hosting target; Netlify is not supported). Paystack (NGN Freemium + events + team entry +
multi-ticket + marketplace orders) runs through `api/_lib/paystack.ts` →
`api/paystack/initialize.ts`, `api/paystack/webhook.ts`, `api/paystack/verify.ts` and
`api/paystack/health.ts`.

## Serverless API surface (`api/`)

- **Billing** — all product checkouts/webhooks/verification funnel through
  `api/_lib/paystack.ts`:
  - `product: 'event_ticket'` — single pass or multi-ticket `items:[{tier,qty}]` (stock atomic via
    `reserve_event_ticket_order`/`complete_event_ticket_order`; one HMAC QR per unit grouped by
    `order_id`).
  - `product: 'event_team_registration'` — flat ₦30,000 per team, 7–10 player roster with the coach
    counting toward the cap.
  - `product: 'marketplace_order'` — `items:[{itemId, variantId?, qty}]` (plus optional `eventId`,
    `buyerName`, `pickupNote`); prices from DB, same-seller cart, atomic variant stock via
    `reserve_marketplace_order_items`; fulfillment QR shows every variant/size.
  - Subscriptions / organizer event pass / legacy single event registration + ticket.
- **Event-Launch AI** — `api/ai/extract-form.ts` (implemented in `api/_lib/ai.ts`) converts pasted
  notes/chat into `{ fields, missingQuestions, assistantReply }`. DeepSeek is primary and Gemini is
  the automatic standby (`AI_PROVIDER`, `DEEPSEEK_API_KEY`, `DEEPSEEK_MODEL`, `GEMINI_API_KEY` or
  `GOOGLE_API_KEY`, `GEMINI_MODEL`). Keys are server-only and never `VITE_*`. The chatbot component
  is mounted only inside the `+ Launch Event` creation flow — never in the app layout, events list,
  or event detail page — and always requires an explicit Apply to Form / Launch Event confirmation.
  With no AI keys configured, the UI falls back to manual form entry.

## Event retention
- Events can be hard-deleted only while they have no paid registrations, issued tickets, or
  started/completed bracket games (`event_has_paid_or_logged`, RLS delete policy + DB trigger).
- Otherwise hosts can archive/end the event (`archive_event` → `events.archived_at`), which moves it
  into the read-only **History** tab on Events (`Upcoming` / `History`). Archived events reject
  edits/un-archiving.

## Vercel environment variables
Client (build-time, safe to expose): `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.

Server-only (Vercel Functions; never prefix with `VITE_`): `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY`, `PAYSTACK_SECRET_KEY`, optional `PAYSTACK_PLAN_*`, `APP_URL`,
`VERCEL_URL` (auto), and the AI variables `AI_PROVIDER`, `DEEPSEEK_API_KEY`, `DEEPSEEK_MODEL`,
`GEMINI_API_KEY` (or `GOOGLE_API_KEY`), `GEMINI_MODEL`. See `docs/PAYSTACK_SETUP.md` and
`.env.example`.

## Data flow
```
UI action ──► Dexie (IndexedDB) ──► sync_queue (outbox)
                   ▲                      │  batched push (1 request per table/op, ≤200 rows)
                   │                      ▼
                   └──── incremental pull (updated_at > cursor) ◄── Supabase
```

- **Local writes first.** Every action writes to Dexie and appends to `sync_queue`
  (`src/db/dexie.ts`). The UI reads only from Dexie.
- **Batched push.** `pushQueue` collapses repeated edits of the same record and sends one
  upsert per table per batch, in foreign-key order. `game_events` upsert on `client_id`
  with ignore-duplicates, so replaying a batch is idempotent.
- **Incremental pull.** `pullIncremental` keeps a cursor per table in `sync_meta` and asks
  only for rows with `updated_at` greater than the cursor. Database triggers bump
  `updated_at` on every update. Rows with unpushed local edits are not overwritten.
- **No polling.** Sync runs on app start, when the browser comes back online, when the tab
  becomes visible, and on the manual "Sync now" button. There is no interval.
- **Realtime only for the active game.** `useActiveGameRealtime` subscribes to
  `game_events` and `games` filtered to one live game, and removes the channel on unmount or
  when the game stops being live. The publication contains only those two tables.
- **Client-side aggregation.** Box scores, shooting percentages and season averages
  (PPG, RPG, APG, SPG, BPG) are computed in the browser from local events (`src/lib/stats.ts`).

## Access rules (database)
- `team_invites`: only the team owner can insert; the owner can revoke a pending invite.
  Accept/decline go through `accept_team_invite` / `decline_team_invite`, which check the caller
  is the invitee. Accepting is the only way a non-owner becomes a member; clients cannot
  insert into `team_members` at all.
- All SECURITY DEFINER functions pin `search_path` and are revoked from `anon`.
- `anon` has no table privileges. `plan_tier` cannot be changed by the user.
