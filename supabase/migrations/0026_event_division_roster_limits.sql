-- goodStat migration 0026: Per-division min/max player limits & coach_counts_toward_cap.
-- Additive on top of 0025_event_team_registrations.sql. Idempotent and safe to re-run.
-- Enforces server-side:
--   * min_players >= 1 and max_players >= min_players per division
--   * male/female division-specific max caps (accounting for coach_counts_toward_cap)
--   * minimum roster readiness (meets_min_players) for bracket confirmation display
--   * zero anon grants on all RPCs

-- ---------------------------------------------------------------------------
-- 1. Add per-division roster limit columns & constraints to event_divisions
-- ---------------------------------------------------------------------------
alter table public.event_divisions
  add column if not exists min_players integer not null default 5,
  add column if not exists max_players integer not null default 10,
  add column if not exists coach_counts_toward_cap boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'event_divisions_min_players_chk'
      and conrelid = 'public.event_divisions'::regclass
  ) then
    alter table public.event_divisions
      add constraint event_divisions_min_players_chk check (min_players >= 1 and min_players <= 50);
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'event_divisions_max_players_chk'
      and conrelid = 'public.event_divisions'::regclass
  ) then
    alter table public.event_divisions
      add constraint event_divisions_max_players_chk check (max_players >= min_players and max_players <= 50);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Drop old function signatures before creating extended return types/args
-- ---------------------------------------------------------------------------
drop function if exists public.upsert_event_division(uuid, text, integer, integer);
drop function if exists public.get_event_team_invite_preview(text);
drop function if exists public.get_my_event_team_registrations(uuid);
drop function if exists public.list_event_team_registrations_for_organizer(uuid, text, text);

-- ---------------------------------------------------------------------------
-- 3. upsert_event_division with per-division min/max & coach_counts_toward_cap
-- ---------------------------------------------------------------------------
create or replace function public.upsert_event_division(
  p_event_id uuid,
  p_division text,
  p_team_cap integer,
  p_entry_fee_ngn integer default null,
  p_min_players integer default 5,
  p_max_players integer default 10,
  p_coach_counts_toward_cap boolean default false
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
  if p_min_players is null or p_min_players < 1 or p_min_players > 50 then
    raise exception 'invalid_min_players' using errcode = '22023';
  end if;
  if p_max_players is null or p_max_players < p_min_players or p_max_players > 50 then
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
    coalesce(p_coach_counts_toward_cap, false)
  )
  on conflict (event_id, division) do update
    set team_cap = excluded.team_cap,
        entry_fee_ngn = coalesce(p_entry_fee_ngn, public.event_divisions.entry_fee_ngn),
        min_players = excluded.min_players,
        max_players = excluded.max_players,
        coach_counts_toward_cap = excluded.coach_counts_toward_cap,
        updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. get_event_team_invite_preview respecting division min/max & coach toggle
