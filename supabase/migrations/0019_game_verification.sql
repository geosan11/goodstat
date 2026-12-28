-- 0019: game verification label and who set it.
-- Safe to re-run.
-- NOTE: not applied to the live project yet; the app keeps these fields local until sync is enabled.

alter table public.games
  add column if not exists verification_status text not null default 'self_logged',
  add column if not exists verification_set_by uuid, -- no FK: manual no-signup games use a device-local id
  add column if not exists verification_set_by_name text,
  add column if not exists verification_set_at timestamptz;

alter table public.games drop constraint if exists games_verification_status_check;
alter table public.games add constraint games_verification_status_check
  check (verification_status in ('self_logged', 'coach_confirmed', 'official'));
