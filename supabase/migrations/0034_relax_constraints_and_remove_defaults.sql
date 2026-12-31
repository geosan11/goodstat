-- goodStat migration 0034: Relax constraints, remove silent defaults, add event config columns.
--
-- Semantics (aligned across migration, RPCs, checkout and UI):
--   * null = "not configured" (organizer must set it up; players see registration closed).
--   * 0 = free (explicitly free, valid for checkout).
--   * Positive = the configured amount.
--   * Existing row values are preserved; no row is rewritten.
-- Idempotent: safe to re-run.

-- ---------------------------------------------------------------------------
-- 1. Add new event config columns
-- ---------------------------------------------------------------------------
alter table public.events
  add column if not exists rules_text text,
  add column if not exists rules_version integer not null default 1,
  add column if not exists registration_closes_at timestamptz,
  add column if not exists roster_locks_at timestamptz;

-- ---------------------------------------------------------------------------
-- 2. Make monetary / config fields nullable (null = not configured, 0 = free)
--    Drop defaults so new rows do not silently inherit prices.
--    Existing values are preserved.
-- ---------------------------------------------------------------------------
alter table public.events
  alter column registration_fee_ngn drop default,
  alter column registration_fee_ngn drop not null,
  alter column ticket_price_reg_ngn drop default,
  alter column ticket_price_reg_ngn drop not null,
  alter column ticket_price_vip_ngn drop default,
  alter column ticket_price_vip_ngn drop not null,
  alter column ticket_price_snack_ngn drop default,
  alter column ticket_price_snack_ngn drop not null;

alter table public.event_divisions
  alter column entry_fee_ngn drop default,
  alter column entry_fee_ngn drop not null;

alter table public.event_team_registrations
  alter column amount_ngn drop default,
  alter column amount_ngn drop not null;

-- Captain email/phone were added nullable by 0033; ensure they stay optional.
alter table public.event_team_registrations
  alter column captain_email drop not null,
  alter column captain_phone drop not null;

-- ---------------------------------------------------------------------------
-- 3. Relax event prize_percent check: 0..100 (was 50/70)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'events_prize_percent_chk' and conrelid = 'public.events'::regclass
  ) then
    alter table public.events drop constraint events_prize_percent_chk;
  end if;
  alter table public.events
    add constraint events_prize_percent_chk check (prize_percent between 0 and 100);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Relax event roster limits: min 1..20, max >= min and <= 30 (was 7..10)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'events_roster_7_10_chk' and conrelid = 'public.events'::regclass
  ) then
    alter table public.events drop constraint events_roster_7_10_chk;
  end if;
  if exists (
    select 1 from pg_constraint
    where conname = 'events_roster_1_30_chk' and conrelid = 'public.events'::regclass
  ) then
    alter table public.events drop constraint events_roster_1_30_chk;
  end if;
  alter table public.events
    add constraint events_roster_1_30_chk
    check (roster_min_players between 1 and 20
           and roster_max_players between 1 and 30
           and roster_max_players >= roster_min_players);
end $$;

-- ---------------------------------------------------------------------------
-- 5. Relax max tickets per order: 1..100 (was 1..50)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'events_max_tickets_per_order_chk' and conrelid = 'public.events'::regclass
  ) then
    alter table public.events drop constraint events_max_tickets_per_order_chk;
  end if;
  alter table public.events
    add constraint events_max_tickets_per_order_chk check (max_tickets_per_order between 1 and 100);
end $$;

-- ---------------------------------------------------------------------------
-- 6. Ticket caps: allow 0 upward (drop the 100000 upper bound)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'events_ticket_cap_reg_check' and conrelid = 'public.events'::regclass
  ) then
    alter table public.events drop constraint events_ticket_cap_reg_check;
  end if;
  if exists (
    select 1 from pg_constraint
    where conname = 'events_ticket_cap_vip_check' and conrelid = 'public.events'::regclass
  ) then
    alter table public.events drop constraint events_ticket_cap_vip_check;
  end if;
  if exists (
    select 1 from pg_constraint
    where conname = 'events_ticket_cap_snack_check' and conrelid = 'public.events'::regclass
  ) then
    alter table public.events drop constraint events_ticket_cap_snack_check;
  end if;
  alter table public.events
    add constraint events_ticket_cap_reg_check check (ticket_cap_reg >= 0),
    add constraint events_ticket_cap_vip_check check (ticket_cap_vip >= 0),
    add constraint events_ticket_cap_snack_check check (ticket_cap_snack >= 0);
