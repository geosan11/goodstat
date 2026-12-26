-- Migration 0017: Jan 2nd 16-team tournament-day features
-- Adds forfeit support on games, 16-team bracket_matches, separate spectator/snack QR tickets,
-- offline-first scan_logs, and event_staff role assignments with strict RLS.

-- 1. Games forfeit columns (excluded from player stats/leaderboards)
alter table public.games
  add column if not exists is_forfeit boolean not null default false,
  add column if not exists forfeit_winner_side text check (forfeit_winner_side in ('home', 'away'));

-- 2. Event staff assignments (gate staff & table officials)
create table if not exists public.event_staff (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  host_user_id uuid not null references auth.users(id) on delete cascade,
  staff_user_id uuid references auth.users(id) on delete set null,
  staff_name text not null,
  staff_contact text not null,
  role text not null default 'staff' check (role in ('staff', 'table_official')),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_event_staff_event on public.event_staff(event_id);
create index if not exists idx_event_staff_user on public.event_staff(staff_user_id);

-- 3. 16-Team straight-knockout bracket matches (r16=8, qf=4, sf=2, f=1)
create table if not exists public.bracket_matches (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  round text not null check (round in ('r16', 'qf', 'sf', 'f')),
  match_index int not null check (match_index >= 0 and match_index < 8),
  tipoff_slot text,
  team_a_id uuid,
  team_a_name text,
  team_a_seed int,
  team_b_id uuid,
  team_b_name text,
  team_b_seed int,
  score_a int,
  score_b int,
  status text not null default 'scheduled' check (status in ('scheduled', 'live', 'final', 'forfeit')),
  winner_side text check (winner_side in ('a', 'b')),
  winner_team_id uuid,
  winner_name text,
  forfeited_side text check (forfeited_side in ('a', 'b')),
  linked_game_id uuid references public.games(id) on delete set null,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, round, match_index)
);

create index if not exists idx_bracket_matches_event on public.bracket_matches(event_id, round, match_index);
create index if not exists idx_bracket_matches_game on public.bracket_matches(linked_game_id);

-- 4. Separate spectator & snack QR tickets (never consumes team roster slots)
create table if not exists public.tickets (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  registration_id uuid references public.event_registrations(id) on delete set null,
  attendee_name text not null,
  attendee_email text,
  ticket_type text not null check (ticket_type in ('TEAM', 'SPECTATOR_REG', 'SPECTATOR_VIP', 'SNACK_PACK')),
  has_snack_pack boolean not null default false,
  amount_ngn int not null default 0 check (amount_ngn >= 0),
  payment_status text not null default 'pending' check (payment_status in ('pending', 'paid', 'refunded')),
  payment_method text not null default 'paystack' check (payment_method in ('manual', 'paystack', 'free')),
  payment_reference text,
  payload text not null unique,
  gate_checked_in boolean not null default false,
  gate_checked_in_at timestamptz,
  snack_redeemed boolean not null default false,
  snack_redeemed_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_tickets_event on public.tickets(event_id, ticket_type);
create index if not exists idx_tickets_user on public.tickets(user_id);

-- 5. Offline QR scan logs
create table if not exists public.scan_logs (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  ticket_id uuid references public.tickets(id) on delete set null,
  scanned_code text not null,
  mode text not null check (mode in ('gate', 'snack')),
  result text not null check (result in ('valid', 'already_used', 'invalid', 'not_eligible')),
  attendee_name text,
  ticket_type text check (ticket_type in ('TEAM', 'SPECTATOR_REG', 'SPECTATOR_VIP', 'SNACK_PACK')),
  scanner_user_id uuid references auth.users(id) on delete set null,
  scanned_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_scan_logs_event on public.scan_logs(event_id, scanned_at desc);

-- Helper: true if current user is host or accepted co-organizer of an event
create or replace function public.is_event_organizer(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.events e
    where e.id = p_event_id and e.host_user_id = auth.uid()
  ) or exists (
    select 1 from public.event_organizers o
    where o.event_id = p_event_id
      and o.deleted_at is null
      and o.invite_status = 'accepted'
      and o.invitee_user_id = auth.uid()
  );
$$;

-- Helper: true if current user is host, accepted co-organizer, or assigned staff of an event
create or replace function public.is_event_staff_or_organizer(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_event_organizer(p_event_id) or exists (
    select 1 from public.event_staff s
    where s.event_id = p_event_id
      and s.deleted_at is null
      and s.staff_user_id = auth.uid()
  );
$$;

-- Helper: true if current user can officiate bracket matches (organizer or table_official, NOT plain gate staff)
create or replace function public.can_officiate_event_bracket(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_event_organizer(p_event_id) or exists (
    select 1 from public.event_staff s
    where s.event_id = p_event_id
      and s.deleted_at is null
      and s.role = 'table_official'
      and s.staff_user_id = auth.uid()
  );
$$;

-- Strict RLS & grants (anon gets zero grants)
revoke all on public.event_staff, public.bracket_matches, public.tickets, public.scan_logs from anon;
grant select, insert, update, delete on public.event_staff, public.bracket_matches, public.tickets, public.scan_logs to authenticated;

alter table public.event_staff enable row level security;
alter table public.bracket_matches enable row level security;
alter table public.tickets enable row level security;
alter table public.scan_logs enable row level security;

-- event_staff policies
drop policy if exists event_staff_select on public.event_staff;
create policy event_staff_select on public.event_staff for select to authenticated
  using (public.is_event_organizer(event_id) or staff_user_id = auth.uid());

drop policy if exists event_staff_write on public.event_staff;
create policy event_staff_write on public.event_staff for all to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and e.host_user_id = auth.uid()))
  with check (exists (select 1 from public.events e where e.id = event_id and e.host_user_id = auth.uid()));

-- bracket_matches policies (plain gate staff CANNOT edit brackets)
drop policy if exists bracket_matches_select on public.bracket_matches;
create policy bracket_matches_select on public.bracket_matches for select to authenticated
  using (deleted_at is null);

drop policy if exists bracket_matches_write on public.bracket_matches;
create policy bracket_matches_write on public.bracket_matches for all to authenticated
  using (public.can_officiate_event_bracket(event_id))
  with check (public.can_officiate_event_bracket(event_id));

-- tickets policies (buyers see own; staff/organizers can read & check-in/redeem)
drop policy if exists tickets_select on public.tickets;
create policy tickets_select on public.tickets for select to authenticated
  using (user_id = auth.uid() or public.is_event_staff_or_organizer(event_id));

drop policy if exists tickets_insert on public.tickets;
create policy tickets_insert on public.tickets for insert to authenticated
  with check (user_id = auth.uid() or public.is_event_organizer(event_id));

drop policy if exists tickets_update on public.tickets;
create policy tickets_update on public.tickets for update to authenticated
  using (public.is_event_staff_or_organizer(event_id))
  with check (public.is_event_staff_or_organizer(event_id));

-- scan_logs policies (staff & organizers only)
drop policy if exists scan_logs_select on public.scan_logs;
create policy scan_logs_select on public.scan_logs for select to authenticated
  using (public.is_event_staff_or_organizer(event_id));

drop policy if exists scan_logs_insert on public.scan_logs;
create policy scan_logs_insert on public.scan_logs for insert to authenticated
  with check (public.is_event_staff_or_organizer(event_id));