-- ---------------------------------------------------------------------------
create or replace function public.get_event_team_invite_preview(
  p_invite_token text
)
returns table (
  registration_id uuid,
  event_id uuid,
  event_title text,
  event_date timestamptz,
  event_status text,
  division text,
  team_name text,
  is_paid boolean,
  player_count integer,
  player_cap integer,
  min_players integer,
  coach_filled boolean,
  coach_counts_toward_cap boolean,
  meets_min_players boolean,
  can_join boolean,
  block_reason text,
  user_has_display_name boolean,
  user_display_name text,
  user_already_on_this_team boolean,
  user_already_in_division boolean,
  is_delegate boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_tok text := trim(coalesce(p_invite_token, ''));
  v_reg public.event_team_registrations;
  v_event public.events;
  v_div public.event_divisions;
  v_player_count integer := 0;
  v_coach_filled boolean := false;
  v_total_cap_used integer := 0;
  v_display_name text;
  v_has_name boolean := false;
  v_on_this boolean := false;
  v_in_div boolean := false;
  v_can_join boolean := true;
  v_reason text := null;
  v_min integer := 5;
  v_max integer := 10;
  v_coach_counts boolean := false;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;

  if char_length(v_tok) < 32 then
    return;
  end if;

  select * into v_reg
  from public.event_team_registrations r
  where r.invite_token = v_tok;

  if not found then
    return;
  end if;

  select * into v_event
  from public.events e
  where e.id = v_reg.event_id and e.deleted_at is null;

  if not found then
    return;
  end if;

  select * into v_div
  from public.event_divisions d
  where d.event_id = v_reg.event_id and d.division = v_reg.division;

  if found then
    v_min := v_div.min_players;
    v_max := v_div.max_players;
    v_coach_counts := v_div.coach_counts_toward_cap;
  end if;

  select count(*) filter (where m.role = 'player')::int,
         coalesce(bool_or(m.role = 'coach'), false)
    into v_player_count, v_coach_filled
  from public.event_team_registration_members m
  where m.registration_id = v_reg.id;

  v_total_cap_used := v_player_count + case when v_coach_counts and v_coach_filled then 1 else 0 end;

  select nullif(trim(p.display_name), '')
    into v_display_name
  from public.profiles p
  where p.id = v_uid;

  v_has_name := v_display_name is not null;

  select exists (
    select 1 from public.event_team_registration_members m
    where m.registration_id = v_reg.id and m.user_id = v_uid
  ) into v_on_this;

  select exists (
    select 1 from public.event_team_registration_members m
    where m.event_id = v_reg.event_id
      and m.division = v_reg.division
      and m.user_id = v_uid
      and m.registration_id <> v_reg.id
  ) into v_in_div;

  if v_event.status <> 'open' then
    v_can_join := false; v_reason := 'event_closed';
  elsif v_event.event_date <= now() then
    v_can_join := false; v_reason := 'event_started';
  elsif v_reg.payment_status <> 'paid' then
    v_can_join := false; v_reason := 'team_not_paid';
  elsif v_on_this then
    v_can_join := false; v_reason := 'already_on_team';
  elsif v_in_div then
    v_can_join := false; v_reason := 'already_in_division';
  elsif not v_has_name then
    v_can_join := false; v_reason := 'display_name_required';
  elsif v_coach_counts and v_total_cap_used >= v_max then
    v_can_join := false; v_reason := 'roster_full';
  elsif (not v_coach_counts) and v_player_count >= v_max and v_coach_filled then
    v_can_join := false; v_reason := 'roster_full';
  end if;

  return query select
    v_reg.id,
    v_event.id,
    v_event.title,
    v_event.event_date,
    v_event.status,
    v_reg.division,
    v_reg.team_name,
    (v_reg.payment_status = 'paid'),
    v_player_count,
    v_max,
    v_min,
    v_coach_filled,
    v_coach_counts,
    (v_player_count >= v_min),
    v_can_join,
    v_reason,
    v_has_name,
    v_display_name,
    v_on_this,
    v_in_div,
    (v_reg.delegate_user_id = v_uid);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. join_event_team_by_token enforcing division max_players + coach toggle
-- ---------------------------------------------------------------------------
create or replace function public.join_event_team_by_token(
  p_invite_token text,
  p_role text
)
returns table (
  member_id uuid,
  registration_id uuid,
  event_id uuid,
  division text,
  team_name text,
  user_id uuid,
  display_name text,
  role text,
  joined_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_tok text := trim(coalesce(p_invite_token, ''));
  v_role text := lower(trim(coalesce(p_role, '')));
  v_reg public.event_team_registrations;
  v_event public.events;
  v_div public.event_divisions;
  v_display_name text;
  v_player_count integer := 0;
  v_coach_exists boolean := false;
  v_max integer := 10;
  v_coach_counts boolean := false;
  v_cap_used integer := 0;
  v_member public.event_team_registration_members;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if v_role not in ('player', 'coach') then
    raise exception 'invalid_role' using errcode = '22023';
  end if;
  if char_length(v_tok) < 32 then
    raise exception 'invalid_invite_token' using errcode = 'P0002';
  end if;

  -- Lock parent registration row to serialize cap checks & one-coach rule.
  select * into v_reg
  from public.event_team_registrations r
  where r.invite_token = v_tok
  for update;

  if not found then
    raise exception 'invalid_invite_token' using errcode = 'P0002';
  end if;

  select * into v_event
  from public.events e
  where e.id = v_reg.event_id and e.deleted_at is null;

  if not found or v_event.status <> 'open' then
    raise exception 'event_closed' using errcode = 'P0001';
  end if;
  if v_event.event_date <= now() then
    raise exception 'event_started' using errcode = 'P0001';
  end if;
  if v_reg.payment_status <> 'paid' then
    raise exception 'team_not_paid' using errcode = 'P0001';
  end if;

  select * into v_div
  from public.event_divisions d
  where d.event_id = v_reg.event_id and d.division = v_reg.division
  for share;

  if found then
    v_max := v_div.max_players;
    v_coach_counts := v_div.coach_counts_toward_cap;
  end if;

  select nullif(trim(p.display_name), '')
    into v_display_name
  from public.profiles p
  where p.id = v_uid;

  if v_display_name is null then
    raise exception 'display_name_required' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.event_team_registration_members m
    where m.registration_id = v_reg.id and m.user_id = v_uid
  ) then
    raise exception 'already_on_team' using errcode = '23505';
  end if;

  if exists (
    select 1 from public.event_team_registration_members m
    where m.event_id = v_reg.event_id
      and m.division = v_reg.division
      and m.user_id = v_uid
  ) then
    raise exception 'already_in_division' using errcode = '23505';
  end if;

  select count(*) filter (where m.role = 'player')::int,
         coalesce(bool_or(m.role = 'coach'), false)
    into v_player_count, v_coach_exists
  from public.event_team_registration_members m
  where m.registration_id = v_reg.id;

  if v_role = 'coach' and v_coach_exists then
    raise exception 'coach_slot_filled' using errcode = '23505';
  end if;

  if v_coach_counts then
    v_cap_used := v_player_count + case when v_coach_exists then 1 else 0 end;
    if v_cap_used >= v_max then
      raise exception 'roster_full' using errcode = 'P0001';
    end if;
  elsif v_role = 'player' and v_player_count >= v_max then
    raise exception 'roster_full' using errcode = 'P0001';
  end if;

  insert into public.event_team_registration_members (
    registration_id, event_id, division, user_id, role
  ) values (
    v_reg.id, v_reg.event_id, v_reg.division, v_uid, v_role
  )
  returning * into v_member;

  return query select
    v_member.id,
    v_member.registration_id,
    v_member.event_id,
    v_member.division,
    v_reg.team_name,
    v_member.user_id,
    v_display_name,
    v_member.role,
    v_member.joined_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Read RPCs include division min/max, coach toggle & meets_min_players
-- ---------------------------------------------------------------------------
create or replace function public.get_my_event_team_registrations(
  p_event_id uuid
)
returns table (
  id uuid,
  event_id uuid,
  division text,
  team_name text,
  delegate_user_id uuid,
  is_delegate boolean,
  payment_status text,
  amount_ngn integer,
  payment_reference text,
  paid_at timestamptz,
  invite_token text,
  exception_note text,
  min_players integer,
  max_players integer,
  coach_counts_toward_cap boolean,
  player_count integer,
  coach_filled boolean,
  meets_min_players boolean,
  created_at timestamptz,
  updated_at timestamptz,
  members jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with visible_teams as (
    select r.*
    from public.event_team_registrations r
    where r.event_id = p_event_id
      and (
        r.delegate_user_id = (select auth.uid())
        or exists (
          select 1 from public.event_team_registration_members m
          where m.registration_id = r.id and m.user_id = (select auth.uid())
        )
      )
  )
  select
    t.id,
    t.event_id,
    t.division,
    t.team_name,
    t.delegate_user_id,
    (t.delegate_user_id = (select auth.uid())) as is_delegate,
    t.payment_status,
    t.amount_ngn,
    case when t.delegate_user_id = (select auth.uid()) then t.payment_reference else null end as payment_reference,
    t.paid_at,
    case when t.delegate_user_id = (select auth.uid()) then t.invite_token else null end as invite_token,
    case when t.delegate_user_id = (select auth.uid()) then t.exception_note else null end as exception_note,
    coalesce(d.min_players, 5) as min_players,
    coalesce(d.max_players, 10) as max_players,
    coalesce(d.coach_counts_toward_cap, false) as coach_counts_toward_cap,
    (select count(*)::int from public.event_team_registration_members m where m.registration_id = t.id and m.role = 'player') as player_count,
    exists (select 1 from public.event_team_registration_members m where m.registration_id = t.id and m.role = 'coach') as coach_filled,
    ((select count(*)::int from public.event_team_registration_members m where m.registration_id = t.id and m.role = 'player') >= coalesce(d.min_players, 5)) as meets_min_players,
    t.created_at,
    t.updated_at,
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', m.id,
            'user_id', m.user_id,
            'display_name', coalesce(nullif(trim(p.display_name), ''), 'Player'),
            'role', m.role,
            'joined_at', m.joined_at
          ) order by case when m.role = 'coach' then 0 else 1 end, m.joined_at asc
        )
        from public.event_team_registration_members m
        left join public.profiles p on p.id = m.user_id
        where m.registration_id = t.id
      ),
      '[]'::jsonb
    ) as members
  from visible_teams t
  left join public.event_divisions d
    on d.event_id = t.event_id and d.division = t.division
  order by t.created_at desc;