end $$;

-- ---------------------------------------------------------------------------
-- 7. Relax division team_cap: 2..128 (was 1..512)
--    Normalize any pre-existing cap below the new minimum so the check can be added.
-- ---------------------------------------------------------------------------
update public.event_divisions
   set team_cap = 2
 where team_cap is null or team_cap < 2;

do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'event_divisions_team_cap_check' and conrelid = 'public.event_divisions'::regclass
  ) then
    alter table public.event_divisions drop constraint event_divisions_team_cap_check;
  end if;
  alter table public.event_divisions
    add constraint event_divisions_team_cap_check check (team_cap between 2 and 128);
end $$;

-- ---------------------------------------------------------------------------
-- 8. Relax division roster limits: min 1..20, max >= min and <= 30
--    Drops 0026 (_chk, <=50) and 0031 (_roster_7_10_chk, 7..10 + coach=true)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'event_divisions_min_players_chk' and conrelid = 'public.event_divisions'::regclass
  ) then
    alter table public.event_divisions drop constraint event_divisions_min_players_chk;
  end if;
  if exists (
    select 1 from pg_constraint
    where conname = 'event_divisions_max_players_chk' and conrelid = 'public.event_divisions'::regclass
  ) then
    alter table public.event_divisions drop constraint event_divisions_max_players_chk;
  end if;
  if exists (
    select 1 from pg_constraint
    where conname = 'event_divisions_roster_7_10_chk' and conrelid = 'public.event_divisions'::regclass
  ) then
    alter table public.event_divisions drop constraint event_divisions_roster_7_10_chk;
  end if;
  if exists (
    select 1 from pg_constraint
    where conname = 'event_divisions_roster_1_30_chk' and conrelid = 'public.event_divisions'::regclass
  ) then
    alter table public.event_divisions drop constraint event_divisions_roster_1_30_chk;
  end if;
  alter table public.event_divisions
    add constraint event_divisions_roster_1_30_chk
    check (min_players between 1 and 20
           and max_players between 1 and 30
           and max_players >= min_players);
end $$;

-- ---------------------------------------------------------------------------
-- 9. Allow free ticket-order totals: total_kobo >= 0 (was > 0)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conname = 'event_ticket_orders_total_kobo_check' and conrelid = 'public.event_ticket_orders'::regclass
  ) then
    alter table public.event_ticket_orders drop constraint event_ticket_orders_total_kobo_check;
  end if;
  alter table public.event_ticket_orders
    add constraint event_ticket_orders_total_kobo_check check (total_kobo >= 0);
end $$;

