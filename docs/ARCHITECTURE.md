# goodstat architecture (Phase 1)

## Product rules
- Local stats only. No NBA scores or external data feeds.
- Only the team owner can add people to a team. No join codes. The owner invites by handle
  or email; the invited player accepts or declines.
- Pickup games have `team_id = null`.
- Offline-first, with minimal data egress.

## Stack
React 19, TypeScript, Vite, Tailwind CSS 4, vite-plugin-pwa, Dexie.js (IndexedDB),
Supabase (Auth, Postgres, RLS, Realtime), Vercel (SPA + `api/` serverless functions). Paystack
(NGN Freemium + events) runs through `api/_lib/paystack.ts` → `api/paystack/initialize.ts` and
`api/paystack/webhook.ts`.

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
