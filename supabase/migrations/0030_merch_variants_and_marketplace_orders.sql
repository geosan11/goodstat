-- goodstat 0030_merch_variants_and_marketplace_orders.sql
-- Merch / food storefront support:
--   * marketplace_listings catalog_category ('food' | 'merch'), fulfillment_mode
--     ('instant_pickup' | 'preorder') and variants jsonb ([{ id, label, size?, colorway?, stock }])
--   * marketplace_orders: one order per Paystack checkout with variant/qty/pricing + pickup status
--   * reserve_marketplace_order / complete_marketplace_order / redeem_marketplace_order RPCs
--   * paystack_checkouts accepts product = 'marketplace_order'
-- Idempotent: safe to re-run.

alter table public.marketplace_listings
  add column if not exists catalog_category text,
  add column if not exists fulfillment_mode text not null default 'instant_pickup',
  add column if not exists variants jsonb not null default '[]'::jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'marketplace_listings_catalog_category_check' and conrelid = 'public.marketplace_listings'::regclass) then
    alter table public.marketplace_listings add constraint marketplace_listings_catalog_category_check
      check (catalog_category is null or catalog_category in ('food', 'merch'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'marketplace_listings_fulfillment_mode_check' and conrelid = 'public.marketplace_listings'::regclass) then
    alter table public.marketplace_listings add constraint marketplace_listings_fulfillment_mode_check
      check (fulfillment_mode in ('instant_pickup', 'preorder'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'marketplace_listings_variants_array_check' and conrelid = 'public.marketplace_listings'::regclass) then
    alter table public.marketplace_listings add constraint marketplace_listings_variants_array_check
      check (jsonb_typeof(variants) = 'array');
  end if;
end $$;

create table if not exists public.marketplace_orders (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique check (char_length(reference) between 6 and 100),
  listing_id uuid not null references public.marketplace_listings (id) on delete restrict,
  seller_user_id uuid not null references auth.users (id) on delete cascade,
  buyer_user_id uuid not null references auth.users (id) on delete cascade,
  buyer_name text check (buyer_name is null or char_length(buyer_name) <= 80),
  variant_id text check (variant_id is null or char_length(variant_id) <= 80),
  variant_label text check (variant_label is null or char_length(variant_label) <= 120),
  qty integer not null check (qty between 1 and 20),
  unit_price_ngn integer not null check (unit_price_ngn > 0),
  total_kobo integer not null check (total_kobo > 0),
  fulfillment_mode text not null default 'instant_pickup' check (fulfillment_mode in ('instant_pickup', 'preorder')),
  status text not null default 'pending' check (status in ('pending', 'paid', 'picked_up', 'cancelled', 'refunded')),
  event_id uuid references public.events (id) on delete set null,
  items jsonb not null default '[]'::jsonb,
  pickup_note text check (pickup_note is null or char_length(pickup_note) <= 300),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  picked_up_at timestamptz,
  picked_up_by uuid references auth.users (id) on delete set null
);

alter table public.marketplace_orders
  add column if not exists event_id uuid references public.events (id) on delete set null,
  add column if not exists items jsonb not null default '[]'::jsonb,
  add column if not exists pickup_note text;

do $$
begin
  if exists (select 1 from pg_constraint where conname = 'marketplace_orders_qty_check' and conrelid = 'public.marketplace_orders'::regclass) then
    alter table public.marketplace_orders drop constraint marketplace_orders_qty_check;
  end if;
  alter table public.marketplace_orders add constraint marketplace_orders_qty_check check (qty between 1 and 50);
end $$;

create index if not exists marketplace_orders_seller_idx on public.marketplace_orders (seller_user_id, status, created_at desc);
create index if not exists marketplace_orders_buyer_idx on public.marketplace_orders (buyer_user_id, created_at desc);
create index if not exists marketplace_orders_listing_idx on public.marketplace_orders (listing_id);

alter table public.marketplace_orders enable row level security;
revoke all on table public.marketplace_orders from public, anon, authenticated;
grant select on table public.marketplace_orders to authenticated;
grant all on table public.marketplace_orders to service_role;

drop policy if exists marketplace_orders_select_participants on public.marketplace_orders;
create policy marketplace_orders_select_participants on public.marketplace_orders for select to authenticated
  using (buyer_user_id = (select auth.uid()) or seller_user_id = (select auth.uid()));

-- Allow marketplace checkouts in paystack_checkouts (product check from migration 0027).
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'paystack_checkouts_product_check' and conrelid = 'public.paystack_checkouts'::regclass) then
    alter table public.paystack_checkouts drop constraint paystack_checkouts_product_check;
  end if;
  alter table public.paystack_checkouts add constraint paystack_checkouts_product_check
    check (product in ('subscription', 'event_ticket', 'event_team_registration', 'marketplace_order'));
end $$;

-- Atomic stock validation + reservation for a marketplace order. Locks the listing row,
-- checks the selected variant (or listing quantity), decrements stock and records a
-- pending order using the DB listing price (never a client amount).
create or replace function public.reserve_marketplace_order(
  p_reference text,
  p_listing_id uuid,
  p_buyer_user_id uuid,
  p_variant_id text,
  p_qty integer,
  p_buyer_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing public.marketplace_listings;
  v_elem jsonb;
  v_variant jsonb;
  v_stock integer;
  v_new_variants jsonb := '[]'::jsonb;
  v_new_qty integer := 0;
  v_variant_label text := null;
  v_order public.marketplace_orders;
begin
  if coalesce((select auth.role()), '') <> 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  if p_reference is null or char_length(trim(p_reference)) < 6 then
    raise exception 'invalid_reference' using errcode = '22023';
  end if;
  if p_qty is null or p_qty < 1 or p_qty > 20 then
    raise exception 'invalid_qty' using errcode = '22023';
  end if;

  select * into v_listing
  from public.marketplace_listings l
  where l.id = p_listing_id
  for update;

  if not found or v_listing.deleted_at is not null or v_listing.status <> 'active' or v_listing.price_ngn <= 0 then
    return jsonb_build_object('ok', false, 'error', 'item_unavailable');
  end if;

  if jsonb_typeof(v_listing.variants) = 'array' and jsonb_array_length(v_listing.variants) > 0 then
    if p_variant_id is null or trim(p_variant_id) = '' then
      return jsonb_build_object('ok', false, 'error', 'variant_required');
    end if;
    select e into v_variant
    from jsonb_array_elements(v_listing.variants) e
    where e ->> 'id' = p_variant_id
    limit 1;
    if v_variant is null then
      return jsonb_build_object('ok', false, 'error', 'variant_not_found');
    end if;
    v_stock := coalesce((v_variant ->> 'stock')::integer, 0);
    if v_stock < p_qty then
      return jsonb_build_object('ok', false, 'error', 'insufficient_stock');
    end if;
    v_variant_label := coalesce(nullif(v_variant ->> 'label', ''), nullif(v_variant ->> 'size', ''), p_variant_id);
    for v_elem in select * from jsonb_array_elements(v_listing.variants) loop
      if (v_elem ->> 'id') = p_variant_id then
        v_elem := jsonb_set(v_elem, '{stock}', to_jsonb(greatest(0, coalesce((v_elem ->> 'stock')::integer, 0) - p_qty)));
      end if;
      v_new_variants := v_new_variants || jsonb_build_array(v_elem);
      v_new_qty := v_new_qty + greatest(0, coalesce((v_elem ->> 'stock')::integer, 0));
    end loop;
    update public.marketplace_listings
       set variants = v_new_variants,
           quantity = v_new_qty,
           status = case when v_new_qty = 0 then 'sold' else 'active' end,
           updated_at = now()
     where id = p_listing_id;
  else
    if coalesce(v_listing.quantity, 1) < p_qty then
      return jsonb_build_object('ok', false, 'error', 'insufficient_stock');
    end if;
    v_new_qty := greatest(0, coalesce(v_listing.quantity, 1) - p_qty);
    update public.marketplace_listings
       set quantity = v_new_qty,
           status = case when v_new_qty = 0 then 'sold' else 'active' end,
           updated_at = now()
     where id = p_listing_id;
  end if;

  insert into public.marketplace_orders (
    reference, listing_id, seller_user_id, buyer_user_id, buyer_name,
    variant_id, variant_label, qty, unit_price_ngn, total_kobo, fulfillment_mode, status
  ) values (
    trim(p_reference), p_listing_id, v_listing.seller_user_id, p_buyer_user_id, nullif(trim(coalesce(p_buyer_name, '')), ''),
    case when v_variant_label is not null then p_variant_id else null end,
    v_variant_label,
    p_qty, v_listing.price_ngn, v_listing.price_ngn * p_qty * 100,
    v_listing.fulfillment_mode, 'pending'
  )
  returning * into v_order;

  return jsonb_build_object(
    'ok', true,
    'order_id', v_order.id,
    'reference', v_order.reference,
    'listing_id', v_order.listing_id,
    'listing_title', v_listing.title,
    'variant_id', v_order.variant_id,
    'variant_label', v_order.variant_label,
    'qty', v_order.qty,
    'unit_price_ngn', v_order.unit_price_ngn,
    'total_kobo', v_order.total_kobo,
    'fulfillment_mode', v_order.fulfillment_mode
  );
end;
$$;

-- Multi-item marketplace order (game-day food/drinks + merch): atomically validates
-- live listing/variant stock for every line, decrements stock and records the order
-- using DB prices only. p_items = [{ listing_id, variant_id, qty }].
-- Stock checks aggregate duplicate lines for the same listing/variant, and all
-- listings are locked in a deterministic order to avoid deadlocks.
create or replace function public.reserve_marketplace_order_items(
  p_reference text,
  p_buyer_user_id uuid,
  p_items jsonb,
  p_buyer_name text,
  p_event_id uuid default null,
  p_pickup_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_raw_item jsonb;
  v_item jsonb;
  v_merged jsonb := '[]'::jsonb;
  v_sorted jsonb := '[]'::jsonb;
  v_listing public.marketplace_listings;
  v_variant jsonb;
  v_listing_id uuid;
  v_variant_id text;
  v_qty integer;
  v_units integer := 0;
  v_total_kobo integer := 0;
  v_validated jsonb := '[]'::jsonb;
  v_lines jsonb := '[]'::jsonb;
  v_line jsonb;
  v_label text;
  v_elem jsonb;
  v_new_variants jsonb;
  v_new_qty integer;
  v_stock integer;
  v_order public.marketplace_orders;
  v_found boolean;
  v_i integer;
  v_len integer;
  v_any_preorder boolean := false;
begin
  if coalesce((select auth.role()), '') <> 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  if p_reference is null or char_length(trim(p_reference)) < 6 then
    raise exception 'invalid_reference' using errcode = '22023';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 10 then
    raise exception 'invalid_items' using errcode = '22023';
  end if;
  if p_pickup_note is not null and char_length(p_pickup_note) > 300 then
    raise exception 'pickup_note_too_long' using errcode = '22023';
  end if;
  if p_event_id is not null then
    if not exists (select 1 from public.events e where e.id = p_event_id and e.deleted_at is null) then
      raise exception 'event_not_found' using errcode = 'P0002';
    end if;
  end if;

  -- Phase 0: validate every raw line and merge duplicates (same listing + variant).
  for v_raw_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_raw_item) <> 'object' then
      raise exception 'invalid_item' using errcode = '22023';
    end if;
    begin
      v_listing_id := (v_raw_item ->> 'listing_id')::uuid;
    exception when others then
      raise exception 'invalid_item' using errcode = '22023';
    end;
    v_variant_id := nullif(btrim(coalesce(v_raw_item ->> 'variant_id', '')), '');
    if v_variant_id is not null and char_length(v_variant_id) > 80 then
      raise exception 'invalid_item' using errcode = '22023';
    end if;
    if (v_raw_item ->> 'qty') is null or (v_raw_item ->> 'qty') !~ '^[0-9]+$' then
      raise exception 'invalid_qty' using errcode = '22023';
    end if;
    v_qty := (v_raw_item ->> 'qty')::integer;
    if v_qty < 1 or v_qty > 20 then
      raise exception 'invalid_qty' using errcode = '22023';
    end if;
    v_units := v_units + v_qty;
    if v_units > 50 then
      raise exception 'order_too_large' using errcode = '22023';
    end if;

    v_found := false;
    v_len := jsonb_array_length(v_merged);
    if v_len > 0 then
      for v_i in 0 .. v_len - 1 loop
        if (v_merged -> v_i ->> 'listing_id') = v_listing_id::text
           and coalesce(v_merged -> v_i ->> 'variant_id', '') = coalesce(v_variant_id, '') then
          v_merged := jsonb_set(
            v_merged,
            array[v_i::text, 'qty'::text],
            to_jsonb(((v_merged -> v_i ->> 'qty')::integer) + v_qty)
          );
          v_found := true;
          exit;
        end if;
      end loop;
    end if;
    if not v_found then
      v_merged := v_merged || jsonb_build_array(jsonb_build_object(
        'listing_id', v_listing_id::text,
        'variant_id', v_variant_id,
        'qty', v_qty
      ));
    end if;
  end loop;

  select coalesce(jsonb_agg(e order by e ->> 'listing_id', coalesce(e ->> 'variant_id', '')), '[]'::jsonb)
    into v_sorted
  from jsonb_array_elements(v_merged) e;

  -- Phase 1: lock listings in deterministic order and validate every merged line.
  for v_item in select value from jsonb_array_elements(v_sorted) loop
    v_listing_id := (v_item ->> 'listing_id')::uuid;
    v_variant_id := nullif(v_item ->> 'variant_id', '');
    v_qty := (v_item ->> 'qty')::integer;

    select * into v_listing
    from public.marketplace_listings l
    where l.id = v_listing_id
    for update;

    if not found or v_listing.deleted_at is not null or v_listing.status <> 'active' or v_listing.price_ngn <= 0 then
      return jsonb_build_object('ok', false, 'error', 'item_unavailable', 'listing_id', v_listing_id);
    end if;

    if jsonb_typeof(v_listing.variants) = 'array' and jsonb_array_length(v_listing.variants) > 0 then
      if v_variant_id is null then
        return jsonb_build_object('ok', false, 'error', 'variant_required', 'listing_id', v_listing_id);
      end if;
      select e into v_variant
      from jsonb_array_elements(v_listing.variants) e
      where e ->> 'id' = v_variant_id
      limit 1;
      if v_variant is null then
        return jsonb_build_object('ok', false, 'error', 'variant_not_found', 'listing_id', v_listing_id, 'variant_id', v_variant_id);
      end if;
      v_stock := coalesce((v_variant ->> 'stock')::integer, 0);
      if v_stock < v_qty then
        return jsonb_build_object('ok', false, 'error', 'insufficient_stock', 'listing_id', v_listing_id, 'variant_id', v_variant_id, 'remaining', v_stock);
      end if;
      v_label := coalesce(nullif(v_variant ->> 'label', ''), nullif(v_variant ->> 'size', ''), v_variant_id);
    else
      if v_variant_id is not null then
        return jsonb_build_object('ok', false, 'error', 'variant_not_found', 'listing_id', v_listing_id);
      end if;
      if coalesce(v_listing.quantity, 1) < v_qty then
        return jsonb_build_object('ok', false, 'error', 'insufficient_stock', 'listing_id', v_listing_id, 'remaining', coalesce(v_listing.quantity, 1));
      end if;
      v_label := null;
    end if;

    if v_listing.fulfillment_mode = 'preorder' then
      v_any_preorder := true;
    end if;

    v_validated := v_validated || jsonb_build_array(jsonb_build_object(
      'listing_id', v_listing_id,
      'variant_id', case when v_label is not null then v_variant_id else null end,
      'variant_label', v_label,
      'qty', v_qty,
      'title', v_listing.title,
      'unit_price_ngn', v_listing.price_ngn,
      'fulfillment_mode', v_listing.fulfillment_mode
    ));
  end loop;

  -- Phase 2: decrement stock and build order lines (prices come only from DB rows).
  for v_item in select value from jsonb_array_elements(v_validated) loop
    v_listing_id := (v_item ->> 'listing_id')::uuid;
    v_variant_id := nullif(v_item ->> 'variant_id', '');
    v_qty := (v_item ->> 'qty')::integer;
    select * into v_listing from public.marketplace_listings l where l.id = v_listing_id for update;

    if v_variant_id is not null then
      v_new_variants := '[]'::jsonb;
      v_new_qty := 0;
      for v_elem in select * from jsonb_array_elements(v_listing.variants) loop
        if (v_elem ->> 'id') = v_variant_id then
          v_elem := jsonb_set(v_elem, '{stock}', to_jsonb(greatest(0, coalesce((v_elem ->> 'stock')::integer, 0) - v_qty)));
        end if;
        v_new_variants := v_new_variants || jsonb_build_array(v_elem);
        v_new_qty := v_new_qty + greatest(0, coalesce((v_elem ->> 'stock')::integer, 0));
      end loop;
      update public.marketplace_listings
         set variants = v_new_variants,
             quantity = v_new_qty,
             status = case when v_new_qty = 0 then 'sold' else 'active' end,
             updated_at = now()
       where id = v_listing_id;
    else
      v_new_qty := greatest(0, coalesce(v_listing.quantity, 1) - v_qty);
      update public.marketplace_listings
         set quantity = v_new_qty,
             status = case when v_new_qty = 0 then 'sold' else 'active' end,
             updated_at = now()
       where id = v_listing_id;
    end if;

    v_line := jsonb_build_object(
      'listing_id', v_listing_id,
      'listing_title', v_item ->> 'title',
      'variant_id', v_variant_id,
      'variant_label', v_item ->> 'variant_label',
      'qty', v_qty,
      'unit_price_ngn', (v_item ->> 'unit_price_ngn')::integer,
      'amount_kobo', (v_item ->> 'unit_price_ngn')::integer * v_qty * 100,
      'fulfillment_mode', v_item ->> 'fulfillment_mode'
    );
    v_lines := v_lines || jsonb_build_array(v_line);
    v_total_kobo := v_total_kobo + (v_item ->> 'unit_price_ngn')::integer * v_qty * 100;
  end loop;

  select value into v_item from jsonb_array_elements(v_validated) limit 1;

  insert into public.marketplace_orders (
    reference, listing_id, seller_user_id, buyer_user_id, buyer_name,
    variant_id, variant_label, qty, unit_price_ngn, total_kobo, fulfillment_mode, status,
    event_id, items, pickup_note
  )
  select
    trim(p_reference),
    l.id,
    l.seller_user_id,
    p_buyer_user_id,
    nullif(btrim(coalesce(p_buyer_name, '')), ''),
    nullif(v_item ->> 'variant_id', ''),
    nullif(v_item ->> 'variant_label', ''),
    v_units,
    (v_item ->> 'unit_price_ngn')::integer,
    v_total_kobo,
    case when v_any_preorder then 'preorder' else 'instant_pickup' end,
    'pending',
    p_event_id,
    v_lines,
    nullif(btrim(coalesce(p_pickup_note, '')), '')
  from public.marketplace_listings l
  where l.id = (v_item ->> 'listing_id')::uuid
  returning * into v_order;

  return jsonb_build_object(
    'ok', true,
    'order_id', v_order.id,
    'reference', v_order.reference,
    'listing_id', v_order.listing_id,
    'listing_title', v_item ->> 'title',
    'variant_id', v_order.variant_id,
    'variant_label', v_order.variant_label,
    'qty', v_order.qty,
    'unit_price_ngn', v_order.unit_price_ngn,
    'total_kobo', v_order.total_kobo,
    'fulfillment_mode', v_order.fulfillment_mode,
    'event_id', v_order.event_id,
    'pickup_note', v_order.pickup_note,
    'items', v_order.items
  );
end;
$$;

-- Mark an order paid after a verified Paystack charge (checks paid amount >= DB total).
create or replace function public.complete_marketplace_order(
  p_reference text,
  p_paid_kobo integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.marketplace_orders;
  v_title text;
  v_out public.marketplace_orders;
begin
  if coalesce((select auth.role()), '') <> 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;

  select * into v_order
  from public.marketplace_orders o
  where o.reference = trim(coalesce(p_reference, ''))
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'order_not_found');
  end if;
  if v_order.status in ('cancelled', 'refunded') then
    return jsonb_build_object('ok', false, 'reason', 'order_' || v_order.status);
  end if;
  select l.title into v_title from public.marketplace_listings l where l.id = v_order.listing_id;

  if v_order.status in ('paid', 'picked_up') then
    return jsonb_build_object(
      'ok', true, 'duplicate', true, 'order_id', v_order.id, 'reference', v_order.reference,
      'listing_id', v_order.listing_id, 'listing_title', coalesce(v_title, ''),
      'variant_id', v_order.variant_id, 'variant_label', v_order.variant_label,
      'qty', v_order.qty, 'unit_price_ngn', v_order.unit_price_ngn, 'total_kobo', v_order.total_kobo,
      'fulfillment_mode', v_order.fulfillment_mode, 'status', v_order.status,
      'items', v_order.items, 'event_id', v_order.event_id, 'pickup_note', v_order.pickup_note
    );
  end if;

  if p_paid_kobo is null or p_paid_kobo < v_order.total_kobo then
    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch', 'expected_kobo', v_order.total_kobo);
  end if;

  update public.marketplace_orders
     set status = 'paid', completed_at = now()
   where id = v_order.id
  returning * into v_out;

  return jsonb_build_object(
    'ok', true, 'duplicate', false, 'order_id', v_out.id, 'reference', v_out.reference,
    'listing_id', v_out.listing_id, 'listing_title', coalesce(v_title, ''),
    'variant_id', v_out.variant_id, 'variant_label', v_out.variant_label,
    'qty', v_out.qty, 'unit_price_ngn', v_out.unit_price_ngn, 'total_kobo', v_out.total_kobo,
    'fulfillment_mode', v_out.fulfillment_mode, 'status', v_out.status,
    'items', v_out.items, 'event_id', v_out.event_id, 'pickup_note', v_out.pickup_note
  );
end;
$$;

-- Vendor pickup scan: redeem a pickup code (GSM|<order_id>|<reference>).
-- Only the listing's seller (or service_role) can redeem; returns exact variant details.
create or replace function public.redeem_marketplace_order(p_payload text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_payload text := trim(coalesce(p_payload, ''));
  v_order_id uuid;
  v_reference text;
  v_order public.marketplace_orders;
  v_title text;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'reason', 'authentication_required');
  end if;
  if split_part(v_payload, '|', 1) <> 'GSM' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_pickup_code');
  end if;
  begin
    v_order_id := split_part(v_payload, '|', 2)::uuid;
  exception when others then
    return jsonb_build_object('ok', false, 'reason', 'invalid_pickup_code');
  end;
  v_reference := split_part(v_payload, '|', 3);
  if v_reference is null or trim(v_reference) = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_pickup_code');
  end if;

  select * into v_order
  from public.marketplace_orders o
  where o.id = v_order_id and o.reference = trim(v_reference)
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'order_not_found');
  end if;
  select l.title into v_title from public.marketplace_listings l where l.id = v_order.listing_id;

  if coalesce((select auth.role()), '') <> 'service_role' and v_order.seller_user_id <> v_uid then
    return jsonb_build_object('ok', false, 'reason', 'not_authorized');
  end if;

  if v_order.status = 'picked_up' then
    return jsonb_build_object(
      'ok', false, 'reason', 'already_picked_up', 'order_id', v_order.id, 'reference', v_order.reference,
      'listing_title', coalesce(v_title, ''), 'variant_id', v_order.variant_id,
      'variant_label', v_order.variant_label, 'qty', v_order.qty, 'status', v_order.status,
      'items', v_order.items, 'pickup_note', v_order.pickup_note
    );
  end if;
  if v_order.status <> 'paid' then
    return jsonb_build_object(
      'ok', false, 'reason', 'order_not_paid', 'order_id', v_order.id, 'reference', v_order.reference,
      'listing_title', coalesce(v_title, ''), 'variant_label', v_order.variant_label,
      'qty', v_order.qty, 'status', v_order.status,
      'items', v_order.items, 'pickup_note', v_order.pickup_note
    );
  end if;

  update public.marketplace_orders
     set status = 'picked_up', picked_up_at = now(), picked_up_by = v_uid
   where id = v_order.id;

  return jsonb_build_object(
    'ok', true, 'order_id', v_order.id, 'reference', v_order.reference,
    'listing_title', coalesce(v_title, ''), 'variant_id', v_order.variant_id,
    'variant_label', v_order.variant_label, 'qty', v_order.qty,
    'fulfillment_mode', v_order.fulfillment_mode, 'status', 'picked_up',
    'items', v_order.items, 'pickup_note', v_order.pickup_note
  );
end;
$$;

revoke all on function public.reserve_marketplace_order(text, uuid, uuid, text, integer, text) from public, anon, authenticated;
revoke all on function public.reserve_marketplace_order_items(text, uuid, jsonb, text, uuid, text) from public, anon, authenticated;
revoke all on function public.complete_marketplace_order(text, integer) from public, anon, authenticated;
revoke all on function public.redeem_marketplace_order(text) from public, anon;
grant execute on function public.reserve_marketplace_order(text, uuid, uuid, text, integer, text) to service_role;
grant execute on function public.reserve_marketplace_order_items(text, uuid, jsonb, text, uuid, text) to service_role;
grant execute on function public.complete_marketplace_order(text, integer) to service_role;
grant execute on function public.redeem_marketplace_order(text) to authenticated, service_role;
