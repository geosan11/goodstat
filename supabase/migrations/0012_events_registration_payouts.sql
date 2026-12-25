-- goodStat migration 0012: Event registration, registration numbers,
-- co-organizer invites (accept/decline), payout ledger, and preparation checklist.
-- Idempotent so it can be re-run safely in Supabase SQL Editor or CI.

-- ---------------------------------------------------------------------------
-- 1. events
-- ---------------------------------------------------------------------------
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  host_user_id uuid not null references public.profiles (id) on delete cascade,
  host_name text check (host_name is null or char_length(host_name) <= 100),
  title text not null check (char_length(trim(title)) between 1 and 100),
  event_code text not null check (char_length(trim(event_code)) between 2 and 16),
  court_name text not null check (char_length(trim(court_name)) between 1 and 100),
  event_date timestamptz not null,
  registration_fee_ngn integer not null default 0 check (registration_fee_ngn >= 0),
  max_players integer not null default 24 check (max_players between 2 and 500),
  jersey_notes text check (jersey_notes is null or char_length(jersey_notes) <= 400),
  bank_account_info text check (bank_account_info is null or char_length(bank_account_info) <= 400),
  status text not null default 'open' check (status in ('open', 'closed', 'completed', 'cancelled')),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists events_host_idx on public.events (host_user_id);
create index if not exists events_status_date_idx on public.events (status, event_date);
create index if not exists events_updated_at_idx on public.events (updated_at);

drop trigger if exists events_set_updated_at on public.events;
create trigger events_set_updated_at before update on public.events
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. event_registrations
-- ---------------------------------------------------------------------------
create table if not exists public.event_registrations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  user_id uuid references public.profiles (id) on delete set null,
  player_name text not null check (char_length(trim(player_name)) between 1 and 80),
  phone text check (phone is null or char_length(phone) <= 32),
  jersey_size text not null default 'L' check (jersey_size in ('S', 'M', 'L', 'XL', 'XXL')),
  preferred_position smallint not null default 1 check (preferred_position between 1 and 5),
  registration_number text not null check (char_length(trim(registration_number)) between 3 and 40),
  payment_status text not null default 'pending' check (payment_status in ('pending', 'paid', 'refunded')),
  amount_ngn integer not null default 0 check (amount_ngn >= 0),
  payment_method text not null default 'manual' check (payment_method in ('manual', 'paystack', 'free')),
  payment_reference text check (payment_reference is null or char_length(payment_reference) <= 80),
  paid_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_registrations_event_reg_num_uq unique (event_id, registration_number)
);
create index if not exists event_registrations_event_idx on public.event_registrations (event_id);
create index if not exists event_registrations_user_idx on public.event_registrations (user_id);
create index if not exists event_registrations_updated_at_idx on public.event_registrations (updated_at);

drop trigger if exists event_registrations_set_updated_at on public.event_registrations;
create trigger event_registrations_set_updated_at before update on public.event_registrations
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. event_organizers (invites + payout ledger)
-- ---------------------------------------------------------------------------
create table if not exists public.event_organizers (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  host_user_id uuid not null references public.profiles (id) on delete cascade,
  invitee_user_id uuid references public.profiles (id) on delete set null,
  invitee_name text not null check (char_length(trim(invitee_name)) between 1 and 80),
  invitee_contact text not null check (char_length(trim(invitee_contact)) between 1 and 120),
  role text not null check (char_length(trim(role)) between 1 and 60),
  invite_status text not null default 'pending' check (invite_status in ('pending', 'accepted', 'declined')),
  decline_note text check (decline_note is null or char_length(decline_note) <= 200),
  responded_at timestamptz,
  agreed_payout_ngn integer not null default 0 check (agreed_payout_ngn >= 0),
  payout_status text not null default 'unpaid' check (payout_status in ('unpaid', 'processing', 'paid')),
  payout_method text not null default 'manual' check (payout_method in ('manual', 'paystack')),
  payout_reference text check (payout_reference is null or char_length(payout_reference) <= 80),
  bank_name text check (bank_name is null or char_length(bank_name) <= 80),
  bank_account_number text check (bank_account_number is null or char_length(bank_account_number) <= 24),
  bank_account_name text check (bank_account_name is null or char_length(bank_account_name) <= 100),
  paid_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists event_organizers_event_idx on public.event_organizers (event_id);
create index if not exists event_organizers_invitee_idx on public.event_organizers (invitee_user_id);
create index if not exists event_organizers_contact_idx on public.event_organizers (lower(invitee_contact));
create index if not exists event_organizers_updated_at_idx on public.event_organizers (updated_at);

drop trigger if exists event_organizers_set_updated_at on public.event_organizers;
create trigger event_organizers_set_updated_at before update on public.event_organizers
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 4. event_checklist_items
-- ---------------------------------------------------------------------------
create table if not exists public.event_checklist_items (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  label text not null check (char_length(trim(label)) between 1 and 100),
  budget_ngn integer not null default 0 check (budget_ngn >= 0),
  completed boolean not null default false,
  sort_order integer not null default 0,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists event_checklist_items_event_idx on public.event_checklist_items (event_id, sort_order);
create index if not exists event_checklist_items_updated_at_idx on public.event_checklist_items (updated_at);

drop trigger if exists event_checklist_items_set_updated_at on public.event_checklist_items;
create trigger event_checklist_items_set_updated_at before update on public.event_checklist_items
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 5. Security-definer helper functions (avoid RLS recursion)
-- ---------------------------------------------------------------------------
create or replace function public.is_event_host(p_event_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.events e
    where e.id = p_event_id
      and e.host_user_id = (select auth.uid())
      and e.deleted_at is null
  );
$$;

create or replace function public.is_accepted_event_organizer(p_event_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.event_organizers o
    where o.event_id = p_event_id
      and o.deleted_at is null
      and o.invite_status = 'accepted'
      and o.invitee_user_id = (select auth.uid())
  );
$$;

create or replace function public.is_invited_organizer_row(p_invitee_user_id uuid, p_invitee_contact text)
returns boolean language sql stable security definer set search_path = '' as $$
  select
    (p_invitee_user_id is not null and p_invitee_user_id = (select auth.uid()))
    or exists (
      select 1 from auth.users u
      where u.id = (select auth.uid())
        and u.email is not null
        and lower(trim(u.email)) = lower(trim(coalesce(p_invitee_contact, '')))
    )
    or exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid())
        and p.handle is not null
        and lower(ltrim(trim(p.handle), '@')) = lower(ltrim(trim(coalesce(p_invitee_contact, '')), '@'))
    );
