-- goodstat 0007_phase5_period_modes_and_timers.sql
-- Flexible game format:
--   * target_score stays fully customisable (any whole number 1..999, e.g. 120, 150);
--     the only rule is target_score > 0 (no 100-point ceiling ever existed server-side,
--     this re-asserts it and drops any stray upper-bound check).
--   * period_mode: 'points' (periods by score thresholds) or 'time' (periods by clock only).
--   * period_duration_seconds: configured length of one period in time mode.
--   * period_elapsed_seconds: JSONB array of recorded elapsed seconds per period (both modes).
--   * clock_period / clock_running / clock_anchor_at: persisted clock state so the timer
--     survives reloads and syncs incrementally without per-second writes.
--   * game_events audit trail for Undo and the record-keeper Minus/correction flow:
--     void_reason, voided_at, voided_by. Corrections stay scorer-only via the existing
--     game_events_update policy (public.can_score_game(game_id)).
--   * Restores service_role table/sequence privileges that 0001's REVOKE ... FROM public
--     stripped on hosted projects (Paystack webhook uses service_role).
-- Idempotent: safe to run more than once. anon keeps zero access.

-- ---------------------------------------------------------------------------
-- 1. games: period modes + timers
-- ---------------------------------------------------------------------------
alter table public.games add column if not exists period_mode text not null default 'points';
alter table public.games add column if not exists period_duration_seconds integer;
alter table public.games add column if not exists period_elapsed_seconds jsonb not null default '[]'::jsonb;
alter table public.games add column if not exists clock_period integer not null default 1;
alter table public.games add column if not exists clock_running boolean not null default false;
alter table public.games add column if not exists clock_anchor_at timestamptz;

-- target_score: drop any check constraint that caps the upper bound, keep > 0 only.
do $$
declare c record;
begin
  for c in
    select conname, pg_get_constraintdef(oid) as def
    from pg_constraint
    where conrelid = 'public.games'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%target_score%'
  loop
    if c.def ~ 'target_score\s*<=' or c.def ~ '<=\s*target_score' or c.def ilike '%target_score < %' then
      execute format('alter table public.games drop constraint %I', c.conname);
    end if;
  end loop;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.games'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%target_score%'
  ) then
    alter table public.games add constraint games_target_score_check check (target_score > 0);
  end if;
end $$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'games_period_mode_check' and conrelid = 'public.games'::regclass) then
    alter table public.games add constraint games_period_mode_check check (period_mode in ('points', 'time'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'games_period_duration_check' and conrelid = 'public.games'::regclass) then
    alter table public.games add constraint games_period_duration_check
      check (period_duration_seconds is null or (period_duration_seconds between 60 and 3600));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'games_period_elapsed_check' and conrelid = 'public.games'::regclass) then
    alter table public.games add constraint games_period_elapsed_check
      check (jsonb_typeof(period_elapsed_seconds) = 'array' and jsonb_array_length(period_elapsed_seconds) <= 12);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'games_clock_period_check' and conrelid = 'public.games'::regclass) then
    alter table public.games add constraint games_clock_period_check check (clock_period >= 1 and clock_period <= 12);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. game_events: overtime periods (5..12) + correction audit trail
-- ---------------------------------------------------------------------------
alter table public.game_events drop constraint if exists game_events_period_number_check;
alter table public.game_events add constraint game_events_period_number_check check (period_number >= 1 and period_number <= 12);

alter table public.game_events add column if not exists void_reason text;
alter table public.game_events add column if not exists voided_at timestamptz;
alter table public.game_events add column if not exists voided_by uuid; -- no FK: manual no-signup games use a device-local record-keeper id

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'game_events_void_reason_check' and conrelid = 'public.game_events'::regclass) then
    alter table public.game_events add constraint game_events_void_reason_check
      check (void_reason is null or void_reason in ('undo', 'correction'));
  end if;
end $$;

-- Record-keeper only: re-assert the scorer-only update policy (idempotent).
alter table public.game_events enable row level security;
drop policy if exists game_events_update on public.game_events;
create policy game_events_update on public.game_events for update to authenticated
  using (public.can_score_game(game_id)) with check (public.can_score_game(game_id));

-- ---------------------------------------------------------------------------
-- 3. Grants: authenticated may write the audit columns when voiding; anon none.
-- ---------------------------------------------------------------------------
revoke all on public.games from anon, public;
revoke all on public.game_events from anon, public;
grant update (voided, void_reason, voided_at, voided_by) on public.game_events to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Hosted Supabase: restore service_role privileges (webhook / server jobs).
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    execute 'grant all on all tables in schema public to service_role';
    execute 'grant usage, select on all sequences in schema public to service_role';
  end if;
end $$;