$$;

create or replace function public.list_event_team_registrations_for_organizer(
  p_event_id uuid,
  p_division text default null,
  p_payment_status text default null
)
returns table (
  id uuid,
  event_id uuid,
  division text,
  team_name text,
  delegate_user_id uuid,
  delegate_display_name text,
  payment_status text,
  amount_ngn integer,
  payment_reference text,
  paid_at timestamptz,
  invite_token text,
  exception_note text,
  min_players integer,
  max_players integer,
  coach_counts_toward_cap boolean,
  player_count integer,
  coach_filled boolean,
  meets_min_players boolean,
  duplicate_name_count integer,
  created_at timestamptz,
  updated_at timestamptz,
  members jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_div text := nullif(lower(trim(coalesce(p_division, ''))), '');
  v_status text := nullif(lower(trim(coalesce(p_payment_status, ''))), '');
begin
  if not public.is_service_role_caller() then
    if v_uid is null then
      raise exception 'authentication_required' using errcode = '42501';
    end if;
    if not (public.is_event_host(p_event_id) or public.is_accepted_event_organizer(p_event_id)) then
      raise exception 'organizer_required' using errcode = '42501';
    end if;
  end if;

  return query
  with counts as (
    select
      r.event_id,
      r.division,
      lower(trim(r.team_name)) as norm_name,
      count(*)::int as dup_count
    from public.event_team_registrations r
    where r.event_id = p_event_id
    group by r.event_id, r.division, lower(trim(r.team_name))
  )
  select
    r.id,
    r.event_id,
    r.division,
    r.team_name,
    r.delegate_user_id,
    coalesce(nullif(trim(dp.display_name), ''), 'Captain') as delegate_display_name,
    r.payment_status,
    r.amount_ngn,
    r.payment_reference,
    r.paid_at,
    r.invite_token,
    r.exception_note,
    coalesce(d.min_players, 5) as min_players,
    coalesce(d.max_players, 10) as max_players,
    coalesce(d.coach_counts_toward_cap, false) as coach_counts_toward_cap,
    (
      select count(*)::int from public.event_team_registration_members m
      where m.registration_id = r.id and m.role = 'player'
    ) as player_count,
    exists (
      select 1 from public.event_team_registration_members m
      where m.registration_id = r.id and m.role = 'coach'
    ) as coach_filled,
    (
      (select count(*)::int from public.event_team_registration_members m
        where m.registration_id = r.id and m.role = 'player') >= coalesce(d.min_players, 5)
    ) as meets_min_players,
    coalesce(c.dup_count, 1) as duplicate_name_count,
    r.created_at,
    r.updated_at,
    coalesce(
      (
        select jsonb_agg(
          jsonb_build_object(
            'id', m.id,
            'user_id', m.user_id,
            'display_name', coalesce(nullif(trim(mp.display_name), ''), 'Player'),
            'role', m.role,
            'joined_at', m.joined_at
          ) order by case when m.role = 'coach' then 0 else 1 end, m.joined_at asc
        )
        from public.event_team_registration_members m
        left join public.profiles mp on mp.id = m.user_id
        where m.registration_id = r.id
      ),
      '[]'::jsonb
    ) as members
  from public.event_team_registrations r
  left join public.profiles dp on dp.id = r.delegate_user_id
  left join public.event_divisions d
    on d.event_id = r.event_id and d.division = r.division
  left join counts c
    on c.event_id = r.event_id
   and c.division = r.division
   and c.norm_name = lower(trim(r.team_name))
  where r.event_id = p_event_id
    and (v_div is null or r.division = v_div)
    and (v_status is null or r.payment_status = v_status)
  order by r.created_at desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. RPC execute grants (zero anon access)
-- ---------------------------------------------------------------------------
revoke all on function public.upsert_event_division(uuid, text, integer, integer, integer, integer, boolean) from public, anon;
grant execute on function public.upsert_event_division(uuid, text, integer, integer, integer, integer, boolean) to authenticated, service_role;

revoke all on function public.get_event_team_invite_preview(text) from public, anon;
grant execute on function public.get_event_team_invite_preview(text) to authenticated, service_role;

revoke all on function public.join_event_team_by_token(text, text) from public, anon;
grant execute on function public.join_event_team_by_token(text, text) to authenticated, service_role;

revoke all on function public.get_my_event_team_registrations(uuid) from public, anon;
grant execute on function public.get_my_event_team_registrations(uuid) to authenticated, service_role;

revoke all on function public.list_event_team_registrations_for_organizer(uuid, text, text) from public, anon;
grant execute on function public.list_event_team_registrations_for_organizer(uuid, text, text) to authenticated, service_role;
