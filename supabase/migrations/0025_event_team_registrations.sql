-- goodStat migration 0025: Open-event delegate team registrations.
-- Simplified delegate/manager model (online & server-authoritative; no Dexie migration needed):
--   * Separate from pickup teams (teams/team_members/team_invites stay owner-only and untouched).
--   * The team creator is delegate_user_id (manager) and is NOT auto-added to the roster.
--   * Removing yourself from the roster never removes delegate_user_id rights.
--   * No manual approval wait: payment confirmation + open division cap confirms a team.
--   * Join validation is atomic & server-side: open event, before event starts, paid team,
--     slot available (10 players max, 1 coach max), user has a display_name on their profile,
--     and user is not already on another team in the same (event_id, division).
--   * Invite tokens and private roster rows are never exposed via broad public SELECT policies.
--   * Clients can never mark their own team as paid or bypass caps via direct table writes.
-- Idempotent so it can be re-run safely in Supabase SQL Editor or CI.

-- ---------------------------------------------------------------------------
-- 1. event_divisions (server-authoritative team caps per event & division)
-- ---------------------------------------------------------------------------
create table if not exists public.event_divisions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  division text not null check (char_length(trim(division)) between 1 and 40 and division = lower(trim(division))),
  team_cap integer not null check (team_cap between 1 and 512),
  entry_fee_ngn integer not null default 0 check (entry_fee_ngn >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_divisions_event_division_uq unique (event_id, division)
);

create index if not exists event_divisions_event_idx
  on public.event_divisions (event_id, division);

drop trigger if exists event_divisions_set_updated_at on public.event_divisions;
create trigger event_divisions_set_updated_at before update on public.event_divisions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. event_team_registrations
-- ---------------------------------------------------------------------------
create or replace function public.generate_team_invite_token()
returns text
language sql
volatile
set search_path = ''
as $$
  -- 2 x UUIDv4 (CSPRNG) -> 64 hex characters (~244 bits entropy), zero extension dependency.
  select replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
$$;

revoke all on function public.generate_team_invite_token() from public, anon, authenticated;
grant execute on function public.generate_team_invite_token() to service_role;