$$;

create or replace function public.is_event_open(p_event_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.events e
    where e.id = p_event_id
      and e.status = 'open'
      and e.deleted_at is null
  );
$$;

create or replace function public.is_event_free(p_event_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.events e
    where e.id = p_event_id
      and e.registration_fee_ngn = 0
      and e.deleted_at is null
  );
$$;

revoke all on function public.is_event_host(uuid) from public;
revoke all on function public.is_accepted_event_organizer(uuid) from public;
revoke all on function public.is_invited_organizer_row(uuid, text) from public;
revoke all on function public.is_event_open(uuid) from public;
revoke all on function public.is_event_free(uuid) from public;
grant execute on function public.is_event_host(uuid) to authenticated, service_role;
grant execute on function public.is_accepted_event_organizer(uuid) to authenticated, service_role;
grant execute on function public.is_invited_organizer_row(uuid, text) to authenticated, service_role;
grant execute on function public.is_event_open(uuid) to authenticated, service_role;
grant execute on function public.is_event_free(uuid) to authenticated, service_role;

-- Enforce that a non-host invited organizer can ONLY respond to their own invite
-- (invite_status in accepted/declined, decline_note, responded_at, invitee_user_id = auth.uid())
-- and update their own bank details — never payout amounts, payout status, or role.
create or replace function public.guard_event_organizer_update()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
begin
  -- service_role / postgres migrations bypass
  if v_uid is null then
    return new;
  end if;
  -- Event host has full update rights (subject to RLS)
  if exists (
    select 1 from public.events e
    where e.id = old.event_id and e.host_user_id = v_uid
  ) then
    return new;
  end if;
  -- Otherwise must be the invited organizer updating ONLY response + bank fields
  if new.event_id is distinct from old.event_id
     or new.host_user_id is distinct from old.host_user_id
     or new.invitee_name is distinct from old.invitee_name
     or new.invitee_contact is distinct from old.invitee_contact
     or new.role is distinct from old.role
     or new.agreed_payout_ngn is distinct from old.agreed_payout_ngn
     or new.payout_status is distinct from old.payout_status
     or new.payout_method is distinct from old.payout_method
     or new.payout_reference is distinct from old.payout_reference
     or new.paid_at is distinct from old.paid_at
     or new.deleted_at is distinct from old.deleted_at then
    raise exception 'Invited organizers can only accept/decline their invite or update their own bank details';
  end if;
  if new.invite_status not in ('accepted', 'declined') then
    raise exception 'Invited organizer must set invite_status to accepted or declined';
  end if;
  if new.invitee_user_id is not null and new.invitee_user_id <> v_uid then
    raise exception 'Cannot assign invite to another user';
  end if;
  new.invitee_user_id := v_uid;
  return new;
end;
$$;

drop trigger if exists event_organizers_guard_update on public.event_organizers;
create trigger event_organizers_guard_update before update on public.event_organizers
  for each row execute function public.guard_event_organizer_update();

-- ---------------------------------------------------------------------------
-- 6. Row Level Security policies
-- ---------------------------------------------------------------------------

-- events
alter table public.events enable row level security;

