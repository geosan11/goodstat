-- 0009: goodStat Marketplace (basketball gear & gym equipment only).
-- Offline-first: clients write locally (Dexie marketplace_listings) and push in batches;
-- pulls use "updated_at > cursor". Deletes are soft (deleted_at) so incremental pulls
-- propagate them. Until this migration is applied, clients keep listings locally and
-- silently skip marketplace sync.
-- Idempotent: safe to re-apply.

create table if not exists public.marketplace_listings (
  id uuid primary key default gen_random_uuid(),
  seller_user_id uuid not null references auth.users (id) on delete cascade,
  seller_name text check (seller_name is null or char_length(seller_name) <= 60),
  seller_avatar_url text,
  title text not null check (char_length(title) between 1 and 80),
  description text check (description is null or char_length(description) <= 1200),
  price_ngn integer not null check (price_ngn > 0),
  category text not null check (category in (
    'Shoes & Sneakers', 'Basketballs', 'Jerseys & Apparel', 'Hoops & Nets', 'Bags & Accessories',
    'Weights & Dumbbells', 'Benches & Racks', 'Bands & Conditioning', 'Recovery & Mobility'
  )),
  "group" text not null check ("group" in ('basketball', 'gym')),
  condition text not null default 'good' check (condition in ('new', 'like_new', 'good', 'fair')),
  location text not null check (char_length(location) between 1 and 80),
  whatsapp_phone text check (whatsapp_phone is null or char_length(whatsapp_phone) <= 32),
  photos text[] not null default '{}' check (coalesce(array_length(photos, 1), 0) <= 4),
  status text not null default 'active' check (status in ('active', 'sold')),
  quantity integer not null default 1 check (quantity >= 0),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists marketplace_listings_updated_at_idx on public.marketplace_listings (updated_at);
create index if not exists marketplace_listings_created_at_idx on public.marketplace_listings (created_at desc);
create index if not exists marketplace_listings_seller_idx on public.marketplace_listings (seller_user_id);
create index if not exists marketplace_listings_group_category_idx on public.marketplace_listings ("group", category);

drop trigger if exists marketplace_listings_set_updated_at on public.marketplace_listings;
create trigger marketplace_listings_set_updated_at before update on public.marketplace_listings
  for each row execute function public.set_updated_at();

alter table public.marketplace_listings enable row level security;

-- Signed-out visitors get no table access (goodStat keeps anon grants at zero, as in 0007);
-- listings reach devices through the signed-in incremental sync and live in local Dexie.
drop policy if exists marketplace_listings_select on public.marketplace_listings;

-- Signed-in clients also receive soft-deleted rows (tombstones) so incremental pulls
-- (updated_at > cursor) propagate deletions; the app hides deleted_at rows locally.
-- Without this, an owner's soft-delete UPDATE would also fail the SELECT policy.
drop policy if exists marketplace_listings_select_authenticated on public.marketplace_listings;
create policy marketplace_listings_select_authenticated on public.marketplace_listings for select to authenticated
  using (true);

-- Sellers can post only as themselves.
drop policy if exists marketplace_listings_insert_own on public.marketplace_listings;
create policy marketplace_listings_insert_own on public.marketplace_listings for insert to authenticated
  with check (seller_user_id = (select auth.uid()));

-- Sellers can edit / mark sold / soft-delete only their own listings.
drop policy if exists marketplace_listings_update_own on public.marketplace_listings;
create policy marketplace_listings_update_own on public.marketplace_listings for update to authenticated
  using (seller_user_id = (select auth.uid()))
  with check (seller_user_id = (select auth.uid()));

drop policy if exists marketplace_listings_delete_own on public.marketplace_listings;
create policy marketplace_listings_delete_own on public.marketplace_listings for delete to authenticated
  using (seller_user_id = (select auth.uid()));

revoke all on public.marketplace_listings from anon, public;
revoke all on public.marketplace_listings from authenticated;
grant select, insert, update, delete on public.marketplace_listings to authenticated;
grant all on public.marketplace_listings to service_role;

-- Stock / bulk quantity (1 = single item). Safe if the table was created before this column existed.
alter table public.marketplace_listings add column if not exists quantity integer not null default 1;
alter table public.marketplace_listings drop constraint if exists marketplace_listings_quantity_check;
alter table public.marketplace_listings add constraint marketplace_listings_quantity_check check (quantity >= 0);