create table if not exists public.event_team_registrations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  division text not null check (char_length(trim(division)) between 1 and 40 and division = lower(trim(division))),
  team_name text not null check (char_length(trim(team_name)) between 1 and 80),
  delegate_user_id uuid not null references public.profiles (id) on delete cascade,
  payment_status text not null default 'pending' check (payment_status in ('pending', 'paid', 'refunded')),
  amount_ngn integer not null default 0 check (amount_ngn >= 0),
  payment_reference text check (payment_reference is null or char_length(trim(payment_reference)) between 1 and 120),
  paid_at timestamptz,
  invite_token text not null default public.generate_team_invite_token()
    check (char_length(invite_token) between 32 and 128),
  invite_token_rotated_at timestamptz,
  exception_note text check (exception_note is null or char_length(exception_note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_team_registrations_invite_token_uq unique (invite_token)
);

-- Unique payment reference when present (multiple pending NULL rows allowed).
create unique index if not exists event_team_registrations_payment_ref_uq
  on public.event_team_registrations (payment_reference)
  where payment_reference is not null;

-- Fast organizer lookup by event, division, and payment status.
create index if not exists event_team_registrations_org_lookup_idx
  on public.event_team_registrations (event_id, division, payment_status);

create index if not exists event_team_registrations_delegate_idx
  on public.event_team_registrations (delegate_user_id, event_id);

-- Fast duplicate team name detection inside an event & division (organizer exception handling).
create index if not exists event_team_registrations_name_lookup_idx
  on public.event_team_registrations (event_id, division, lower(trim(team_name)));

drop trigger if exists event_team_registrations_set_updated_at on public.event_team_registrations;
create trigger event_team_registrations_set_updated_at before update on public.event_team_registrations
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. event_team_registration_members
-- ---------------------------------------------------------------------------
create table if not exists public.event_team_registration_members (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.event_team_registrations (id) on delete cascade,
  event_id uuid not null references public.events (id) on delete cascade,
  division text not null check (char_length(trim(division)) between 1 and 40 and division = lower(trim(division))),
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null check (role in ('player', 'coach')),
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_team_reg_members_reg_user_uq unique (registration_id, user_id),
  constraint event_team_reg_members_event_div_user_uq unique (event_id, division, user_id)
);

-- Server-side one-coach rule per team registration.
create unique index if not exists event_team_reg_members_one_coach_uq
  on public.event_team_registration_members (registration_id)
  where role = 'coach';

create index if not exists event_team_reg_members_reg_role_idx
  on public.event_team_registration_members (registration_id, role);

create index if not exists event_team_reg_members_user_idx
  on public.event_team_registration_members (user_id, event_id);

drop trigger if exists event_team_reg_members_set_updated_at on public.event_team_registration_members;
create trigger event_team_reg_members_set_updated_at before update on public.event_team_registration_members
  for each row execute function public.set_updated_at();

-- Keep denormalized (event_id, division) in sync with the parent registration row
-- so event_team_reg_members_event_div_user_uq can never be drifted out of sync.
create or replace function public.sync_team_reg_member_scope()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_id uuid;
  v_division text;
begin
  select r.event_id, r.division
    into v_event_id, v_division
  from public.event_team_registrations r
  where r.id = new.registration_id;

  if not found then
    raise exception 'registration_not_found' using errcode = 'P0002';
  end if;

  new.event_id := v_event_id;
  new.division := v_division;
  return new;
end;
$$;

revoke all on function public.sync_team_reg_member_scope() from public, anon, authenticated;

drop trigger if exists event_team_reg_members_sync_scope on public.event_team_registration_members;
create trigger event_team_reg_members_sync_scope
  before insert or update of registration_id, event_id, division
  on public.event_team_registration_members
  for each row execute function public.sync_team_reg_member_scope();

-- ---------------------------------------------------------------------------
-- 4. Helper predicates (security definer, fixed empty search_path)
-- ---------------------------------------------------------------------------
create or replace function public.is_team_registration_delegate(p_registration_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.event_team_registrations r
    where r.id = p_registration_id
      and r.delegate_user_id = (select auth.uid())
  );
$$;

create or replace function public.is_service_role_caller()
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), '') = 'service_role'
      or (
        nullif(current_setting('request.jwt.claim.role', true), '') is null
        and (select auth.uid()) is null
        and session_user in ('service_role', 'postgres')
      );
$$;

revoke all on function public.is_team_registration_delegate(uuid) from public, anon;
revoke all on function public.is_service_role_caller() from public, anon;
grant execute on function public.is_team_registration_delegate(uuid) to authenticated, service_role;
grant execute on function public.is_service_role_caller() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. RLS & least-privilege table grants
--    Zero anon access. Zero direct client INSERT/UPDATE/DELETE grants so all
--    mutations must pass through transactional server-authoritative RPCs.
-- ---------------------------------------------------------------------------
alter table public.event_divisions enable row level security;
alter table public.event_team_registrations enable row level security;
alter table public.event_team_registration_members enable row level security;

revoke all on public.event_divisions from public, anon, authenticated;
grant select on public.event_divisions to authenticated;
grant all on public.event_divisions to service_role;

revoke all on public.event_team_registrations from public, anon, authenticated;
grant select on public.event_team_registrations to authenticated;
grant all on public.event_team_registrations to service_role;

revoke all on public.event_team_registration_members from public, anon, authenticated;
grant select on public.event_team_registration_members to authenticated;
grant all on public.event_team_registration_members to service_role;

-- Divisions: visible to authenticated users on open events, or host/accepted organizers.
drop policy if exists event_divisions_select on public.event_divisions;
create policy event_divisions_select on public.event_divisions
  for select to authenticated
  using (
    public.is_event_open(event_id)
    or public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
  );

