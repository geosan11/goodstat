-- goodstat 0027_paystack_settlement_hardening.sql
-- Adds:
--   1. paystack_checkouts: server-side checkout records keyed by goodStat's own
--      Paystack reference (gs_...), used by reconciliation + diagnostics.
--   2. paystack_payment_anomalies: duplicate / underpaid / refund-required charge log.
--   3. paystack_credit_grants + increment_organizer_event_credits(): idempotent,
--      atomic organizer event-credit grants keyed by webhook event_key.
-- All tables/functions are service_role only. Idempotent: safe to re-run.

create table if not exists public.paystack_checkouts (
  reference text primary key check (char_length(reference) between 6 and 100),
  user_id uuid not null references auth.users (id) on delete cascade,
  product text not null check (product in ('subscription', 'event_ticket', 'event_team_registration')),
  product_ref text check (product_ref is null or char_length(product_ref) <= 120),
  amount_kobo integer not null check (amount_kobo > 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  status text not null default 'pending' check (status in ('pending', 'completed', 'failed', 'abandoned')),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists paystack_checkouts_status_created_idx
  on public.paystack_checkouts (status, created_at);
create index if not exists paystack_checkouts_user_idx
  on public.paystack_checkouts (user_id);

alter table public.paystack_checkouts enable row level security;
revoke all on table public.paystack_checkouts from public, anon, authenticated;
grant all on table public.paystack_checkouts to service_role;

create table if not exists public.paystack_payment_anomalies (
  id uuid primary key default gen_random_uuid(),
  reference text not null check (char_length(reference) between 1 and 100),
  product text not null,
  reason text not null,
  user_id uuid references auth.users (id) on delete set null,
  amount_kobo bigint check (amount_kobo is null or amount_kobo >= 0),
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (reference, product, reason)
);

create index if not exists paystack_payment_anomalies_unresolved_idx
  on public.paystack_payment_anomalies (created_at) where resolved_at is null;

alter table public.paystack_payment_anomalies enable row level security;
revoke all on table public.paystack_payment_anomalies from public, anon, authenticated;
grant all on table public.paystack_payment_anomalies to service_role;

create table if not exists public.paystack_credit_grants (
  event_key text primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  delta integer not null check (delta > 0),
  created_at timestamptz not null default now()
);

alter table public.paystack_credit_grants enable row level security;
revoke all on table public.paystack_credit_grants from public, anon, authenticated;
grant all on table public.paystack_credit_grants to service_role;

create or replace function public.increment_organizer_event_credits(
  p_user_id uuid,
  p_delta integer,
  p_event_key text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_credits integer;
begin
  if coalesce((select auth.role()), '') <> 'service_role' then
    raise exception 'service_role_required' using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'invalid_user' using errcode = '22023';
  end if;
  if p_delta is null or p_delta < 1 or p_delta > 100 then
    raise exception 'invalid_delta' using errcode = '22023';
  end if;
  if p_event_key is null or char_length(trim(p_event_key)) < 6 then
    raise exception 'invalid_event_key' using errcode = '22023';
  end if;

  insert into public.paystack_credit_grants (event_key, user_id, delta)
  values (trim(p_event_key), p_user_id, p_delta)
  on conflict (event_key) do nothing;

  if not found then
    select coalesce(organizer_event_credits, 0)
      into v_credits
      from public.profiles
     where id = p_user_id;
    if not found then
      raise exception 'profile_not_found' using errcode = 'P0002';
    end if;
    return v_credits;
  end if;

  update public.profiles
     set organizer_event_credits = coalesce(organizer_event_credits, 0) + p_delta,
         updated_at = now()
   where id = p_user_id
  returning organizer_event_credits into v_credits;

  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;
  return v_credits;
end;
$$;

revoke all on function public.increment_organizer_event_credits(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.increment_organizer_event_credits(uuid, integer, text) to service_role;
