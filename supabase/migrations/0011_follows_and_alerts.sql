-- goodstat 0011_follows_and_alerts.sql
-- Follow / unfollow (courts, organizers, players, teams) and "Competition started" live alerts.
-- Idempotent: safe to run more than once.
-- Rules:
--   * Users manage only their own user_follows rows. Unfollow is a soft delete (deleted_at)
--     so incremental pulls propagate it to every device.
--   * Only the organizer (games.created_by) can create a competition_alerts row for a game.
--   * Authenticated users read an alert only if they are the organizer, a participating
--     player / team member, or ACTIVELY follow (deleted_at is null) the court, organizer,
--     a participating team or a participating player. Unfollowing stops alert access.
--   * Active followers may read the live game, its players and events (read-only spectator
--     view). Stat writes stay limited to can_score_game (record keeper) as before.

-- ---------------------------------------------------------------------------
-- 1. user_follows
-- ---------------------------------------------------------------------------
create table if not exists public.user_follows (
  id uuid primary key default gen_random_uuid(),
  follower_user_id uuid not null references public.profiles (id) on delete cascade,
  target_type text not null check (target_type in ('court', 'organizer', 'player', 'team')),
  target_id text not null check (char_length(target_id) between 1 and 160),
  target_label text check (target_label is null or char_length(target_label) <= 120),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_follows_unique_target unique (follower_user_id, target_type, target_id)
);
create index if not exists user_follows_follower_idx on public.user_follows (follower_user_id);
create index if not exists user_follows_target_idx on public.user_follows (target_type, target_id);
create index if not exists user_follows_updated_at_idx on public.user_follows (updated_at);

drop trigger if exists user_follows_set_updated_at on public.user_follows;
create trigger user_follows_set_updated_at before update on public.user_follows
  for each row execute function public.set_updated_at();

alter table public.user_follows enable row level security;

drop policy if exists user_follows_select_own on public.user_follows;
create policy user_follows_select_own on public.user_follows for select to authenticated
  using (follower_user_id = (select auth.uid()));
drop policy if exists user_follows_insert_own on public.user_follows;
create policy user_follows_insert_own on public.user_follows for insert to authenticated
  with check (follower_user_id = (select auth.uid()));
drop policy if exists user_follows_update_own on public.user_follows;
create policy user_follows_update_own on public.user_follows for update to authenticated
  using (follower_user_id = (select auth.uid()))
  with check (follower_user_id = (select auth.uid()));
drop policy if exists user_follows_delete_own on public.user_follows;
create policy user_follows_delete_own on public.user_follows for delete to authenticated
  using (follower_user_id = (select auth.uid()));

revoke all on public.user_follows from anon, public, authenticated;
grant select, insert, update, delete on public.user_follows to authenticated;
grant all on public.user_follows to service_role;

-- ---------------------------------------------------------------------------
-- 2. competition_alerts (one row per started game)
-- ---------------------------------------------------------------------------
create table if not exists public.competition_alerts (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  title text check (title is null or char_length(title) <= 120),
  court_name text check (court_name is null or char_length(court_name) <= 120),
  court_key text check (court_key is null or char_length(court_key) <= 160),
  court_keys text[] not null default '{}',
  organizer_user_id uuid not null references public.profiles (id) on delete cascade,
  organizer_name text check (organizer_name is null or char_length(organizer_name) <= 120),
  team_names text[] not null default '{}',
  team_ids text[] not null default '{}',
  player_ids text[] not null default '{}',
  participant_user_ids text[] not null default '{}',
  started_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint competition_alerts_game_uq unique (game_id)
);
create index if not exists competition_alerts_started_at_idx on public.competition_alerts (started_at desc);
create index if not exists competition_alerts_updated_at_idx on public.competition_alerts (updated_at);
create index if not exists competition_alerts_organizer_idx on public.competition_alerts (organizer_user_id);

