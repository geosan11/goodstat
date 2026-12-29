-- Server-only Paystack plan codes. Secrets remain in server environment variables.
create table if not exists public.billing_settings (
  id integer primary key check (id = 1),
  hooper_monthly_plan_code text,
  organizer_monthly_plan_code text,
  updated_at timestamptz not null default now()
);

alter table public.billing_settings enable row level security;

revoke all on public.billing_settings from public, anon, authenticated;
grant all on public.billing_settings to service_role;

create or replace function public.billing_settings_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

revoke all on function public.billing_settings_set_updated_at() from public, anon, authenticated;

drop trigger if exists billing_settings_set_updated_at on public.billing_settings;
create trigger billing_settings_set_updated_at
  before update on public.billing_settings
  for each row execute function public.billing_settings_set_updated_at();

insert into public.billing_settings (id) values (1) on conflict (id) do nothing;
