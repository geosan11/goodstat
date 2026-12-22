-- goodstat 0004_phase4_beta_metrics.sql
-- Phase 4: beta KPI measurement readiness. Idempotent: safe to run more than once.
-- Adds subscription_activated, sync_succeeded and sync_failed to the analytics
-- event names, device_id fallback for anonymous loggers, and review indexes.
-- No views, no SECURITY DEFINER functions: KPI queries live in docs/BETA_METRICS.sql
-- and run in the SQL editor (service role / dashboard), never from the client.

-- 1. Expand allowed analytics event names
alter table public.analytics_events drop constraint if exists analytics_events_event_name_check;
alter table public.analytics_events
  add constraint analytics_events_event_name_check
  check (event_name in (
    'game_started',
    'stat_logged',
    'game_completed',
    'checkout_clicked',
    'subscription_activated',
    'sync_succeeded',
    'sync_failed'
  ));

-- 2. device_id fallback for Weekly Active Loggers (anonymous / pre-sign-in preview
--    events are attributed by properties.device_id once flushed).
alter table public.analytics_events add column if not exists device_id text;
create index if not exists analytics_events_device_id_idx
  on public.analytics_events (device_id) where device_id is not null;

-- 3. Review indexes
create index if not exists analytics_events_name_time_idx
  on public.analytics_events (event_name, created_at desc);
create index if not exists error_logs_source_time_idx
  on public.error_logs (source, created_at desc);

-- Keep strict access: clients can still only insert their own rows.
revoke all on public.analytics_events from anon, public;
revoke all on public.error_logs from anon, public;
