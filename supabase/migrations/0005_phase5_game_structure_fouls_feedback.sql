-- goodstat 0005_phase5_game_structure_fouls_feedback.sql
-- Phase 5: target score + quarters/halves per game, configurable team foul limit,
-- per-period tagging of stat events (team foul rollup / bonus), and an
-- insert-only in-app feedback table. Idempotent: safe to run more than once.

-- ---------------------------------------------------------------------------
-- 1. games: target_score, period_format, team_foul_limit
-- ---------------------------------------------------------------------------
alter table public.games add column if not exists target_score integer not null default 100;
alter table public.games add column if not exists period_format text not null default 'quarters';
alter table public.games add column if not exists team_foul_limit integer not null default 5;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'games_target_score_check' and conrelid = 'public.games'::regclass) then
    alter table public.games add constraint games_target_score_check check (target_score > 0 and target_score <= 999);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'games_period_format_check' and conrelid = 'public.games'::regclass) then
    alter table public.games add constraint games_period_format_check check (period_format in ('quarters', 'halves'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'games_team_foul_limit_check' and conrelid = 'public.games'::regclass) then
    alter table public.games add constraint games_team_foul_limit_check check (team_foul_limit > 0 and team_foul_limit <= 20);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. game_events: period_number (1-4 quarters, 1-2 halves), derived client-side
--    from the running leading score so Undo stays consistent.
-- ---------------------------------------------------------------------------
alter table public.game_events add column if not exists period_number integer not null default 1;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'game_events_period_number_check' and conrelid = 'public.game_events'::regclass) then
    alter table public.game_events add constraint game_events_period_number_check check (period_number >= 1 and period_number <= 4);
  end if;
end $$;

create index if not exists game_events_game_period_idx on public.game_events (game_id, period_number);

-- ---------------------------------------------------------------------------
-- 3. public.feedback: experiences, feature requests, bugs. Insert-only.
-- ---------------------------------------------------------------------------
create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  device_id text,
  category text not null check (category in ('experience', 'feature_request', 'bug')),
  message text not null check (char_length(message) between 1 and 2000),
  page_context text check (page_context is null or char_length(page_context) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists feedback_created_at_idx on public.feedback (created_at desc);
create index if not exists feedback_category_idx on public.feedback (category, created_at desc);

alter table public.feedback enable row level security;

-- Authenticated users insert only their own rows; nobody reads feedback from the client.
drop policy if exists feedback_insert_own on public.feedback;
create policy feedback_insert_own on public.feedback for insert to authenticated
  with check (user_id = (select auth.uid()));

revoke all on public.feedback from anon, public;
revoke all on public.feedback from authenticated;
grant insert on public.feedback to authenticated;
