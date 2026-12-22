-- goodstat 0003_phase3_observability.sql
-- Phase 3: Lightweight error tracking (error_logs) and batched product analytics
-- (analytics_events). Idempotent: safe to run more than once.

-- ---------------------------------------------------------------------------
-- 1. public.error_logs
-- ---------------------------------------------------------------------------
create table if not exists public.error_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  source text not null default 'client' check (source in ('client', 'api')),
  severity text not null default 'error' check (severity in ('warn', 'error', 'fatal')),
  message text not null check (char_length(message) between 1 and 2000),
  context jsonb not null default '{}'::jsonb,
  app_version text,
  created_at timestamptz not null default now()
);
create index if not exists error_logs_created_at_idx on public.error_logs (created_at desc);
create index if not exists error_logs_user_id_idx on public.error_logs (user_id) where user_id is not null;

alter table public.error_logs enable row level security;

-- Authenticated users can only insert their own client error logs; no client SELECT/UPDATE/DELETE.
drop policy if exists error_logs_insert_own on public.error_logs;
create policy error_logs_insert_own on public.error_logs for insert to authenticated
  with check (user_id = (select auth.uid()) and source = 'client');

revoke all on public.error_logs from anon, public;
grant insert on public.error_logs to authenticated;

-- ---------------------------------------------------------------------------
-- 2. public.analytics_events
-- ---------------------------------------------------------------------------
create table if not exists public.analytics_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  event_name text not null check (event_name in (
    'game_started',
    'stat_logged',
    'game_completed',
    'checkout_clicked'
  )),
  properties jsonb not null default '{}'::jsonb,
  client_ts timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists analytics_events_created_at_idx on public.analytics_events (created_at desc);
create index if not exists analytics_events_name_idx on public.analytics_events (event_name, created_at desc);

alter table public.analytics_events enable row level security;

-- Authenticated users can only insert their own analytics events; no client SELECT/UPDATE/DELETE.
drop policy if exists analytics_events_insert_own on public.analytics_events;
create policy analytics_events_insert_own on public.analytics_events for insert to authenticated
  with check (user_id = (select auth.uid()));

revoke all on public.analytics_events from anon, public;
grant insert on public.analytics_events to authenticated;
