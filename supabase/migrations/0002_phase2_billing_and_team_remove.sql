-- goodstat 0002_phase2_billing_and_team_remove.sql
-- Phase 2: Paystack subscription billing fields on profiles (service-role protected)
-- and strict owner-only team member removal on team_members.
-- Idempotent: safe to run more than once.

-- ---------------------------------------------------------------------------
-- 1. Billing columns on public.profiles
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists subscription_status text not null default 'free',
  add column if not exists paystack_customer_code text,
  add column if not exists paystack_subscription_code text,
  add column if not exists subscription_updated_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_subscription_status_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_subscription_status_check
      check (subscription_status in ('free', 'active', 'past_due', 'canceled'));
  end if;
end $$;

create index if not exists profiles_paystack_customer_idx
  on public.profiles (paystack_customer_code)
  where paystack_customer_code is not null;

create index if not exists profiles_paystack_subscription_idx
  on public.profiles (paystack_subscription_code)
  where paystack_subscription_code is not null;

-- ---------------------------------------------------------------------------
-- 2. Prevent authenticated users from self-updating any billing column
-- ---------------------------------------------------------------------------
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
  ) and coalesce((select auth.role()), '') not in ('service_role', '') then
    raise exception 'billing columns are managed by the billing webhook';
  end if;
  return new;
end;
$$;
revoke all on function public.protect_billing_columns() from public, anon, authenticated;

drop trigger if exists profiles_protect_plan_tier on public.profiles;
drop trigger if exists profiles_protect_billing_columns on public.profiles;
create trigger profiles_protect_billing_columns before update on public.profiles
  for each row execute function public.protect_billing_columns();

-- Also guard INSERT so a newly inserted profile cannot claim active/pro status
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
  end if;
  return new;
end;
$$;
revoke all on function public.force_free_billing_on_insert() from public, anon, authenticated;

drop trigger if exists profiles_force_free_billing_on_insert on public.profiles;
create trigger profiles_force_free_billing_on_insert before insert on public.profiles
  for each row execute function public.force_free_billing_on_insert();

-- ---------------------------------------------------------------------------
-- 3. Strict owner-only DELETE policy on public.team_members
--    Only the team owner can remove non-owner members; owner cannot self-remove.
-- ---------------------------------------------------------------------------
drop policy if exists team_members_delete on public.team_members;
create policy team_members_delete on public.team_members for delete to authenticated
  using (
    role <> 'owner'
    and user_id <> (select auth.uid())
    and public.is_team_owner(team_id)
  );
