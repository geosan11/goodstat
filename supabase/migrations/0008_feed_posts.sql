-- 0008: Feed posts (home/feed page where players drop posts and court information).
-- Offline-first: clients write locally (Dexie feed_posts) and push in batches; pulls use
-- "updated_at > cursor". Deletes are soft (deleted_at) so incremental pulls propagate them.
-- Idempotent: safe to re-apply.

create table if not exists public.feed_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references auth.users (id) on delete cascade,
  author_name text check (author_name is null or char_length(author_name) <= 60),
  body text not null check (char_length(body) between 1 and 1000),
  category text not null default 'general' check (category in ('court_info', 'run_alert', 'game_recap', 'general')),
  court_name text check (court_name is null or char_length(court_name) <= 80),
  -- Optional link to a game. No FK: games are private to their players, and the
  -- embedded score is a snapshot taken by the author when posting.
  game_id uuid,
  game_title text check (game_title is null or char_length(game_title) <= 120),
  game_home_score integer check (game_home_score is null or game_home_score >= 0),
  game_away_score integer check (game_away_score is null or game_away_score >= 0),
  game_status text check (game_status is null or game_status in ('scheduled', 'live', 'completed')),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists feed_posts_updated_at_idx on public.feed_posts (updated_at);
create index if not exists feed_posts_created_at_idx on public.feed_posts (created_at desc);
create index if not exists feed_posts_author_idx on public.feed_posts (author_id);

drop trigger if exists feed_posts_set_updated_at on public.feed_posts;
create trigger feed_posts_set_updated_at before update on public.feed_posts
  for each row execute function public.set_updated_at();

alter table public.feed_posts enable row level security;

-- Signed-in players can read the feed.
drop policy if exists feed_posts_select on public.feed_posts;
create policy feed_posts_select on public.feed_posts for select to authenticated using (true);

-- Authors can post only as themselves.
drop policy if exists feed_posts_insert_own on public.feed_posts;
create policy feed_posts_insert_own on public.feed_posts for insert to authenticated
  with check (author_id = (select auth.uid()));

-- Authors can edit / soft-delete only their own posts.
drop policy if exists feed_posts_update_own on public.feed_posts;
create policy feed_posts_update_own on public.feed_posts for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()));

drop policy if exists feed_posts_delete_own on public.feed_posts;
create policy feed_posts_delete_own on public.feed_posts for delete to authenticated
  using (author_id = (select auth.uid()));

revoke all on public.feed_posts from anon, public;
revoke all on public.feed_posts from authenticated;
grant select, insert, update, delete on public.feed_posts to authenticated;
grant all on public.feed_posts to service_role;
