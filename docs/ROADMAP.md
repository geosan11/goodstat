# Goodstat roadmap

Locked rules for every phase: offline-first (Dexie writes first with client UUIDs, incremental batched sync, Realtime only for the active game, client-side aggregation, zero global polling), owner-only team membership (invite by handle/email + accept, no join codes), pickup games keep team_id = null, and local stats only.

## Phase 5: court structure, fouls, profile and feedback (implemented)

George's handwritten notes were triaged by fit with the offline-first stats MVP. These shipped because they work entirely on the device and make court-side logging match how Lagos pickup games to 100 are actually run:

- **Target score**: 100 by default, presets 21 / 15 / 11, or a custom target. Chosen under "Game format" on the Start a game card, so the 3-tap quick start is unchanged.
- **Quarters or halves**: for games to 100, quarters are Q1 0–25, Q2 26–50, Q3 51–75, Q4 76–100 and halves are H1 0–50, H2 51–100. Other targets split proportionally. The period follows the leading score automatically and is replayed from the event log, so Undo across a boundary restores the correct period.
- **Explicit Start Game / End Game**: optional "Set up now, start later" creates a scheduled game with a Start Game button; End Game finishes any live game before the target. Logging a stat on a scheduled game still starts it.
- **Team fouls**: every FOUL tap on a player rolls up to that player's side (Home/Away) for the current period. No separate team-foul button. Collective fouls reset when the period advances, the 5th team foul (configurable team_foul_limit, default 5) shows "BONUS · Free Throws", and the Live Box Score keeps a per-period foul history after the reset.
- **Height in cm and ft/in**: two-way synced inputs in Profile and Onboarding, stored as height_cm.
- **Profile photo**: upload or camera snap in Onboarding (optional) and Profile, resized on-device to a small data URL (max 192x192, about 30 KB) stored in Dexie and synced to profiles.avatar_url. No storage bucket needed.
- **In-app feedback**: offline-first form on Profile (experience / feature request / bug), saved to Dexie and pushed in the batched sync to the insert-only feedback table.
- **Mobile polish**: sticky header stays pinned (overflow-x-clip), and the signed-out sync pill reads "N saved · sign in to sync".
- **Schema**: supabase/migrations/0005_phase5_game_structure_fouls_feedback.sql.

Note: period_number is stored on each event as it is logged. The screens always recompute periods from the event log, so an Undo that moves a boundary never shows a stale period even if a stored value is older.

## Phase 5 demo additions: manual rosters and substitutions (implemented)

- **Manual game entry, no signups**: a collapsed "Players (no signup needed)" section on the Start a game card. Type names for each side separated by commas or new lines; optional side names (e.g. Younger Guys / Veterans). The first 5 per side start on court, the rest go to the bench. Players are saved to Dexie (`game_players`) and queued for batched sync, and the court screen opens ready to log. Leaving names blank keeps the existing 1-tap start and court-screen quick-add.
- **Substitutions with progressive disclosure**: the court screen shows the on-court lineup grouped by side, each player with an initials avatar (or photo) carrying a small swap badge. Tapping the avatar opens a scrollable "Sub out <name>" list of that side's bench players (avatar, name, points, fouls), with an option to show the other side's bench and a "+ Add bench player" field. Picking a player swaps `on_court` atomically in Dexie, closes the list, selects the new player and confirms "Subbed in Dapo for Tunde". The list closes on outside tap, Escape or Close. Stats stay with each player, so the Live Box Score keeps both.
- **Schema**: `supabase/migrations/0006_phase5_lineups_and_subs.sql` adds `game_players.on_court` (default true), `game_players.avatar_url`, and `games.home_label` / `games.away_label`. Dexie version 4 backfills `on_court = true` on older local players.
- Quick-adding on the court screen puts a player on court while that side has fewer than 5 on court, otherwise on the bench.

Not done yet: per-player photos for game players (the `avatar_url` column exists and is displayed when set, but there is no upload control for guest players), and a substitution history / minutes-played view.

## Per-period team rollup for all core stats (implemented)

- Every player tap (1PT, 2PT, 3PT, REB including offensive/defensive, AST, STL, BLK, TOV, FOUL) rolls up automatically to that player's side for the active period and the full game. No team-level tap.
- Periods are recalculated from the event log exactly as for fouls, so Undo across a period boundary fixes both the active-period rollup and the history.
- Court scoreboard: compact "Q1 team" rollup table for both sides (custom side names) with PTS, 1PT, 2PT, 3PT, REB, AST, STL, BLK, TOV, PF and a B marker for the bonus. The +2 button stays within thumb reach on 360x800.
- Live Box Score: "Team stats by period" replaces "Team fouls by period", with All / Q1-Q4 (or H1-H2) / Total selector, Home and Away columns per period, and the (Bonus) marker on PF. Earlier periods stay visible after the period advances.
- No schema change: everything is computed client-side from local game_events.

## Deferred: Phase 6, live backend and court presence

- Player presence: "active / coming today", "no longer active", bouncing-ball indicator and live active-player count.
- Web Push notifications: "[Player] is active", campaign updates.

Why deferred: presence needs a live Supabase project (still blocked by the free-plan project slots), a court directory model, and a design that shows other players' status without polling. Push needs a Web Push/VAPID service-worker subscription flow and server-side send triggers. None of this helps the core logging loop until the backend is live.

## Deferred: Phase 7, court treasury and contributions

- Monthly court dues, platform percentage and holding funds.
- Member-only transparent ledger (total collected and spending).
- Admin/manager withdrawals with a required reason/narration.
- Named contribution campaigns with goals; followers can view and contribute.

Why deferred: this is fintech. It needs Paystack Subaccounts or Dedicated Virtual Accounts, KYC/compliance review, a payout audit trail and live Supabase + Paystack. The financial and regulatory risk is high, so it should come after the beta proves players keep logging games.

## Deferred: Phase 8, social and engagement

- Daily posts by courts and teams.
- Follow button for players and courts.

Why deferred: needs public court/team profiles, moderation and feed pagination, which add egress and attention away from court-side stat logging during the controlled beta.

## Still blocked externally (unchanged)

- Supabase project creation (free-plan active slots full). Apply migrations 0001–0006 in order once a slot is free.
- Paystack plan and secrets in Vercel.
- Vercel project import and preview secrets.
