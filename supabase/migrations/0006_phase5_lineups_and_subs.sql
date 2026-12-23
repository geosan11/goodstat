-- goodstat 0006_phase5_lineups_and_subs.sql
-- Demo additions: manual no-signup rosters with starters/bench (on_court),
-- optional per-game-player avatar, and optional side labels (e.g. Younger Guys / Veterans).
-- Idempotent: safe to run more than once. No new grants: anon still has zero access.

alter table public.game_players add column if not exists on_court boolean not null default true;
alter table public.game_players add column if not exists avatar_url text;

alter table public.games add column if not exists home_label text;
alter table public.games add column if not exists away_label text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'game_players_avatar_url_len_check' and conrelid = 'public.game_players'::regclass) then
    alter table public.game_players add constraint game_players_avatar_url_len_check
      check (avatar_url is null or char_length(avatar_url) <= 60000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'games_side_labels_len_check' and conrelid = 'public.games'::regclass) then
    alter table public.games add constraint games_side_labels_len_check
      check ((home_label is null or char_length(home_label) <= 30) and (away_label is null or char_length(away_label) <= 30));
  end if;
end $$;

create index if not exists game_players_game_on_court_idx on public.game_players (game_id, on_court);

-- Keep existing access model: authenticated only, governed by existing RLS policies.
revoke all on public.game_players from anon, public;
revoke all on public.games from anon, public;
