-- goodstat 0031_team_fee_and_roster_rules.sql
-- Standardise tournament entry as a flat ₦30,000 per team (stored on events.registration_fee_ngn
-- and event_divisions.entry_fee_ngn) and enforce 7-10 player rosters where the coach counts
-- toward the cap. Idempotent: safe to re-run.

-- Defensive: ensure the roster columns exist even if an environment skipped 0026.
alter table public.event_divisions
  add column if not exists min_players integer not null default 7,
  add column if not exists max_players integer not null default 10,
  add column if not exists coach_counts_toward_cap boolean not null default true;

-- Drop the legacy 4-arg overload (0025) so 4-arg client calls can't be ambiguous.
drop function if exists public.upsert_event_division(uuid, text, integer, integer);

-- Existing paid events/divisions: move legacy per-player/old tournament fees to flat ₦30,000
-- per team. Free events (fee 0) stay free.
update public.events
   set registration_fee_ngn = 30000
 where registration_fee_ngn > 0
   and registration_fee_ngn <> 30000;

update public.event_divisions
   set entry_fee_ngn = 30000
 where entry_fee_ngn > 0
   and entry_fee_ngn <> 30000;

-- Pending team registrations follow the new fee; already-paid rows keep their historical amount.
update public.event_team_registrations
   set amount_ngn = 30000
 where payment_status = 'pending'
   and amount_ngn > 0
   and amount_ngn <> 30000;

-- Existing divisions: bring roster rules to min 7 / max 10 / coach counts toward cap.
update public.event_divisions
   set min_players = least(greatest(coalesce(min_players, 7), 7), 10),
       max_players = least(greatest(coalesce(max_players, 10), 7), 10),
       coach_counts_toward_cap = true;

update public.event_divisions
   set max_players = greatest(max_players, min_players);

alter table public.event_divisions
  alter column min_players set default 7,
  alter column max_players set default 10,
  alter column coach_counts_toward_cap set default true;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'event_divisions_roster_7_10_chk' and conrelid = 'public.event_divisions'::regclass) then
    alter table public.event_divisions
      add constraint event_divisions_roster_7_10_chk
      check (min_players between 7 and 10 and max_players between 7 and 10 and max_players >= min_players and coach_counts_toward_cap = true);
  end if;
end $$;

create or replace function public.upsert_event_division(
  p_event_id uuid,
  p_division text,
  p_team_cap integer,
  p_entry_fee_ngn integer default null,
  p_min_players integer default 7,
  p_max_players integer default 10,
  p_coach_counts_toward_cap boolean default true
)
returns public.event_divisions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_div text := lower(trim(coalesce(p_division, '')));
  v_event_fee integer;
  v_row public.event_divisions;
begin
  if not public.is_service_role_caller() then
    if v_uid is null then
      raise exception 'authentication_required' using errcode = '42501';
    end if;
    if not (public.is_event_host(p_event_id) or public.is_accepted_event_organizer(p_event_id)) then
      raise exception 'organizer_required' using errcode = '42501';
    end if;
  end if;

  if char_length(v_div) < 1 or char_length(v_div) > 40 then
    raise exception 'invalid_division' using errcode = '22023';
  end if;
  if p_team_cap is null or p_team_cap < 1 or p_team_cap > 512 then
    raise exception 'invalid_team_cap' using errcode = '22023';
  end if;
  if p_min_players is null or p_min_players < 7 or p_min_players > 10 then
    raise exception 'invalid_min_players' using errcode = '22023';
  end if;
  if p_max_players is null or p_max_players < p_min_players or p_max_players > 10 then
    raise exception 'invalid_max_players' using errcode = '22023';
  end if;

  select e.registration_fee_ngn into v_event_fee
  from public.events e
  where e.id = p_event_id and e.deleted_at is null;

  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;

  insert into public.event_divisions (
    event_id, division, team_cap, entry_fee_ngn, min_players, max_players, coach_counts_toward_cap
  )
  values (
    p_event_id,
    v_div,
    p_team_cap,
    greatest(0, coalesce(p_entry_fee_ngn, v_event_fee, 0)),
    p_min_players,
    p_max_players,
    true
  )
  on conflict (event_id, division) do update
    set team_cap = excluded.team_cap,
        entry_fee_ngn = coalesce(p_entry_fee_ngn, public.event_divisions.entry_fee_ngn),
        min_players = excluded.min_players,
        max_players = excluded.max_players,
        coach_counts_toward_cap = true,
        updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.upsert_event_division(uuid, text, integer, integer, integer, integer, boolean) from public, anon;
grant execute on function public.upsert_event_division(uuid, text, integer, integer, integer, integer, boolean) to authenticated, service_role;