drop policy if exists events_select_authenticated on public.events;
create policy events_select_authenticated on public.events for select to authenticated
  using (
    (status = 'open' and deleted_at is null)
    or host_user_id = (select auth.uid())
    or public.is_accepted_event_organizer(id)
    or exists (
      select 1 from public.event_organizers o
      where o.event_id = events.id and o.deleted_at is null
        and public.is_invited_organizer_row(o.invitee_user_id, o.invitee_contact)
    )
    or exists (
      select 1 from public.event_registrations r
      where r.event_id = events.id and r.deleted_at is null
        and r.user_id = (select auth.uid())
    )
  );

drop policy if exists events_insert_host on public.events;
create policy events_insert_host on public.events for insert to authenticated
  with check (host_user_id = (select auth.uid()));

drop policy if exists events_update_host on public.events;
create policy events_update_host on public.events for update to authenticated
  using (host_user_id = (select auth.uid()))
  with check (host_user_id = (select auth.uid()));

drop policy if exists events_delete_host on public.events;
create policy events_delete_host on public.events for delete to authenticated
  using (host_user_id = (select auth.uid()));

-- event_checklist_items
alter table public.event_checklist_items enable row level security;

drop policy if exists event_checklist_select on public.event_checklist_items;
create policy event_checklist_select on public.event_checklist_items for select to authenticated
  using (
    public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
    or (deleted_at is null and public.is_event_open(event_id))
  );

drop policy if exists event_checklist_insert_host on public.event_checklist_items;
create policy event_checklist_insert_host on public.event_checklist_items for insert to authenticated
  with check (public.is_event_host(event_id));

drop policy if exists event_checklist_update_host on public.event_checklist_items;
create policy event_checklist_update_host on public.event_checklist_items for update to authenticated
  using (public.is_event_host(event_id))
  with check (public.is_event_host(event_id));

drop policy if exists event_checklist_delete_host on public.event_checklist_items;
create policy event_checklist_delete_host on public.event_checklist_items for delete to authenticated
  using (public.is_event_host(event_id));

-- event_registrations
alter table public.event_registrations enable row level security;

drop policy if exists event_registrations_select on public.event_registrations;
create policy event_registrations_select on public.event_registrations for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
  );

drop policy if exists event_registrations_insert on public.event_registrations;
create policy event_registrations_insert on public.event_registrations for insert to authenticated
  with check (
    public.is_event_host(event_id)
    or (
      user_id = (select auth.uid())
      and public.is_event_open(event_id)
      and (payment_status = 'pending' or (payment_status = 'paid' and public.is_event_free(event_id)))
    )
  );

drop policy if exists event_registrations_update on public.event_registrations;
create policy event_registrations_update on public.event_registrations for update to authenticated
  using (
    public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
  )
  with check (
    public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
  );

drop policy if exists event_registrations_delete_host on public.event_registrations;
create policy event_registrations_delete_host on public.event_registrations for delete to authenticated
  using (public.is_event_host(event_id));

-- event_organizers
alter table public.event_organizers enable row level security;

drop policy if exists event_organizers_select on public.event_organizers;
create policy event_organizers_select on public.event_organizers for select to authenticated
  using (
    public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
    or public.is_invited_organizer_row(invitee_user_id, invitee_contact)
  );

drop policy if exists event_organizers_insert_host on public.event_organizers;
create policy event_organizers_insert_host on public.event_organizers for insert to authenticated
  with check (
    host_user_id = (select auth.uid())
    and public.is_event_host(event_id)
  );

drop policy if exists event_organizers_update on public.event_organizers;
create policy event_organizers_update on public.event_organizers for update to authenticated
  using (
    public.is_event_host(event_id)
    or (deleted_at is null and public.is_invited_organizer_row(invitee_user_id, invitee_contact))
  )
  with check (
    public.is_event_host(event_id)
    or (
      deleted_at is null
      and invite_status in ('accepted', 'declined')
      and public.is_invited_organizer_row(invitee_user_id, invitee_contact)
    )
  );

drop policy if exists event_organizers_delete_host on public.event_organizers;
create policy event_organizers_delete_host on public.event_organizers for delete to authenticated
  using (public.is_event_host(event_id));

-- Table grants (zero anon access, matching goodStat security posture)
revoke all on public.events from anon, public, authenticated;
grant select, insert, update, delete on public.events to authenticated;
grant all on public.events to service_role;

revoke all on public.event_registrations from anon, public, authenticated;
grant select, insert, update, delete on public.event_registrations to authenticated;
grant all on public.event_registrations to service_role;

revoke all on public.event_organizers from anon, public, authenticated;
grant select, insert, update, delete on public.event_organizers to authenticated;
grant all on public.event_organizers to service_role;

revoke all on public.event_checklist_items from anon, public, authenticated;
grant select, insert, update, delete on public.event_checklist_items to authenticated;
grant all on public.event_checklist_items to service_role;
