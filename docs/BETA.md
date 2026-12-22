# Goodstat controlled beta playbook

Scope: 2–3 Lagos pickup groups, first 2 weeks. Goal is to learn whether players log **every** game reliably. No new features during the beta: only remove friction that stops a game from being logged.

Locked rules: offline-first, minimal egress (no polling), owner-only teams, local stats only.

Metrics queries: [`docs/BETA_METRICS.sql`](./BETA_METRICS.sql). They need migrations `0001`–`0004` applied.

## 1. Onboard 2–3 Lagos pickup groups via WhatsApp

1. **Pick the groups.** Choose 2–3 groups that already play on a fixed day (e.g. Saturday morning run) and already have a WhatsApp group.
2. **Pick 1 court captain / stat logger per group.** One person per run holds the phone and logs. Do not ask every player to log.
3. **Send the invite to the captain first**, then let the captain post it in the group. Copy-paste:

```
🏀 Goodstat beta — free pickup stats, works offline

Open: <APP_LINK>
Install on your phone:
• Android (Chrome): menu ⋮ → "Install app" / "Add to Home screen"
• iPhone (Safari): Share → "Add to Home Screen"

How to log a game (under 30 seconds):
1. Tap "Start game"
2. Quick-add the players on court
3. Pick a player, tap +1 / +2 / +3, REB, AST…
Made a mistake? Tap "Undo".

No sign-up needed to start. Stats save on the phone even with no data.
```

4. **2-minute court-side dry run** (before or at the start of a run):
   - Captain installs the app and opens it (0:00–0:30).
   - Start a game and quick-add 4 players (0:30–1:15).
   - Log +2, REB, then Undo once, and check the "✓ Logged …" line and the Undo label (1:15–1:45).
   - Turn on airplane mode, log one stat, confirm the header says "Offline · … saved locally" (1:45–2:00).
5. **Collect feedback with one reply format.** Ask captains to reply in this exact shape so reports are comparable:

```
GOODSTAT FEEDBACK
Group: <name>
Games played today: <n>
Games logged fully: <n>
What slowed logging down: <one line>
Anything lost or wrong: <one line or "none">
```

## 2. What success looks like in the first 2 weeks

| KPI | Definition | Week 1–2 target | Fix threshold | Kill / rethink threshold |
| --- | --- | --- | --- | --- |
| Game Completion Rate | distinct `game_completed` games / distinct `game_started` games | ≥ 80% | < 70% | < 50% for 2 weeks in a row |
| Weekly Active Loggers | distinct logger (`user_id`, else `device_id`) with `stat_logged` or `game_started` per week | ≥ 1 logger per group (≥ 2–3 total), week 2 ≥ week 1 | any group with 0 loggers in a week | all groups at 0 in week 2 |
| Paystack Conversion | users with `subscription_activated` / users with `checkout_clicked` | Track only; ≥ 10% is encouraging (small sample) | checkout clicks with 0 activations and payment errors in `error_logs` | n/a during beta |
| Sync Reliability | `sync_succeeded` / (`sync_succeeded` + `sync_failed`) | ≥ 98% | < 95% | < 85% |

Qualitative success: captains say logging did not slow the game, and no captain reports lost stats.

## 3. Review cadence

### Daily — 10 minutes (same time each evening)
1. (3 min) `error_logs`: new rows in the last 24h, grouped by `source` and `context.area` (query 7 in `BETA_METRICS.sql`).
2. (3 min) Failed syncs: `sync_failed` reasons (query 6). Note repeated reasons.
3. (3 min) WhatsApp: read captain feedback replies; list friction reports.
4. (1 min) Write one line in the beta log: date, errors, failed syncs, friction reports.

### Weekly — 30 minutes (end of week 1 and week 2)
1. (10 min) Run KPI queries 1–5 in `BETA_METRICS.sql`; record the 4 KPIs in the beta log.
2. (10 min) Rank friction by how many games it blocked. Pick the **top 1–3 friction fixes only**.
3. (5 min) Check each KPI against the fix / kill thresholds above.
4. (5 min) Reply to each captain with what was fixed. **No feature creep:** requests for new features go on a parked list, not into the beta.

## 4. KPI queries (ready to run in the Supabase SQL editor)

Full file with comments: `docs/BETA_METRICS.sql`.

```sql
-- 1. Game Completion Rate
with started as (
  select distinct properties ->> 'game_id' as game_id from public.analytics_events
  where event_name = 'game_started' and properties ->> 'game_id' is not null
),
completed as (
  select distinct properties ->> 'game_id' as game_id from public.analytics_events
  where event_name = 'game_completed' and properties ->> 'game_id' is not null
)
select (select count(*) from started) as games_started,
  (select count(*) from completed c where c.game_id in (select game_id from started)) as games_completed,
  round(100.0 * (select count(*) from completed c where c.game_id in (select game_id from started))
    / nullif((select count(*) from started), 0), 1) as completion_rate_pct;

-- 2. Weekly Active Loggers
select date_trunc('week', created_at) as week,
  count(distinct coalesce(user_id::text, device_id, properties ->> 'device_id')) as weekly_active_loggers
from public.analytics_events
where event_name in ('stat_logged', 'game_started')
group by 1 order by 1 desc;

-- 3. Paystack Conversion
select
  (select count(distinct coalesce(user_id::text, device_id, properties ->> 'device_id'))
     from public.analytics_events where event_name = 'checkout_clicked') as checkout_clickers,
  (select count(distinct user_id) from public.analytics_events
     where event_name = 'subscription_activated' and user_id is not null) as activations;

-- 4. Sync Reliability
select count(*) filter (where event_name = 'sync_succeeded') as succeeded,
  count(*) filter (where event_name = 'sync_failed') as failed,
  round(100.0 * count(*) filter (where event_name = 'sync_succeeded') / nullif(count(*), 0), 1) as sync_reliability_pct
from public.analytics_events
where event_name in ('sync_succeeded', 'sync_failed');
```

## 5. How events are recorded (no extra requests)

- `game_started`, `stat_logged`, `game_completed`, `checkout_clicked`: stored locally in IndexedDB, flushed in a batch during the next normal sync.
- `sync_succeeded` / `sync_failed`: recorded locally at the end of a sync. Counted when a sync pushed at least one batch, failed, or recovered after a failure. Failures also write a client `error_logs` row with `context.area = 'sync'`.
- `subscription_activated`: written server-side by the Paystack webhook (service role) only on a verified transition to `active`, and only if the user has no earlier activation row.
- Every client event carries `device_id` so loggers who have not signed in still count toward Weekly Active Loggers.
- Clients can only insert their own rows; nobody can read these tables from the app, and anon has no access.
