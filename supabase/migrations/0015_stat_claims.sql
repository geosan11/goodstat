-- 0015: Bench Statman "Claim Your Stats" tokens & public preview / atomic claim RPCs.
-- Idempotent: safe to re-apply.
-- Security model:
--   * public.stat_claims has RLS enabled and ZERO direct table grants for anon.
--   * Authenticated creators can create, update, or delete (revoke) their own unclaimed claims,
--     and read claims they created or claimed.
--   * Anyone possessing the exact unguessable token (anon or authenticated) can preview that
--     single claim via get_stat_claim_by_token(p_token) without exposing table scans.
--   * An authenticated user can claim an unclaimed token once atomically via claim_stat_token(p_token, p_claimed_player_id),
--     which also links public.game_players.user_id when the player row exists and is unclaimed.

create table if not exists public.stat_claims (
  id uuid primary key default gen_random_uuid(),
  token text not null unique check (char_length(token) >= 12 and char_length(token) <= 64),
  game_id uuid not null references public.games(id) on delete cascade,
  player_id uuid not null,
  player_name text not null,
  court_name text,
  game_title text,
  game_date timestamptz not null default now(),
  stats_snapshot jsonb not null default '{}'::jsonb,
  created_by uuid not null references public.profiles(id) on delete cascade,
  claimed_by_user_id uuid references public.profiles(id) on delete set null,
  claimed_player_id uuid,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists stat_claims_game_id_idx on public.stat_claims (game_id);
create index if not exists stat_claims_created_by_idx on public.stat_claims (created_by);
create index if not exists stat_claims_claimed_by_idx on public.stat_claims (claimed_by_user_id);
create index if not exists stat_claims_updated_at_idx on public.stat_claims (updated_at);

drop trigger if exists stat_claims_set_updated_at on public.stat_claims;
create trigger stat_claims_set_updated_at before update on public.stat_claims
  for each row execute function public.set_updated_at();

alter table public.stat_claims enable row level security;

revoke all on public.stat_claims from public, anon;
grant select, insert, update, delete on public.stat_claims to authenticated;
grant all on public.stat_claims to service_role;

drop policy if exists stat_claims_select_own on public.stat_claims;
create policy stat_claims_select_own on public.stat_claims
  for select to authenticated
  using (created_by = auth.uid() or claimed_by_user_id = auth.uid());

drop policy if exists stat_claims_insert_creator on public.stat_claims;
create policy stat_claims_insert_creator on public.stat_claims
  for insert to authenticated
  with check (
    created_by = auth.uid()
    and claimed_by_user_id is null
    and claimed_at is null
  );

drop policy if exists stat_claims_update_creator on public.stat_claims;
create policy stat_claims_update_creator on public.stat_claims
  for update to authenticated
  using (created_by = auth.uid() and claimed_by_user_id is null)
  with check (created_by = auth.uid() and claimed_by_user_id is null);

drop policy if exists stat_claims_delete_creator on public.stat_claims;
create policy stat_claims_delete_creator on public.stat_claims
  for delete to authenticated
  using (created_by = auth.uid() and claimed_by_user_id is null);

create or replace function public.get_stat_claim_by_token(p_token text)
returns table (
  id uuid,
  token text,
  game_id uuid,
  player_id uuid,
  player_name text,
  court_name text,
  game_title text,
  game_date timestamptz,
  stats_snapshot jsonb,
  created_by uuid,
  claimed_by_user_id uuid,
  claimed_player_id uuid,
  claimed_at timestamptz,
  created_at timestamptz,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    sc.id, sc.token, sc.game_id, sc.player_id, sc.player_name,
    sc.court_name, sc.game_title, sc.game_date, sc.stats_snapshot,
    sc.created_by, sc.claimed_by_user_id, sc.claimed_player_id,
    sc.claimed_at, sc.created_at, sc.updated_at
  from public.stat_claims sc
  where sc.token = p_token
  limit 1;
$$;

revoke all on function public.get_stat_claim_by_token(text) from public;
grant execute on function public.get_stat_claim_by_token(text) to anon, authenticated, service_role;

create or replace function public.claim_stat_token(
  p_token text,
  p_claimed_player_id uuid default null
)
returns public.stat_claims
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_claim public.stat_claims;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;

  update public.stat_claims
  set
    claimed_by_user_id = v_uid,
    claimed_player_id = coalesce(p_claimed_player_id, player_id),
    claimed_at = now(),
    updated_at = now()
  where token = p_token
    and claimed_by_user_id is null
  returning * into v_claim;

  if not found then
    if exists (select 1 from public.stat_claims where token = p_token) then
      raise exception 'already_claimed' using errcode = 'P0001';
    end if;
    raise exception 'claim_not_found' using errcode = 'P0002';
  end if;

  update public.game_players
  set user_id = v_uid, updated_at = now()
  where id = v_claim.player_id
    and game_id = v_claim.game_id
    and user_id is null;

  return v_claim;
end;
$$;

revoke all on function public.claim_stat_token(text, uuid) from public, anon;
grant execute on function public.claim_stat_token(text, uuid) to authenticated, service_role;
