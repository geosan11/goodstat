-- goodstat 0016_freemium_tiers.sql
-- Freemium tiers (Free + Hooper Pro recurring/one-time passes + Organizer Pass/Pro)
-- Adds billing entitlement columns to public.profiles and protects them from client self-grants.
-- Idempotent: safe to run more than once.

alter table public.profiles
  add column if not exists plan_code text,
  add column if not exists pro_expires_at timestamptz,
  add column if not exists organizer_status text not null default 'free',
  add column if not exists organizer_expires_at timestamptz,
  add column if not exists organizer_event_credits integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_organizer_status_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_organizer_status_check
      check (organizer_status in ('free', 'active', 'past_due', 'canceled'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_organizer_event_credits_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_organizer_event_credits_check
      check (organizer_event_credits >= 0);
  end if;
end $$;

-- Extend service-role-only billing column protection to cover the new Freemium columns.
create or replace function public.protect_billing_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (
    new.plan_tier is distinct from old.plan_tier
    or new.subscription_status is distinct from old.subscription_status
    or new.paystack_customer_code is distinct from old.paystack_customer_code
    or new.paystack_subscription_code is distinct from old.paystack_subscription_code
    or new.subscription_updated_at is distinct from old.subscription_updated_at
    or new.plan_code is distinct from old.plan_code
    or new.pro_expires_at is distinct from old.pro_expires_at
    or new.organizer_status is distinct from old.organizer_status
    or new.organizer_expires_at is distinct from old.organizer_expires_at
    or new.organizer_event_credits is distinct from old.organizer_event_credits
  ) and coalesce((select auth.role()), '') not in ('service_role', '') then
    raise exception 'billing columns are managed by the billing webhook';
  end if;
  return new;
end;
$$;
revoke all on function public.protect_billing_columns() from public, anon, authenticated;

-- Also guard INSERT so a newly inserted profile cannot claim paid tiers or credits.
create or replace function public.force_free_billing_on_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce((select auth.role()), '') not in ('service_role', '') then
    new.plan_tier := 'free';
    new.subscription_status := 'free';
    new.paystack_customer_code := null;
    new.paystack_subscription_code := null;
    new.subscription_updated_at := null;
    new.plan_code := null;
    new.pro_expires_at := null;
    new.organizer_status := 'free';
    new.organizer_expires_at := null;
    new.organizer_event_credits := 0;
  end if;
  return new;
end;
$$;
revoke all on function public.force_free_billing_on_insert() from public, anon, authenticated;

-- Idempotency table for Paystack webhook deliveries (service-role only; prevents retry double-credits).
create table if not exists public.paystack_webhook_events (
  event_key text primary key,
  reference text,
  event text not null,
  user_id uuid references auth.users(id) on delete set null,
  processed_at timestamptz not null default now()
);

alter table public.paystack_webhook_events enable row level security;
revoke all on table public.paystack_webhook_events from public, anon, authenticated;
grant all on table public.paystack_webhook_events to service_role;
