-- goodstat 0010_competition_location.sql
-- Competition court map pin, leave-by timer, and role-scoped live ETA check-ins.
-- Idempotent: safe to run more than once.
-- Privacy rules enforced in RLS:
--   * Organizer (games.created_by) sees ALL participating players (both home and away).
--   * Teammates (game_players on that side) & Coach/team members (team_members on home)
--     see ONLY their own team's players.
--   * Opposite team sees ZERO rows for the other team.
--   * Compulsory location sharing for competitions: active check-ins (en_route / arrived)
--     require sharing_consented = true.

-- ---------------------------------------------------------------------------
-- 1. Extend public.games with optional competition & court location columns
-- ---------------------------------------------------------------------------
alter table public.games add column if not exists is_competition boolean not null default false;
alter table public.games add column if not exists venue_name text;
alter table public.games add column if not exists venue_address text;
alter table public.games add column if not exists venue_lat double precision;
alter table public.games add column if not exists venue_lng double precision;
alter table public.games add column if not exists scheduled_start_at timestamptz;
alter table public.games add column if not exists arrival_buffer_mins integer not null default 20;
alter table public.games add column if not exists traffic_level text not null default 'typical';

alter table public.games drop constraint if exists games_venue_lat_check;
alter table public.games add constraint games_venue_lat_check
  check (venue_lat is null or venue_lat between -90 and 90);

alter table public.games drop constraint if exists games_venue_lng_check;
alter table public.games add constraint games_venue_lng_check
  check (venue_lng is null or venue_lng between -180 and 180);

alter table public.games drop constraint if exists games_arrival_buffer_check;
alter table public.games add constraint games_arrival_buffer_check
  check (arrival_buffer_mins between 0 and 180);

alter table public.games drop constraint if exists games_traffic_level_check;
alter table public.games add constraint games_traffic_level_check
  check (traffic_level in ('light', 'typical', 'heavy'));

-- ---------------------------------------------------------------------------
-- 2. competition_checkins: one compact row per player per game
-- ---------------------------------------------------------------------------
create table if not exists public.competition_checkins (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  player_id uuid references public.game_players (id) on delete set null,
  user_id uuid not null references public.profiles (id) on delete cascade,
  team_side text not null check (team_side in ('home', 'away')),
  player_name text not null check (char_length(trim(player_name)) between 1 and 80),
  lat double precision check (lat is null or lat between -90 and 90),
  lng double precision check (lng is null or lng between -180 and 180),
  eta_minutes integer check (eta_minutes is null or eta_minutes between 0 and 1440),
  distance_km double precision check (distance_km is null or distance_km >= 0),
  status text not null default 'not_started' check (status in ('not_started', 'en_route', 'arrived')),
  sharing_consented boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint competition_checkins_consent_required check (
    status = 'not_started' or sharing_consented = true
  )
);

create unique index if not exists competition_checkins_game_user_uq
  on public.competition_checkins (game_id, user_id);
create index if not exists competition_checkins_game_side_idx
  on public.competition_checkins (game_id, team_side);
create index if not exists competition_checkins_updated_at_idx
  on public.competition_checkins (updated_at);

drop trigger if exists competition_checkins_set_updated_at on public.competition_checkins;
create trigger competition_checkins_set_updated_at before update on public.competition_checkins
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. Strict role-scoped RLS helper & policies
-- ---------------------------------------------------------------------------
create or replace function public.can_view_competition_checkin(
  p_game_id uuid,
  p_team_side text,
  p_user_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with me as (select (select auth.uid()) as uid)
  select
    (select uid from me) is not null
    and (
      -- Own check-in row
      p_user_id = (select uid from me)
      -- Organizer (game creator) sees ALL players across both sides
      or exists (
        select 1 from public.games g
        where g.id = p_game_id and g.created_by = (select uid from me)
      )
      -- Teammate on the exact same side sees only own side
      or exists (
        select 1 from public.game_players gp
        where gp.game_id = p_game_id
          and gp.user_id = (select uid from me)
          and gp.side = p_team_side
      )
      -- Team coach / member (for team games) sees own side ('home'),
      -- unless explicitly assigned to the opposite side in game_players
      or (
        p_team_side = 'home'
        and exists (
          select 1 from public.games g
          join public.team_members tm on tm.team_id = g.team_id
          where g.id = p_game_id
            and g.team_id is not null
            and tm.user_id = (select uid from me)
        )
        and not exists (
          select 1 from public.game_players gp
          where gp.game_id = p_game_id
            and gp.user_id = (select uid from me)
            and gp.side <> 'home'
        )
      )
    );
$$;

revoke all on function public.can_view_competition_checkin(uuid, text, uuid) from public, anon;
grant execute on function public.can_view_competition_checkin(uuid, text, uuid) to authenticated, service_role;

alter table public.competition_checkins enable row level security;

drop policy if exists competition_checkins_select_scoped on public.competition_checkins;
create policy competition_checkins_select_scoped on public.competition_checkins
  for select to authenticated
  using (public.can_view_competition_checkin(game_id, team_side, user_id));

drop policy if exists competition_checkins_insert_own on public.competition_checkins;
create policy competition_checkins_insert_own on public.competition_checkins
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists competition_checkins_update_own on public.competition_checkins;
create policy competition_checkins_update_own on public.competition_checkins
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists competition_checkins_delete_own_or_organizer on public.competition_checkins;
create policy competition_checkins_delete_own_or_organizer on public.competition_checkins
  for delete to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1 from public.games g
      where g.id = game_id and g.created_by = (select auth.uid())
    )
  );

revoke all on public.competition_checkins from anon, public, authenticated;
grant select, insert, update, delete on public.competition_checkins to authenticated;
grant all on public.competition_checkins to service_role;

-- Enable Supabase Realtime WebSocket stream for competition_checkins (idempotent)
do $$
begin
  alter publication supabase_realtime add table public.competition_checkins;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;
