-- Migration 0017: Jan 2nd 16-team tournament-day features (security-hardened)
-- Adds forfeit support on games, 16-team bracket_matches, separate spectator/snack QR tickets
-- with offline-verifiable HMAC payloads, offline-first scan_logs, event_staff roles,
-- earliest-redemption protection, and strict RLS via is_event_host / is_accepted_event_organizer.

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
  paystack_reference text,
  issuance_source text not null check (issuance_source in ('paystack_verified', 'host_manual_override')),
  issued_by uuid references auth.users(id) on delete set null,
  issued_at timestamptz,
  audit_note text,
  hmac_secret text not null,
  payload_hmac text not null,
  payload text not null unique,
  gate_checked_in boolean not null default false,
  gate_checked_in_at timestamptz,
  snack_redeemed boolean not null default false,
  snack_redeemed_at timestamptz,
  gate_redemption_synced boolean not null default false,
  snack_redemption_synced boolean not null default false,
  gate_conflict boolean not null default false,
  snack_conflict boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Additive columns for environments that already applied an earlier 0017 draft
alter table public.tickets add column if not exists paystack_reference text;
alter table public.tickets add column if not exists issuance_source text;
alter table public.tickets add column if not exists issued_by uuid references auth.users(id) on delete set null;
alter table public.tickets add column if not exists issued_at timestamptz;
alter table public.tickets add column if not exists audit_note text;
alter table public.tickets add column if not exists hmac_secret text;
alter table public.tickets add column if not exists payload_hmac text;
alter table public.tickets add column if not exists gate_redemption_synced boolean not null default false;
alter table public.tickets add column if not exists snack_redemption_synced boolean not null default false;
alter table public.tickets add column if not exists gate_conflict boolean not null default false;
alter table public.tickets add column if not exists snack_conflict boolean not null default false;

create index if not exists idx_tickets_event on public.tickets(event_id, ticket_type);
create index if not exists idx_tickets_user on public.tickets(user_id);
create index if not exists idx_tickets_paystack_ref on public.tickets(paystack_reference);

-- 5. Offline QR scan logs (every attempt — success or rejection)
create table if not exists public.scan_logs (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  ticket_id uuid references public.tickets(id) on delete set null,
  scanned_code text not null,
  mode text not null check (mode in ('gate', 'snack')),
  result text not null check (result in ('valid', 'already_used', 'already_redeemed_synced', 'invalid', 'hmac_mismatch', 'not_eligible')),
  attendee_name text,
  ticket_type text check (ticket_type in ('TEAM', 'SPECTATOR_REG', 'SPECTATOR_VIP', 'SNACK_PACK')),
  scanner_user_id uuid references auth.users(id) on delete set null,
  scanned_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Broaden result check if an earlier draft used a narrower set
do $$
begin
  alter table public.scan_logs drop constraint if exists scan_logs_result_check;
exception when undefined_object then null;
end $$;
alter table public.scan_logs
  add constraint scan_logs_result_check
  check (result in ('valid', 'already_used', 'already_redeemed_synced', 'invalid', 'hmac_mismatch', 'not_eligible'));

create index if not exists idx_scan_logs_event on public.scan_logs(event_id, scanned_at desc);

-- 6. Server-authoritative earliest-redemption protection
create or replace function public.tickets_preserve_earliest_redemption()
returns trigger
language plpgsql
as $$
begin
  -- Once gate_checked_in is true with a timestamp, keep the EARLIEST timestamp.
  if old.gate_checked_in is true and old.gate_checked_in_at is not null then
    new.gate_checked_in := true;
    if new.gate_checked_in_at is null
       or new.gate_checked_in_at > old.gate_checked_in_at then
      new.gate_checked_in_at := old.gate_checked_in_at;
    end if;
  end if;

  if old.snack_redeemed is true and old.snack_redeemed_at is not null then
    new.snack_redeemed := true;
    if new.snack_redeemed_at is null
       or new.snack_redeemed_at > old.snack_redeemed_at then
      new.snack_redeemed_at := old.snack_redeemed_at;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_tickets_preserve_earliest_redemption on public.tickets;
create trigger trg_tickets_preserve_earliest_redemption
  before update on public.tickets
  for each row
  execute function public.tickets_preserve_earliest_redemption();

-- Helpers reused from migration 0012: public.is_event_host(uuid), public.is_accepted_event_organizer(uuid)
-- Plus local organizer/staff helpers for staff-scoped reads.

create or replace function public.is_event_organizer(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_event_host(p_event_id) or public.is_accepted_event_organizer(p_event_id);
$$;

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

create or replace function public.can_officiate_event_bracket(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_event_host(p_event_id)
      or public.is_accepted_event_organizer(p_event_id)
      or exists (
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

-- event_staff policies (host-only writes; host/accepted-organizer/self reads)
drop policy if exists event_staff_select on public.event_staff;
create policy event_staff_select on public.event_staff for select to authenticated
  using (
    public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
    or staff_user_id = auth.uid()
  );

drop policy if exists event_staff_write on public.event_staff;
create policy event_staff_write on public.event_staff for all to authenticated
  using (public.is_event_host(event_id))
  with check (public.is_event_host(event_id));

-- bracket_matches policies (host / accepted organizer / table official write; public read of live bracket)
drop policy if exists bracket_matches_select on public.bracket_matches;
create policy bracket_matches_select on public.bracket_matches for select to authenticated
  using (deleted_at is null);

drop policy if exists bracket_matches_write on public.bracket_matches;
create policy bracket_matches_write on public.bracket_matches for all to authenticated
  using (
    public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
    or public.can_officiate_event_bracket(event_id)
  )
  with check (
    public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
    or public.can_officiate_event_bracket(event_id)
  );

-- tickets policies:
--  - owners may SELECT only their own row (no hmac_secret leakage to random users via broad selects —
--    owners already hold their QR; staff/organizers need full row for offline scan sync)
--  - INSERT only via host / accepted organizer (service role / webhook bypasses RLS)
--  - UPDATE only staff/organizers (check-in / redeem)
drop policy if exists tickets_select on public.tickets;
create policy tickets_select on public.tickets for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
    or public.is_event_staff_or_organizer(event_id)
  );

drop policy if exists tickets_insert on public.tickets;
create policy tickets_insert on public.tickets for insert to authenticated
  with check (
    public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
  );

drop policy if exists tickets_update on public.tickets;
create policy tickets_update on public.tickets for update to authenticated
  using (
    public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
    or public.is_event_staff_or_organizer(event_id)
  )
  with check (
    public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
    or public.is_event_staff_or_organizer(event_id)
  );

drop policy if exists tickets_delete on public.tickets;
create policy tickets_delete on public.tickets for delete to authenticated
  using (
    public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
  );

-- scan_logs policies (staff & organizers only — no random authenticated inserts)
drop policy if exists scan_logs_select on public.scan_logs;
create policy scan_logs_select on public.scan_logs for select to authenticated
  using (
    public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
    or public.is_event_staff_or_organizer(event_id)
  );

drop policy if exists scan_logs_insert on public.scan_logs;
create policy scan_logs_insert on public.scan_logs for insert to authenticated
  with check (
    public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
    or public.is_event_staff_or_organizer(event_id)
  );

drop policy if exists scan_logs_update on public.scan_logs;
create policy scan_logs_update on public.scan_logs for update to authenticated
  using (
    public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
  )
  with check (
    public.is_event_host(event_id)
    or public.is_accepted_event_organizer(event_id)
  );