-- ---------------------------------------------------------------------------
-- 10. Recreate upsert_event_division:
--     * explicit nullable entry_fee_ngn (null stays null; not coalesced to event fee)
--     * team_cap 2..128
--     * min_players 1..20, max_players >= min and <= 30
--     * coach_counts_toward_cap forced true
--     * preserves grants
-- ---------------------------------------------------------------------------
drop function if exists public.upsert_event_division(uuid, text, integer, integer);
drop function if exists public.upsert_event_division(uuid, text, integer, integer, integer, integer, boolean);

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
  if p_team_cap is null or p_team_cap < 2 or p_team_cap > 128 then
    raise exception 'invalid_team_cap' using errcode = '22023';
  end if;
  if p_min_players is null or p_min_players < 1 or p_min_players > 20 then
    raise exception 'invalid_min_players' using errcode = '22023';
  end if;
  if p_max_players is null or p_max_players < p_min_players or p_max_players > 30 then
    raise exception 'invalid_max_players' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.events e
    where e.id = p_event_id and e.deleted_at is null
  ) then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;

  insert into public.event_divisions (
    event_id, division, team_cap, entry_fee_ngn, min_players, max_players, coach_counts_toward_cap
  )
  values (
    p_event_id,
    v_div,
    p_team_cap,
    p_entry_fee_ngn,
    p_min_players,
    p_max_players,
    p_coach_counts_toward_cap
  )
  on conflict (event_id, division) do update
    set team_cap = excluded.team_cap,
        -- Preserve the existing entry fee when the organizer only edits the cap/roster
        -- (fee not re-sent). To change the fee, re-send a number (including 0 for free);
        -- a NULL fee means the division is not configured.
        entry_fee_ngn = coalesce(p_entry_fee_ngn, event_divisions.entry_fee_ngn),
        min_players = excluded.min_players,
        max_players = excluded.max_players,
        coach_counts_toward_cap = p_coach_counts_toward_cap,
        updated_at = now()
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.upsert_event_division(uuid, text, integer, integer, integer, integer, boolean) from public, anon;
grant execute on function public.upsert_event_division(uuid, text, integer, integer, integer, integer, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 11. Recreate create_event_team_registration:
--     * captain email/phone optional (null allowed; validated only when supplied)
--     * snapshots nullable division entry_fee_ngn as amount_ngn (null = unconfigured, 0 = free)
--     * preserves grants
-- ---------------------------------------------------------------------------
drop function if exists public.create_event_team_registration(uuid, text, text);
drop function if exists public.create_event_team_registration(uuid, text, text, text, text);

create or replace function public.create_event_team_registration(
  p_event_id uuid,
  p_division text,
  p_team_name text,
  p_captain_email text default null,
  p_captain_phone text default null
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
  v_email text := lower(trim(coalesce(p_captain_email, '')));
  v_phone text := regexp_replace(coalesce(p_captain_phone, ''), '[\s()-]', '', 'g');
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
  if v_email <> '' and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'captain_email_invalid' using errcode = '22023';
  end if;
  if v_phone <> '' and v_phone !~ '^(\+234|234|0)[789][01][0-9]{8}$' then
    raise exception 'captain_phone_invalid' using errcode = '22023';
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
  if v_event.registration_closes_at is not null and v_event.registration_closes_at <= now() then
    raise exception 'registration_closed' using errcode = 'P0001';
  end if;
  if v_event.roster_locks_at is not null and v_event.roster_locks_at <= now() then
    raise exception 'roster_locked' using errcode = 'P0001';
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
    event_id, division, team_name, delegate_user_id, payment_status, amount_ngn, invite_token,
    captain_email, captain_phone
  ) values (
    p_event_id, v_div, v_name, v_uid, 'pending', v_div_row.entry_fee_ngn, public.generate_team_invite_token(),
    nullif(v_email, ''), nullif(v_phone, '')
  )
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.create_event_team_registration(uuid, text, text, text, text) from public, anon;
grant execute on function public.create_event_team_registration(uuid, text, text, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 12. Recreate reserve_event_ticket_order:
--     * qty 1..100 per tier (was 1..10)
--     * allow total_kobo >= 0 so free (0) ticket orders can reserve stock
--     * preserves service_role-only grant
-- ---------------------------------------------------------------------------
create or replace function public.reserve_event_ticket_order(
  p_reference text,
  p_order_id text,
  p_event_id uuid,
  p_user_id uuid,
  p_items jsonb,
  p_total_kobo integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.events;
  v_item jsonb;
  v_tier text;
  v_qty integer;
  v_cap integer;
  v_issued integer;
  v_reserved integer;
  v_seen text[] := '{}';
  v_expires timestamptz := now() + interval '30 minutes';
begin
  if coalesce((select auth.role()), '') <> 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  if p_reference is null or char_length(trim(p_reference)) < 6 then
    raise exception 'invalid_reference' using errcode = '22023';
  end if;
  if p_order_id is null or char_length(trim(p_order_id)) < 6 then
    raise exception 'invalid_order_id' using errcode = '22023';
  end if;
  if p_total_kobo is null or p_total_kobo < 0 then
    raise exception 'invalid_total' using errcode = '22023';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;

  select * into v_event
  from public.events e
  where e.id = p_event_id
  for update;

  if not found or v_event.deleted_at is not null then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;
  if v_event.status <> 'open' or v_event.archived_at is not null then
    raise exception 'event_closed' using errcode = 'P0001';
  end if;
  if v_event.event_date <= now() then
    raise exception 'event_started' using errcode = 'P0001';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_tier := v_item ->> 'tier';
    if v_tier is null or v_tier not in ('SPECTATOR_REG', 'SPECTATOR_VIP', 'SNACK_PACK') then
      raise exception 'invalid_tier' using errcode = '22023';
    end if;
    if (v_item ->> 'qty') is null or (v_item ->> 'qty') !~ '^[0-9]+$' then
      raise exception 'invalid_qty' using errcode = '22023';
    end if;
    v_qty := (v_item ->> 'qty')::integer;
    if v_qty < 1 or v_qty > 100 then
      raise exception 'invalid_qty' using errcode = '22023';
    end if;
    if v_tier = any(v_seen) then
      raise exception 'duplicate_tier' using errcode = '22023';
    end if;
    v_seen := array_append(v_seen, v_tier);

    select count(*)::int into v_issued
    from public.tickets t
    where t.event_id = p_event_id
      and t.deleted_at is null
      and t.payment_status <> 'refunded'
      and (
        (v_tier = 'SNACK_PACK' and (t.ticket_type = 'SNACK_PACK' or t.has_snack_pack = true))
        or (v_tier <> 'SNACK_PACK' and t.ticket_type = v_tier)
      );

    select coalesce(sum((e ->> 'qty')::int), 0)::int into v_reserved
    from public.event_ticket_orders o,
         jsonb_array_elements(o.items) e
    where o.event_id = p_event_id
      and o.status = 'pending'
      and o.expires_at > now()
      and o.order_id <> p_order_id
      and (e ->> 'tier') = v_tier;

    v_cap := case v_tier
      when 'SPECTATOR_REG' then v_event.ticket_cap_reg
      when 'SPECTATOR_VIP' then v_event.ticket_cap_vip
      else v_event.ticket_cap_snack
    end;

    if v_qty + v_issued + v_reserved > v_cap then
      raise exception 'insufficient_stock:%', v_tier using errcode = 'P0001';
    end if;
  end loop;

  insert into public.event_ticket_orders (
    reference, order_id, event_id, user_id, items, total_kobo, status, expires_at
  ) values (
    trim(p_reference), trim(p_order_id), p_event_id, p_user_id, p_items, p_total_kobo, 'pending', v_expires
  )
  on conflict (reference) do nothing;

  if not found then
    raise exception 'duplicate_reference' using errcode = '23505';
  end if;

  return jsonb_build_object('ok', true, 'order_id', trim(p_order_id), 'expires_at', v_expires);
end;
$$;

-- ---------------------------------------------------------------------------
-- 13. Recreate complete_event_ticket_order:
--     * allow free (0 total) orders to complete
--     * preserves idempotent replay and service_role-only grant
-- ---------------------------------------------------------------------------
create or replace function public.complete_event_ticket_order(p_reference text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.event_ticket_orders;
  v_event public.events;
  v_item jsonb;
  v_tier text;
  v_qty integer;
  v_cap integer;
  v_issued integer;
  v_reserved integer;
begin
  if coalesce((select auth.role()), '') <> 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;

  select * into v_order
  from public.event_ticket_orders o
  where o.reference = trim(coalesce(p_reference, ''))
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'order_not_found');
  end if;
  if v_order.status = 'completed' then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;
  if v_order.status in ('failed', 'abandoned') then
    return jsonb_build_object('ok', false, 'reason', 'order_' || v_order.status);
  end if;

  select * into v_event
  from public.events e
  where e.id = v_order.event_id
  for update;

  if not found or v_event.deleted_at is not null or v_event.status <> 'open' or v_event.archived_at is not null or v_event.event_date <= now() then
    update public.event_ticket_orders set status = 'failed' where reference = v_order.reference;
    return jsonb_build_object('ok', false, 'reason', 'event_closed');
  end if;

  for v_item in select * from jsonb_array_elements(v_order.items) loop
    v_tier := v_item ->> 'tier';
    v_qty := (v_item ->> 'qty')::integer;
    if v_tier not in ('SPECTATOR_REG', 'SPECTATOR_VIP', 'SNACK_PACK') then
      update public.event_ticket_orders set status = 'failed' where reference = v_order.reference;
      return jsonb_build_object('ok', false, 'reason', 'invalid_items');
    end if;

    select count(*)::int into v_issued
    from public.tickets t
    where t.event_id = v_order.event_id
      and t.deleted_at is null
      and t.payment_status <> 'refunded'
      and (
        (v_tier = 'SNACK_PACK' and (t.ticket_type = 'SNACK_PACK' or t.has_snack_pack = true))
        or (v_tier <> 'SNACK_PACK' and t.ticket_type = v_tier)
      );

    select coalesce(sum((e ->> 'qty')::int), 0)::int into v_reserved
    from public.event_ticket_orders o,
         jsonb_array_elements(o.items) e
    where o.event_id = v_order.event_id
      and o.status = 'pending'
      and o.expires_at > now()
      and o.order_id <> v_order.order_id
      and (e ->> 'tier') = v_tier;

    v_cap := case v_tier
      when 'SPECTATOR_REG' then v_event.ticket_cap_reg
      when 'SPECTATOR_VIP' then v_event.ticket_cap_vip
      else v_event.ticket_cap_snack
    end;

    if v_qty + v_issued + v_reserved > v_cap then
      update public.event_ticket_orders set status = 'failed' where reference = v_order.reference;
      return jsonb_build_object('ok', false, 'reason', 'insufficient_stock:' || v_tier);
    end if;
  end loop;

  update public.event_ticket_orders
     set status = 'completed', completed_at = now()
   where reference = v_order.reference;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.reserve_event_ticket_order(text, text, uuid, uuid, jsonb, integer) from public, anon, authenticated;
revoke all on function public.complete_event_ticket_order(text) from public, anon, authenticated;
grant execute on function public.reserve_event_ticket_order(text, text, uuid, uuid, jsonb, integer) to service_role;
grant execute on function public.complete_event_ticket_order(text) to service_role;

-- ---------------------------------------------------------------------------
-- 14. Preserve paid amounts on confirm_event_team_payment:
--     * never overwrite an already-paid row's amount (early return kept)
--     * when confirming, snapshot the locked division fee only if the row is pending
-- ---------------------------------------------------------------------------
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

  if v_reg.payment_status = 'paid' then
    if v_reg.payment_reference = v_ref then
      return v_reg;
    end if;
    raise exception 'already_paid' using errcode = 'P0001';
  end if;

  if v_reg.payment_status = 'refunded' then
    raise exception 'registration_refunded' using errcode = 'P0001';
  end if;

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

  -- Preserve the locked amount_ngn snapshot taken at registration. Only apply
  -- p_amount_ngn when the row has no amount yet (legacy pending rows).
  update public.event_team_registrations
     set payment_status = 'paid',
         payment_reference = v_ref,
         amount_ngn = coalesce(v_reg.amount_ngn, greatest(0, coalesce(p_amount_ngn, 0))),
         paid_at = coalesce(paid_at, now()),
         updated_at = now()
   where id = v_reg.id
  returning * into v_reg;

  return v_reg;
end;
$$;

revoke all on function public.confirm_event_team_payment(uuid, text, integer) from public, anon;
grant execute on function public.confirm_event_team_payment(uuid, text, integer) to authenticated, service_role;
