-- goodstat 0001_initial_schema.sql
-- Offline-first basketball pickup stats. Idempotent: safe to run more than once.
-- Rules enforced here:
--   * Local stats only (no external feeds).
--   * Only the team owner can add people to a team: no join codes anywhere.
--     Membership is created only by accepting an invite (accept_team_invite).
--   * Pickup games have games.team_id = null.
--   * Incremental sync: every synced table has updated_at + index, and triggers
--     bump updated_at on UPDATE so "updated_at > cursor" pulls never miss rows.
--   * Zero anon-callable SECURITY DEFINER functions.


-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.set_updated_at() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  handle text unique,
  display_name text,
  position text check (position is null or position in ('PG','SG','SF','PF','C')),
  height_cm smallint check (height_cm is null or height_cm between 100 and 260),
  jersey_number smallint check (jersey_number is null or jersey_number between 0 and 99),
  bio text,
  avatar_url text,
  plan_tier text not null default 'free' check (plan_tier in ('free','pro')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint profiles_handle_format check (handle is null or handle ~ '^[a-z0-9_]{3,20}$')
);
create index if not exists profiles_updated_at_idx on public.profiles (updated_at);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, nullif(new.raw_user_meta_data ->> 'display_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- plan_tier can only be changed by the billing webhook (service role), never by the user.
create or replace function public.protect_plan_tier()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.plan_tier is distinct from old.plan_tier
     and coalesce((select auth.role()), '') not in ('service_role', '') then
    raise exception 'plan_tier is managed by billing';
  end if;
  return new;
end;
$$;
revoke all on function public.protect_plan_tier() from public, anon, authenticated;

drop trigger if exists profiles_protect_plan_tier on public.profiles;
create trigger profiles_protect_plan_tier before update on public.profiles
  for each row execute function public.protect_plan_tier();

-- ---------------------------------------------------------------------------
-- teams (NO join_code column, by design)
-- ---------------------------------------------------------------------------
create table if not exists public.teams (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  short_name text check (short_name is null or char_length(short_name) <= 5),
  city text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists teams_owner_id_idx on public.teams (owner_id);
create index if not exists teams_updated_at_idx on public.teams (updated_at);

drop trigger if exists teams_set_updated_at on public.teams;
create trigger teams_set_updated_at before update on public.teams
  for each row execute function public.set_updated_at();

create table if not exists public.team_members (
  team_id uuid not null references public.teams (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  role text not null default 'member' check (role in ('owner','member')),
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (team_id, user_id)
);
create index if not exists team_members_user_id_idx on public.team_members (user_id);
create index if not exists team_members_updated_at_idx on public.team_members (updated_at);

drop trigger if exists team_members_set_updated_at on public.team_members;
create trigger team_members_set_updated_at before update on public.team_members
  for each row execute function public.set_updated_at();

-- Owner is automatically a member with role 'owner'.
create or replace function public.add_owner_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.team_members (team_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict (team_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists teams_add_owner_membership on public.teams;
create trigger teams_add_owner_membership after insert on public.teams
  for each row execute function public.add_owner_membership();

-- ---------------------------------------------------------------------------
-- team_invites: owner invites by handle or email; invitee accepts/declines
-- ---------------------------------------------------------------------------
create table if not exists public.team_invites (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id) on delete cascade,
  invited_by uuid not null references public.profiles (id) on delete cascade,
  invitee_email text,
  invitee_handle text,
  invitee_user_id uuid references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted','declined','revoked')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint team_invites_target check (invitee_email is not null or invitee_handle is not null or invitee_user_id is not null),
  constraint team_invites_email_format check (invitee_email is null or invitee_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$')
);
create index if not exists team_invites_team_id_idx on public.team_invites (team_id);
create index if not exists team_invites_invitee_user_id_idx on public.team_invites (invitee_user_id);
create index if not exists team_invites_updated_at_idx on public.team_invites (updated_at);
create unique index if not exists team_invites_one_pending_per_user
  on public.team_invites (team_id, invitee_user_id) where status = 'pending' and invitee_user_id is not null;

drop trigger if exists team_invites_set_updated_at on public.team_invites;
create trigger team_invites_set_updated_at before update on public.team_invites
  for each row execute function public.set_updated_at();

-- Resolve handle/email to a user id at creation; force invited_by/status.
create or replace function public.prepare_team_invite()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.status := 'pending';
  new.responded_at := null;
  new.invited_by := coalesce((select auth.uid()), new.invited_by);
  if new.invitee_handle is not null then
    new.invitee_handle := lower(trim(leading '@' from trim(new.invitee_handle)));
  end if;
  if new.invitee_email is not null then
    new.invitee_email := lower(trim(new.invitee_email));
  end if;
  if new.invitee_user_id is null and new.invitee_handle is not null then
    select p.id into new.invitee_user_id from public.profiles p where p.handle = new.invitee_handle;
  end if;
  if new.invitee_user_id is null and new.invitee_email is not null then
    select u.id into new.invitee_user_id from auth.users u where lower(u.email) = new.invitee_email;
  end if;
  if new.invitee_user_id is not null and new.invitee_user_id = (select t.owner_id from public.teams t where t.id = new.team_id) then
    raise exception 'owner is already on the team';
  end if;
  if new.invitee_user_id is not null and exists (
    select 1 from public.team_members m where m.team_id = new.team_id and m.user_id = new.invitee_user_id
  ) then
    raise exception 'user is already a team member';
  end if;
  return new;
end;
$$;

drop trigger if exists team_invites_prepare on public.team_invites;
create trigger team_invites_prepare before insert on public.team_invites
  for each row execute function public.prepare_team_invite();

-- Status transitions: pending -> accepted|declined (invitee), pending -> revoked (owner).
create or replace function public.guard_team_invite_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if new.team_id <> old.team_id or new.invited_by <> old.invited_by
     or new.invitee_user_id is distinct from old.invitee_user_id
     or new.invitee_email is distinct from old.invitee_email
     or new.invitee_handle is distinct from old.invitee_handle then
    raise exception 'invite target cannot be changed';
  end if;
  if new.status = old.status then
    return new;
  end if;
  if old.status <> 'pending' then
    raise exception 'invite is no longer pending';
  end if;
  if v_uid is not null then
    if new.status = 'revoked' and not public.is_team_owner(old.team_id) then
      raise exception 'only the team owner can revoke an invite';
    end if;
    if new.status in ('accepted','declined') and old.invitee_user_id is distinct from v_uid then
      raise exception 'only the invited player can respond to an invite';
    end if;
  end if;
  new.responded_at := now();
  return new;
end;
$$;

drop trigger if exists team_invites_guard_update on public.team_invites;
create trigger team_invites_guard_update before update on public.team_invites
  for each row execute function public.guard_team_invite_update();

-- Accepting an invite is the ONLY way a non-owner joins a team.
create or replace function public.accept_team_invite(p_invite_id uuid)
returns public.team_invites
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_inv public.team_invites;
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;
  select * into v_inv from public.team_invites where id = p_invite_id for update;
  if not found then
    raise exception 'invite not found';
  end if;
  if v_inv.invitee_user_id is distinct from v_uid then
    raise exception 'only the invited player can accept this invite';
  end if;
  if v_inv.status <> 'pending' then
    raise exception 'invite is no longer pending';
  end if;
  update public.team_invites set status = 'accepted' where id = p_invite_id returning * into v_inv;
  insert into public.team_members (team_id, user_id, role)
  values (v_inv.team_id, v_uid, 'member')
  on conflict (team_id, user_id) do nothing;
  return v_inv;
end;
$$;

create or replace function public.decline_team_invite(p_invite_id uuid)
returns public.team_invites
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_inv public.team_invites;
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;
  update public.team_invites set status = 'declined'
   where id = p_invite_id and invitee_user_id = v_uid and status = 'pending'
   returning * into v_inv;
  if not found then
    raise exception 'invite not found, not yours, or no longer pending';
  end if;
  return v_inv;
end;
$$;

create or replace function public.revoke_team_invite(p_invite_id uuid)
returns public.team_invites
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv public.team_invites;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated';
  end if;
  update public.team_invites i set status = 'revoked'
   where i.id = p_invite_id and i.status = 'pending' and public.is_team_owner(i.team_id)
   returning * into v_inv;
  if not found then
    raise exception 'invite not found, not your team, or no longer pending';
  end if;
  return v_inv;
end;
$$;

-- Link email invites made before the invitee signed up, once they have an account.
create or replace function public.claim_email_invites()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := (select auth.uid());
  v_email text;
  v_count integer;
begin
  if v_uid is null then
    raise exception 'not authenticated';
  end if;
  select lower(u.email) into v_email from auth.users u where u.id = v_uid;
  update public.team_invites set invitee_user_id = v_uid
   where invitee_user_id is null and status = 'pending' and invitee_email = v_email;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Access helpers (tables now exist)
-- ---------------------------------------------------------------------------
-- Is the current user the owner of this team? SECURITY DEFINER so policies on
-- teams/team_members do not recurse into each other.
create or replace function public.is_team_owner(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.teams t
    where t.id = p_team_id and t.owner_id = (select auth.uid())
  );
$$;

create or replace function public.is_team_member(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.team_members m
    where m.team_id = p_team_id and m.user_id = (select auth.uid())
  );
$$;

-- ---------------------------------------------------------------------------
-- games / game_players / game_events
-- ---------------------------------------------------------------------------
create table if not exists public.games (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references public.profiles (id) on delete cascade,
  team_id uuid references public.teams (id) on delete set null, -- null = pickup game
  title text,
  court_name text,
  played_at timestamptz not null default now(),
  status text not null default 'scheduled' check (status in ('scheduled','live','completed')),
  home_score integer not null default 0 check (home_score >= 0),
  away_score integer not null default 0 check (away_score >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists games_created_by_idx on public.games (created_by);
create index if not exists games_team_id_idx on public.games (team_id);
create index if not exists games_updated_at_idx on public.games (updated_at);

drop trigger if exists games_set_updated_at on public.games;
create trigger games_set_updated_at before update on public.games
  for each row execute function public.set_updated_at();

create table if not exists public.game_players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references public.games (id) on delete cascade,
  user_id uuid references public.profiles (id) on delete set null, -- null = guest with no account
  guest_name text,
  side text not null default 'home' check (side in ('home','away')),
  jersey_number smallint check (jersey_number is null or jersey_number between 0 and 99),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint game_players_identity check (user_id is not null or guest_name is not null)
);
create unique index if not exists game_players_game_user_uq on public.game_players (game_id, user_id) where user_id is not null;
create index if not exists game_players_user_id_idx on public.game_players (user_id);
create index if not exists game_players_updated_at_idx on public.game_players (updated_at);

drop trigger if exists game_players_set_updated_at on public.game_players;
create trigger game_players_set_updated_at before update on public.game_players
  for each row execute function public.set_updated_at();

-- Append-only stat events. client_id makes batched offline replays idempotent.
create table if not exists public.game_events (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null unique,
  game_id uuid not null references public.games (id) on delete cascade,
  game_player_id uuid not null references public.game_players (id) on delete cascade,
  recorded_by uuid not null references public.profiles (id) on delete cascade,
  event_type text not null check (event_type in (
    'fg2_made','fg2_miss','fg3_made','fg3_miss','ft_made','ft_miss',
    'reb_off','reb_def','ast','stl','blk','tov','pf'
  )),
  period smallint check (period is null or period between 1 and 10),
  occurred_at timestamptz not null default now(),
  voided boolean not null default false, -- undo = void, so the change syncs incrementally
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists game_events_game_id_idx on public.game_events (game_id);
create index if not exists game_events_game_player_id_idx on public.game_events (game_player_id);
create index if not exists game_events_updated_at_idx on public.game_events (updated_at);

drop trigger if exists game_events_set_updated_at on public.game_events;
create trigger game_events_set_updated_at before update on public.game_events
  for each row execute function public.set_updated_at();

-- Can the current user see/record this game?
create or replace function public.can_access_game(p_game_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.games g
    where g.id = p_game_id
      and (
        g.created_by = (select auth.uid())
        or (g.team_id is not null and public.is_team_member(g.team_id))
        or exists (select 1 from public.game_players gp where gp.game_id = g.id and gp.user_id = (select auth.uid()))
      )
  );
$$;

create or replace function public.can_score_game(p_game_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.games g
    where g.id = p_game_id
      and (g.created_by = (select auth.uid()) or (g.team_id is not null and public.is_team_owner(g.team_id)))
  );
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.team_invites enable row level security;
alter table public.games enable row level security;
alter table public.game_players enable row level security;
alter table public.game_events enable row level security;

-- profiles: signed-in users can read profiles (needed to invite by handle); edit only own.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (true);
drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- teams
drop policy if exists teams_select on public.teams;
create policy teams_select on public.teams for select to authenticated
  using (owner_id = (select auth.uid()) or public.is_team_member(id));
drop policy if exists teams_insert_owner on public.teams;
create policy teams_insert_owner on public.teams for insert to authenticated
  with check (owner_id = (select auth.uid()));
drop policy if exists teams_update_owner on public.teams;
create policy teams_update_owner on public.teams for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists teams_delete_owner on public.teams;
create policy teams_delete_owner on public.teams for delete to authenticated
  using (owner_id = (select auth.uid()));

-- team_members: readable by teammates. No client INSERT at all: membership comes
-- only from the owner trigger or accept_team_invite().
drop policy if exists team_members_select on public.team_members;
create policy team_members_select on public.team_members for select to authenticated
  using (user_id = (select auth.uid()) or public.is_team_member(team_id) or public.is_team_owner(team_id));
drop policy if exists team_members_delete on public.team_members;
create policy team_members_delete on public.team_members for delete to authenticated
  using (role <> 'owner' and (public.is_team_owner(team_id) or user_id = (select auth.uid())));

-- team_invites
drop policy if exists team_invites_select on public.team_invites;
create policy team_invites_select on public.team_invites for select to authenticated
  using (public.is_team_owner(team_id) or invitee_user_id = (select auth.uid()));
drop policy if exists team_invites_insert_owner on public.team_invites;
create policy team_invites_insert_owner on public.team_invites for insert to authenticated
  with check (public.is_team_owner(team_id) and invited_by = (select auth.uid()));
-- Direct updates only let the owner revoke; accept/decline go through the RPCs.
drop policy if exists team_invites_update_owner_revoke on public.team_invites;
create policy team_invites_update_owner_revoke on public.team_invites for update to authenticated
  using (public.is_team_owner(team_id) and status = 'pending')
  with check (public.is_team_owner(team_id) and status in ('pending','revoked'));

-- games
drop policy if exists games_select on public.games;
-- Uses the row's own columns (not a lookup by id) so INSERT ... RETURNING works.
create policy games_select on public.games for select to authenticated
  using (
    created_by = (select auth.uid())
    or (team_id is not null and public.is_team_member(team_id))
    or exists (
      select 1 from public.game_players gp
      where gp.game_id = games.id and gp.user_id = (select auth.uid())
    )
  );
drop policy if exists games_insert_own on public.games;
create policy games_insert_own on public.games for insert to authenticated
  with check (created_by = (select auth.uid()) and (team_id is null or public.is_team_member(team_id)));
drop policy if exists games_update on public.games;
create policy games_update on public.games for update to authenticated
  using (public.can_score_game(id))
  with check (public.can_score_game(id) and (team_id is null or public.is_team_member(team_id)));
drop policy if exists games_delete on public.games;
create policy games_delete on public.games for delete to authenticated
  using (public.can_score_game(id));

-- game_players
drop policy if exists game_players_select on public.game_players;
create policy game_players_select on public.game_players for select to authenticated
  using (public.can_access_game(game_id));
drop policy if exists game_players_write on public.game_players;
create policy game_players_write on public.game_players for insert to authenticated
  with check (public.can_score_game(game_id));
drop policy if exists game_players_update on public.game_players;
create policy game_players_update on public.game_players for update to authenticated
  using (public.can_score_game(game_id)) with check (public.can_score_game(game_id));
drop policy if exists game_players_delete on public.game_players;
create policy game_players_delete on public.game_players for delete to authenticated
  using (public.can_score_game(game_id));

-- game_events
drop policy if exists game_events_select on public.game_events;
create policy game_events_select on public.game_events for select to authenticated
  using (public.can_access_game(game_id));
drop policy if exists game_events_insert on public.game_events;
create policy game_events_insert on public.game_events for insert to authenticated
  with check (public.can_score_game(game_id) and recorded_by = (select auth.uid()));
drop policy if exists game_events_update on public.game_events;
create policy game_events_update on public.game_events for update to authenticated
  using (public.can_score_game(game_id)) with check (public.can_score_game(game_id));

-- ---------------------------------------------------------------------------
-- Grants: anon gets nothing. authenticated gets only what RLS needs.
-- ---------------------------------------------------------------------------
revoke all on public.profiles, public.teams, public.team_members, public.team_invites,
  public.games, public.game_players, public.game_events from anon, public;

grant select, insert, update on public.profiles to authenticated;
grant select, insert, update, delete on public.teams to authenticated;
grant select, delete on public.team_members to authenticated;
grant select, insert on public.team_invites to authenticated;
grant update (status) on public.team_invites to authenticated;
grant select, insert, update, delete on public.games to authenticated;
grant select, insert, update, delete on public.game_players to authenticated;
grant select, insert on public.game_events to authenticated;
grant update (voided) on public.game_events to authenticated;

-- SECURITY DEFINER functions: never callable by anon.
revoke all on function public.is_team_owner(uuid) from public, anon;
revoke all on function public.is_team_member(uuid) from public, anon;
revoke all on function public.can_access_game(uuid) from public, anon;
revoke all on function public.can_score_game(uuid) from public, anon;
revoke all on function public.accept_team_invite(uuid) from public, anon;
revoke all on function public.decline_team_invite(uuid) from public, anon;
revoke all on function public.revoke_team_invite(uuid) from public, anon;
revoke all on function public.claim_email_invites() from public, anon;
revoke all on function public.handle_new_user() from public, anon, authenticated;
revoke all on function public.add_owner_membership() from public, anon, authenticated;
revoke all on function public.prepare_team_invite() from public, anon, authenticated;
revoke all on function public.guard_team_invite_update() from public, anon, authenticated;

grant execute on function public.is_team_owner(uuid) to authenticated;
grant execute on function public.is_team_member(uuid) to authenticated;
grant execute on function public.can_access_game(uuid) to authenticated;
grant execute on function public.can_score_game(uuid) to authenticated;
grant execute on function public.accept_team_invite(uuid) to authenticated;
grant execute on function public.decline_team_invite(uuid) to authenticated;
grant execute on function public.revoke_team_invite(uuid) to authenticated;
grant execute on function public.claim_email_invites() to authenticated;

-- ---------------------------------------------------------------------------
-- Realtime: only game tables, and the client subscribes only for the active game.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'game_events') then
      alter publication supabase_realtime add table public.game_events;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'games') then
      alter publication supabase_realtime add table public.games;
    end if;
  end if;
end $$;