-- Team registrations: delegate, host, or accepted co-organizer ONLY (protects invite_token).
drop policy if exists event_team_registrations_select on public.event_team_registrations;
create policy event_team_registrations_select on public.event_team_registrations
  for select to authenticated
  using (
    delegate_user_id = (select auth.uid())
    or public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
  );

-- Roster members: self, team delegate, event host, or accepted co-organizer ONLY.
drop policy if exists event_team_reg_members_select on public.event_team_registration_members;
create policy event_team_reg_members_select on public.event_team_registration_members
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_team_registration_delegate(registration_id)
    or public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
  );

-- ---------------------------------------------------------------------------
-- 6. Transactional RPCs
-- ---------------------------------------------------------------------------

-- 6a. Host / accepted organizer configures a division cap & optional entry fee.
create or replace function public.upsert_event_division(
  p_event_id uuid,
  p_division text,
  p_team_cap integer,
  p_entry_fee_ngn integer default null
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

  select e.registration_fee_ngn into v_event_fee
  from public.events e
  where e.id = p_event_id and e.deleted_at is null;

  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;

  insert into public.event_divisions (event_id, division, team_cap, entry_fee_ngn)
  values (
    p_event_id,
    v_div,
    p_team_cap,
    greatest(0, coalesce(p_entry_fee_ngn, v_event_fee, 0))
  )
  on conflict (event_id, division) do update
    set team_cap = excluded.team_cap,
        entry_fee_ngn = coalesce(p_entry_fee_ngn, public.event_divisions.entry_fee_ngn),
        updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

-- 6b. Create a pending event team registration (delegate NOT auto-added to roster).
--     Locks the division row and checks division cap before registration/checkout.
create or replace function public.create_event_team_registration(
  p_event_id uuid,
  p_division text,
  p_team_name text
)
returns public.event_team_registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_div text := lower(trim(coalesce(p_division, '')));
  v_name text := trim(coalesce(p_team_name, ''));
  v_event public.events;
  v_div_row public.event_divisions;
  v_paid_count integer;
  v_row public.event_team_registrations;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if char_length(v_div) < 1 or char_length(v_div) > 40 then
    raise exception 'invalid_division' using errcode = '22023';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 80 then
    raise exception 'invalid_team_name' using errcode = '22023';
  end if;

  select * into v_event
  from public.events e
  where e.id = p_event_id and e.deleted_at is null;

  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;
  if v_event.status <> 'open' then
    raise exception 'event_closed' using errcode = 'P0001';
  end if;
  if v_event.event_date <= now() then
    raise exception 'event_started' using errcode = 'P0001';
  end if;

  -- Lock division row to serialize cap checks across concurrent registrations/payments.
  select * into v_div_row
  from public.event_divisions d
  where d.event_id = p_event_id and d.division = v_div
  for update;

  if not found then
    raise exception 'division_not_found' using errcode = 'P0002';
  end if;

  select count(*)::int into v_paid_count
  from public.event_team_registrations r
  where r.event_id = p_event_id
    and r.division = v_div
    and r.payment_status = 'paid';

  if v_paid_count >= v_div_row.team_cap then
    raise exception 'division_full' using errcode = 'P0001';
  end if;

  insert into public.event_team_registrations (
    event_id, division, team_name, delegate_user_id, payment_status, amount_ngn, invite_token
  ) values (
    p_event_id, v_div, v_name, v_uid, 'pending', v_div_row.entry_fee_ngn, public.generate_team_invite_token()
  )
  returning * into v_row;

  return v_row;
end;
$$;

-- 6c. Server-side check immediately before initiating Paystack checkout.
create or replace function public.check_event_team_checkout_eligibility(
  p_registration_id uuid
)
returns table (
  eligible boolean,
  block_reason text,
  event_id uuid,
  division text,
  amount_ngn integer,
  paid_count integer,
  team_cap integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_reg public.event_team_registrations;
  v_event public.events;
  v_div_row public.event_divisions;
  v_paid_count integer := 0;
begin
  select * into v_reg
  from public.event_team_registrations r
  where r.id = p_registration_id;

  if not found then
    raise exception 'registration_not_found' using errcode = 'P0002';
  end if;

  if not public.is_service_role_caller() then
    if v_uid is null then
      raise exception 'authentication_required' using errcode = '42501';
    end if;
    if v_reg.delegate_user_id <> v_uid
       and not public.is_event_host(v_reg.event_id)
       and not public.is_accepted_event_organizer(v_reg.event_id) then
      raise exception 'not_authorized' using errcode = '42501';
    end if;
  end if;

  select * into v_event
  from public.events e
  where e.id = v_reg.event_id and e.deleted_at is null;

  select * into v_div_row
  from public.event_divisions d
  where d.event_id = v_reg.event_id and d.division = v_reg.division
  for update;

  select count(*)::int into v_paid_count
  from public.event_team_registrations r
  where r.event_id = v_reg.event_id
    and r.division = v_reg.division
    and r.payment_status = 'paid';

  if v_event.id is null or v_event.status <> 'open' then
    return query select false, 'event_closed', v_reg.event_id, v_reg.division, v_reg.amount_ngn, v_paid_count, coalesce(v_div_row.team_cap, 0);
    return;
  end if;
  if v_event.event_date <= now() then
    return query select false, 'event_started', v_reg.event_id, v_reg.division, v_reg.amount_ngn, v_paid_count, coalesce(v_div_row.team_cap, 0);
    return;
  end if;
  if v_reg.payment_status = 'paid' then
    return query select false, 'already_paid', v_reg.event_id, v_reg.division, v_reg.amount_ngn, v_paid_count, coalesce(v_div_row.team_cap, 0);
    return;
  end if;
  if v_reg.payment_status = 'refunded' then
    return query select false, 'registration_refunded', v_reg.event_id, v_reg.division, v_reg.amount_ngn, v_paid_count, coalesce(v_div_row.team_cap, 0);
    return;
  end if;
  if v_div_row.id is null then
    return query select false, 'division_not_found', v_reg.event_id, v_reg.division, v_reg.amount_ngn, v_paid_count, 0;
    return;
  end if;
  if v_paid_count >= v_div_row.team_cap then
    return query select false, 'division_full', v_reg.event_id, v_reg.division, v_reg.amount_ngn, v_paid_count, v_div_row.team_cap;
    return;
  end if;

  return query select true, null::text, v_reg.event_id, v_reg.division, v_reg.amount_ngn, v_paid_count, v_div_row.team_cap;
end;
$$;

-- 6d. Confirm payment (server/service_role or organizer exception handling ONLY).
--     A delegate/client can NEVER mark its own team as paid.
--     Re-checks division cap under a row lock to prevent overselling.
create or replace function public.confirm_event_team_payment(
  p_registration_id uuid,
  p_payment_reference text,
  p_amount_ngn integer default null
)
returns public.event_team_registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_is_service boolean := public.is_service_role_caller();
  v_ref text := trim(coalesce(p_payment_reference, ''));
  v_reg public.event_team_registrations;
  v_div_row public.event_divisions;
  v_paid_count integer;
begin
  if char_length(v_ref) < 1 or char_length(v_ref) > 120 then
    raise exception 'invalid_payment_reference' using errcode = '22023';
  end if;

  -- Lock registration first, check permissions strictly.
  select * into v_reg
  from public.event_team_registrations r
  where r.id = p_registration_id
  for update;

  if not found then
    raise exception 'registration_not_found' using errcode = 'P0002';
  end if;

  if not v_is_service then
    if v_uid is null then
      raise exception 'authentication_required' using errcode = '42501';
    end if;
    if v_reg.delegate_user_id = v_uid then
      raise exception 'cannot_self_confirm_payment' using errcode = '42501';
    end if;
    if not (public.is_event_host(v_reg.event_id) or public.is_accepted_event_organizer(v_reg.event_id)) then
      raise exception 'payment_confirmation_forbidden' using errcode = '42501';
    end if;
  end if;

  -- Idempotent replay when already paid with the exact same reference.
  if v_reg.payment_status = 'paid' then
    if v_reg.payment_reference = v_ref then
      return v_reg;
    end if;
    raise exception 'already_paid' using errcode = 'P0001';
  end if;

  if v_reg.payment_status = 'refunded' then
    raise exception 'registration_refunded' using errcode = 'P0001';
  end if;

  -- Lock division row and re-check division cap on confirmation.
  select * into v_div_row
  from public.event_divisions d
  where d.event_id = v_reg.event_id and d.division = v_reg.division
  for update;

  if not found then
    raise exception 'division_not_found' using errcode = 'P0002';
  end if;

  select count(*)::int into v_paid_count
  from public.event_team_registrations r
  where r.event_id = v_reg.event_id
    and r.division = v_reg.division
    and r.payment_status = 'paid';

  if v_paid_count >= v_div_row.team_cap then
    raise exception 'division_full' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.event_team_registrations r
    where r.payment_reference = v_ref and r.id <> v_reg.id
  ) then
    raise exception 'duplicate_payment_reference' using errcode = '23505';
  end if;

  update public.event_team_registrations
     set payment_status = 'paid',
         payment_reference = v_ref,
         amount_ngn = coalesce(greatest(0, p_amount_ngn), amount_ngn),
         paid_at = coalesce(paid_at, now()),
         updated_at = now()
   where id = v_reg.id
  returning * into v_reg;

  return v_reg;
end;
$$;

-- 6e. Preview a team invite by exact unguessable token (authenticated only).
--     Returns minimal non-private metadata; never exposes other roster members' info.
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
  coach_filled boolean,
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
  v_player_count integer := 0;
  v_coach_filled boolean := false;
  v_display_name text;
  v_has_name boolean := false;
  v_on_this boolean := false;
  v_in_div boolean := false;
  v_can_join boolean := true;
  v_reason text := null;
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

  select count(*) filter (where m.role = 'player')::int,
         coalesce(bool_or(m.role = 'coach'), false)
    into v_player_count, v_coach_filled
  from public.event_team_registration_members m
  where m.registration_id = v_reg.id;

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
  elsif v_player_count >= 10 and v_coach_filled then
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
    10,
    v_coach_filled,
    v_can_join,
    v_reason,
    v_has_name,
    v_display_name,
    v_on_this,
    v_in_div,
    (v_reg.delegate_user_id = v_uid);
end;
$$;

-- 6f. Accept an invite from the caller's own signed-in account.
--     No name parameter: always uses the caller's own profiles.display_name.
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
  v_display_name text;
  v_player_count integer := 0;
  v_coach_exists boolean := false;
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

  -- Lock parent registration row to serialize 10-player cap & 1-coach rule.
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
  if v_role = 'player' and v_player_count >= 10 then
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

-- 6g. Leave your own roster slot before event starts.
--     Never removes delegate_user_id rights if the caller is also the team captain/delegate.
create or replace function public.leave_event_team_roster(
  p_registration_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_reg public.event_team_registrations;
  v_event public.events;
  v_deleted integer := 0;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;

  select * into v_reg
  from public.event_team_registrations r
  where r.id = p_registration_id;

  if not found then
    raise exception 'registration_not_found' using errcode = 'P0002';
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

  delete from public.event_team_registration_members m
  where m.registration_id = p_registration_id
    and m.user_id = v_uid;

  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

-- 6h. Captain (delegate) or organizer removes a joined player/coach before event starts.
--     Removal frees the slot immediately and never alters delegate_user_id.
create or replace function public.remove_event_team_member(
  p_registration_id uuid,
  p_member_user_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_reg public.event_team_registrations;
  v_event public.events;
  v_deleted integer := 0;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;

  select * into v_reg
  from public.event_team_registrations r
  where r.id = p_registration_id;

  if not found then
    raise exception 'registration_not_found' using errcode = 'P0002';
  end if;

  if v_reg.delegate_user_id <> v_uid
     and not public.is_event_host(v_reg.event_id)
     and not public.is_accepted_event_organizer(v_reg.event_id) then
    raise exception 'not_authorized' using errcode = '42501';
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

  delete from public.event_team_registration_members m
  where m.registration_id = p_registration_id
    and m.user_id = p_member_user_id;

  get diagnostics v_deleted = row_count;
  return v_deleted > 0;
end;
$$;

-- 6i. Captain (delegate) or organizer renames team before event starts.
create or replace function public.rename_event_team(
  p_registration_id uuid,
  p_team_name text
)
returns public.event_team_registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_name text := trim(coalesce(p_team_name, ''));
  v_reg public.event_team_registrations;
  v_event public.events;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 80 then
    raise exception 'invalid_team_name' using errcode = '22023';
  end if;

  select * into v_reg
  from public.event_team_registrations r
  where r.id = p_registration_id
  for update;

  if not found then
    raise exception 'registration_not_found' using errcode = 'P0002';
  end if;

  if v_reg.delegate_user_id <> v_uid
     and not public.is_event_host(v_reg.event_id)
     and not public.is_accepted_event_organizer(v_reg.event_id) then
    raise exception 'not_authorized' using errcode = '42501';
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

  update public.event_team_registrations
     set team_name = v_name,
         updated_at = now()
   where id = v_reg.id
  returning * into v_reg;

  return v_reg;
end;
$$;

-- 6j. Change division ONLY before payment (and before event starts).
create or replace function public.change_event_team_division(
  p_registration_id uuid,
  p_division text
)
returns public.event_team_registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_div text := lower(trim(coalesce(p_division, '')));
  v_reg public.event_team_registrations;
  v_event public.events;
  v_div_row public.event_divisions;
  v_paid_count integer;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if char_length(v_div) < 1 or char_length(v_div) > 40 then
    raise exception 'invalid_division' using errcode = '22023';
  end if;

  select * into v_reg
  from public.event_team_registrations r
  where r.id = p_registration_id
  for update;

  if not found then
    raise exception 'registration_not_found' using errcode = 'P0002';
  end if;

  if v_reg.delegate_user_id <> v_uid then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if v_reg.payment_status = 'paid' then
    raise exception 'division_locked_after_payment' using errcode = 'P0001';
  end if;
  if v_reg.payment_status = 'refunded' then
    raise exception 'registration_refunded' using errcode = 'P0001';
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

  select * into v_div_row
  from public.event_divisions d
  where d.event_id = v_reg.event_id and d.division = v_div
  for update;

  if not found then
    raise exception 'division_not_found' using errcode = 'P0002';
  end if;

  select count(*)::int into v_paid_count
  from public.event_team_registrations r
  where r.event_id = v_reg.event_id
    and r.division = v_div
    and r.payment_status = 'paid';

  if v_paid_count >= v_div_row.team_cap then
    raise exception 'division_full' using errcode = 'P0001';
  end if;

  update public.event_team_registrations
     set division = v_div,
         amount_ngn = v_div_row.entry_fee_ngn,
         updated_at = now()
   where id = v_reg.id
  returning * into v_reg;

  return v_reg;
end;
$$;

-- 6k. Captain (delegate) or organizer regenerates the invite token. Old token is invalidated immediately.
create or replace function public.regenerate_event_team_invite_token(
  p_registration_id uuid
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_reg public.event_team_registrations;
  v_new_token text;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;

  select * into v_reg
  from public.event_team_registrations r
  where r.id = p_registration_id
  for update;

  if not found then
    raise exception 'registration_not_found' using errcode = 'P0002';
  end if;

  if v_reg.delegate_user_id <> v_uid
     and not public.is_event_host(v_reg.event_id)
     and not public.is_accepted_event_organizer(v_reg.event_id) then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  v_new_token := public.generate_team_invite_token();
  update public.event_team_registrations
     set invite_token = v_new_token,
         invite_token_rotated_at = now(),
         updated_at = now()
   where id = v_reg.id;

  return v_new_token;
end;
$$;

-- 6l. Returns the caller's delegated or joined teams for an event (hides invite_token & payment_reference from non-delegates).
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
  order by t.created_at desc;
$$;

-- 6m. Organizer exception lookup (fast-filtered by event, division, payment_status).
--     Flags duplicate team names within the same event & division.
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
  player_count integer,
  coach_filled boolean,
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
    (
      select count(*)::int from public.event_team_registration_members m
      where m.registration_id = r.id and m.role = 'player'
    ) as player_count,
    exists (
      select 1 from public.event_team_registration_members m
      where m.registration_id = r.id and m.role = 'coach'
    ) as coach_filled,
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

-- 6n. Organizer records an exception note (duplicate name, payment dispute, roster conflict).
create or replace function public.set_event_team_exception_note(
  p_registration_id uuid,
  p_note text
)
returns public.event_team_registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_reg public.event_team_registrations;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'exception_note_too_long' using errcode = '22023';
  end if;

  select * into v_reg
  from public.event_team_registrations r
  where r.id = p_registration_id
  for update;

  if not found then
    raise exception 'registration_not_found' using errcode = 'P0002';
  end if;

  if not public.is_service_role_caller() then
    if v_uid is null then
      raise exception 'authentication_required' using errcode = '42501';
    end if;
    if not (public.is_event_host(v_reg.event_id) or public.is_accepted_event_organizer(v_reg.event_id)) then
      raise exception 'organizer_required' using errcode = '42501';
    end if;
  end if;

  update public.event_team_registrations
     set exception_note = v_note,
         updated_at = now()
   where id = v_reg.id
  returning * into v_reg;

  return v_reg;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. RPC execute grants (zero anon access)
-- ---------------------------------------------------------------------------
revoke all on function public.upsert_event_division(uuid, text, integer, integer) from public, anon;
grant execute on function public.upsert_event_division(uuid, text, integer, integer) to authenticated, service_role;

revoke all on function public.create_event_team_registration(uuid, text, text) from public, anon;
grant execute on function public.create_event_team_registration(uuid, text, text) to authenticated, service_role;

revoke all on function public.check_event_team_checkout_eligibility(uuid) from public, anon;
grant execute on function public.check_event_team_checkout_eligibility(uuid) to authenticated, service_role;

revoke all on function public.confirm_event_team_payment(uuid, text, integer) from public, anon;
grant execute on function public.confirm_event_team_payment(uuid, text, integer) to authenticated, service_role;

revoke all on function public.get_event_team_invite_preview(text) from public, anon;
grant execute on function public.get_event_team_invite_preview(text) to authenticated, service_role;

revoke all on function public.join_event_team_by_token(text, text) from public, anon;
grant execute on function public.join_event_team_by_token(text, text) to authenticated, service_role;

revoke all on function public.leave_event_team_roster(uuid) from public, anon;
grant execute on function public.leave_event_team_roster(uuid) to authenticated, service_role;

revoke all on function public.remove_event_team_member(uuid, uuid) from public, anon;
grant execute on function public.remove_event_team_member(uuid, uuid) to authenticated, service_role;

revoke all on function public.rename_event_team(uuid, text) from public, anon;
grant execute on function public.rename_event_team(uuid, text) to authenticated, service_role;

revoke all on function public.change_event_team_division(uuid, text) from public, anon;
grant execute on function public.change_event_team_division(uuid, text) to authenticated, service_role;

revoke all on function public.regenerate_event_team_invite_token(uuid) from public, anon;
grant execute on function public.regenerate_event_team_invite_token(uuid) to authenticated, service_role;

revoke all on function public.get_my_event_team_registrations(uuid) from public, anon;
grant execute on function public.get_my_event_team_registrations(uuid) to authenticated, service_role;

revoke all on function public.list_event_team_registrations_for_organizer(uuid, text, text) from public, anon;
grant execute on function public.list_event_team_registrations_for_organizer(uuid, text, text) to authenticated, service_role;

revoke all on function public.set_event_team_exception_note(uuid, text) from public, anon;
grant execute on function public.set_event_team_exception_note(uuid, text) to authenticated, service_role;
