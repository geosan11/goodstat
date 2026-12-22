-- goodstat beta KPI queries. Run in the Supabase SQL editor (dashboard).
-- Requires migrations 0001-0004. All queries are read-only.

-- ---------------------------------------------------------------------------
-- 1. Game Completion Rate = distinct games completed / distinct games started
-- ---------------------------------------------------------------------------
with started as (
  select distinct properties ->> 'game_id' as game_id
  from public.analytics_events
  where event_name = 'game_started' and properties ->> 'game_id' is not null
),
completed as (
  select distinct properties ->> 'game_id' as game_id
  from public.analytics_events
  where event_name = 'game_completed' and properties ->> 'game_id' is not null
)
select
  (select count(*) from started) as games_started,
  (select count(*) from completed c where c.game_id in (select game_id from started)) as games_completed,
  round(
    100.0 * (select count(*) from completed c where c.game_id in (select game_id from started))
    / nullif((select count(*) from started), 0), 1
  ) as completion_rate_pct;

-- Same, per ISO week (by the start event time)
with s as (
  select date_trunc('week', created_at) as week, properties ->> 'game_id' as game_id
  from public.analytics_events
  where event_name = 'game_started' and properties ->> 'game_id' is not null
  group by 1, 2
)
select
  s.week,
  count(*) as games_started,
  count(*) filter (where exists (
    select 1 from public.analytics_events c
    where c.event_name = 'game_completed' and c.properties ->> 'game_id' = s.game_id
  )) as games_completed,
  round(100.0 * count(*) filter (where exists (
    select 1 from public.analytics_events c
    where c.event_name = 'game_completed' and c.properties ->> 'game_id' = s.game_id
  )) / nullif(count(*), 0), 1) as completion_rate_pct
from s
group by s.week
order by s.week desc;

-- ---------------------------------------------------------------------------
-- 2. Weekly Active Loggers = distinct logger (user_id, else device_id) with
--    stat_logged or game_started in the week
-- ---------------------------------------------------------------------------
select
  date_trunc('week', created_at) as week,
  count(distinct coalesce(user_id::text, device_id, properties ->> 'device_id')) as weekly_active_loggers
from public.analytics_events
where event_name in ('stat_logged', 'game_started')
group by 1
order by 1 desc;

-- ---------------------------------------------------------------------------
-- 3. Paystack Conversion = users with subscription_activated / users with checkout_clicked
-- ---------------------------------------------------------------------------
with clicks as (
  select distinct coalesce(user_id::text, device_id, properties ->> 'device_id') as logger
  from public.analytics_events where event_name = 'checkout_clicked'
),
acts as (
  select distinct user_id::text as logger
  from public.analytics_events where event_name = 'subscription_activated' and user_id is not null
)
select
  (select count(*) from clicks) as checkout_clickers,
  (select count(*) from acts) as activations,
  round(100.0 * (select count(*) from acts) / nullif((select count(*) from clicks), 0), 1) as paystack_conversion_pct;

-- ---------------------------------------------------------------------------
-- 4. Sync Reliability = successful sync attempts / all sync attempts
-- ---------------------------------------------------------------------------
select
  date_trunc('week', created_at) as week,
  count(*) filter (where event_name = 'sync_succeeded') as succeeded,
  count(*) filter (where event_name = 'sync_failed') as failed,
  round(
    100.0 * count(*) filter (where event_name = 'sync_succeeded') / nullif(count(*), 0), 1
  ) as sync_reliability_pct
from public.analytics_events
where event_name in ('sync_succeeded', 'sync_failed')
group by 1
order by 1 desc;

-- Sync failure reasons (why syncs fail)
select properties ->> 'reason' as reason, count(*) as failures
from public.analytics_events
where event_name = 'sync_failed'
group by 1
order by 2 desc;

-- Client / API error rate context: errors per day
select date_trunc('day', created_at) as day, source, context ->> 'area' as area, count(*) as errors
from public.error_logs
group by 1, 2, 3
order by 1 desc, 4 desc;
