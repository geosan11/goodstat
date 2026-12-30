-- goodstat 0028_multi_ticket_orders.sql
-- Multi-ticket orders for event spectator / VIP / fuel-pack passes:
--   * per-event stock caps on events (defaults: 100 REG, 50 VIP, 100 SNACK)
--   * tickets.order_id groups all passes from one checkout (for swipe/share UI)
--   * event_ticket_orders holds pending reservations (30 min TTL) + completed orders
--   * reserve_event_ticket_order / complete_event_ticket_order are service_role-only,
--     row-locked RPCs so remaining stock is validated atomically.
-- Idempotent: safe to re-run.

alter table public.events
  add column if not exists archived_at timestamptz,
  add column if not exists ticket_cap_reg integer not null default 100,
  add column if not exists ticket_cap_vip integer not null default 50,
  add column if not exists ticket_cap_snack integer not null default 100;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'events_ticket_cap_reg_check' and conrelid = 'public.events'::regclass) then
    alter table public.events add constraint events_ticket_cap_reg_check check (ticket_cap_reg >= 0 and ticket_cap_reg <= 100000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'events_ticket_cap_vip_check' and conrelid = 'public.events'::regclass) then
    alter table public.events add constraint events_ticket_cap_vip_check check (ticket_cap_vip >= 0 and ticket_cap_vip <= 100000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'events_ticket_cap_snack_check' and conrelid = 'public.events'::regclass) then
    alter table public.events add constraint events_ticket_cap_snack_check check (ticket_cap_snack >= 0 and ticket_cap_snack <= 100000);
  end if;
end $$;

alter table public.tickets add column if not exists order_id text;
create index if not exists idx_tickets_order on public.tickets(order_id);

create table if not exists public.event_ticket_orders (
  reference text primary key check (char_length(reference) between 6 and 100),
  order_id text not null unique check (char_length(order_id) between 6 and 100),
  event_id uuid not null references public.events (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  items jsonb not null,
  total_kobo integer not null check (total_kobo > 0),
  status text not null default 'pending' check (status in ('pending', 'completed', 'failed', 'abandoned')),
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists event_ticket_orders_event_status_idx
  on public.event_ticket_orders (event_id, status, expires_at);
create index if not exists event_ticket_orders_user_idx
  on public.event_ticket_orders (user_id);

alter table public.event_ticket_orders enable row level security;
revoke all on table public.event_ticket_orders from public, anon, authenticated;
grant all on table public.event_ticket_orders to service_role;

-- Atomically reserve stock for a multi-ticket order. Locks the event row, counts
-- issued tickets + other non-expired pending reservations per tier, and rejects
-- over-selling. Per-order limit: 1..10 per tier, max 3 tiers.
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
  if p_total_kobo is null or p_total_kobo <= 0 then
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
    if v_qty < 1 or v_qty > 10 then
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

-- Confirm a paid order at webhook/verify time. Re-checks stock under row locks,
-- idempotent for replays (status completed -> ok duplicate true).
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