drop trigger if exists competition_alerts_set_updated_at on public.competition_alerts;
create trigger competition_alerts_set_updated_at before update on public.competition_alerts
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. Helpers (security definer so policies can read follows/players without recursion)
-- ---------------------------------------------------------------------------
create or replace function public.gs_norm_key(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g'));
$$;

-- Does the CURRENT user actively follow this target?
create or replace function public.is_actively_following(p_type text, p_target text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_target is not null and p_target <> '' and exists (
    select 1 from public.user_follows f
    where f.follower_user_id = (select auth.uid())
      and f.target_type = p_type
      and f.target_id = p_target
      and f.deleted_at is null
  );
$$;

-- Does the CURRENT user actively follow the court, organizer, a participating team or a
-- participating player of this game? Keys mirror the client (src/lib/followsAndAlerts.ts):
--   court: lower-cased, whitespace-collapsed court/venue name
--   player: 'u:<user_id>' or 'n:<lower-cased guest name>'
--   team: saved team uuid, or 'l:<lower-cased side label>'
create or replace function public.follows_game_target(p_game_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null and exists (
    select 1
    from public.games g
    where g.id = p_game_id
      and (
        public.is_actively_following('organizer', g.created_by::text)
        or public.is_actively_following('court', public.gs_norm_key(coalesce(nullif(btrim(g.venue_name), ''), g.court_name)))
        or public.is_actively_following('court', public.gs_norm_key(g.court_name))
        or (g.team_id is not null and public.is_actively_following('team', g.team_id::text))
        or public.is_actively_following('team', 'l:' || public.gs_norm_key(g.home_label))
        or public.is_actively_following('team', 'l:' || public.gs_norm_key(g.away_label))
        or exists (
          select 1 from public.teams t
          where public.gs_norm_key(t.name) in (public.gs_norm_key(g.home_label), public.gs_norm_key(g.away_label))
            and public.gs_norm_key(t.name) <> ''
            and public.is_actively_following('team', t.id::text)
        )
        or exists (
          select 1 from public.game_players gp
          where gp.game_id = g.id
            and (
              (gp.user_id is not null and public.is_actively_following('player', 'u:' || gp.user_id::text))
              or (public.gs_norm_key(gp.guest_name) <> '' and public.is_actively_following('player', 'n:' || public.gs_norm_key(gp.guest_name)))
            )
        )
      )
  );
$$;

-- Organizer, participant (existing can_access_game) or active follower.
create or replace function public.can_watch_game(p_game_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.can_access_game(p_game_id) or public.follows_game_target(p_game_id);
$$;

revoke all on function public.gs_norm_key(text) from public, anon;
revoke all on function public.is_actively_following(text, text) from public, anon;
revoke all on function public.follows_game_target(uuid) from public, anon;
revoke all on function public.can_watch_game(uuid) from public, anon;
grant execute on function public.gs_norm_key(text) to authenticated, service_role;
grant execute on function public.is_actively_following(text, text) to authenticated, service_role;
grant execute on function public.follows_game_target(uuid) to authenticated, service_role;
grant execute on function public.can_watch_game(uuid) to authenticated, service_role;

alter table public.competition_alerts enable row level security;

drop policy if exists competition_alerts_select_scoped on public.competition_alerts;
create policy competition_alerts_select_scoped on public.competition_alerts
  for select to authenticated
  using (
    organizer_user_id = (select auth.uid())
    or (select auth.uid())::text = any (participant_user_ids)
    or public.can_access_game(game_id)
    or public.follows_game_target(game_id)
  );

-- Only the game's organizer can announce that it started.
drop policy if exists competition_alerts_insert_organizer on public.competition_alerts;
create policy competition_alerts_insert_organizer on public.competition_alerts
  for insert to authenticated
  with check (
    organizer_user_id = (select auth.uid())
    and exists (select 1 from public.games g where g.id = game_id and g.created_by = (select auth.uid()))
  );

drop policy if exists competition_alerts_update_organizer on public.competition_alerts;
create policy competition_alerts_update_organizer on public.competition_alerts
  for update to authenticated
  using (organizer_user_id = (select auth.uid()))
  with check (
    organizer_user_id = (select auth.uid())
    and exists (select 1 from public.games g where g.id = game_id and g.created_by = (select auth.uid()))
  );

drop policy if exists competition_alerts_delete_organizer on public.competition_alerts;
create policy competition_alerts_delete_organizer on public.competition_alerts
  for delete to authenticated
  using (organizer_user_id = (select auth.uid()));

revoke all on public.competition_alerts from anon, public, authenticated;
grant select, insert, update, delete on public.competition_alerts to authenticated;
grant all on public.competition_alerts to service_role;

-- ---------------------------------------------------------------------------
-- 4. Read-only spectator access for active followers (SELECT only; writes unchanged)
-- ---------------------------------------------------------------------------
drop policy if exists games_select_follower on public.games;
create policy games_select_follower on public.games for select to authenticated
  using (public.follows_game_target(id));

drop policy if exists game_players_select_follower on public.game_players;
create policy game_players_select_follower on public.game_players for select to authenticated
  using (public.follows_game_target(game_id));

drop policy if exists game_events_select_follower on public.game_events;
create policy game_events_select_follower on public.game_events for select to authenticated
  using (public.follows_game_target(game_id));

-- ---------------------------------------------------------------------------
-- 5. Realtime: one lightweight channel on competition_alerts for signed-in users
-- ---------------------------------------------------------------------------
do $$
begin
  alter publication supabase_realtime add table public.competition_alerts;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;
