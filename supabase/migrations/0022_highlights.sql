-- 0022: Highlights (15-second max video clips, likes, comments, and Storage bucket).
-- Safe to re-run. Storage section is skipped when the storage schema is absent (e.g. local PGlite tests).
-- NOTE: Not applied to the live project yet; the app isolates highlight queries and handles missing tables gracefully.

create table if not exists public.highlights (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  video_path text not null,
  caption text check (caption is null or char_length(caption) <= 300),
  game_id uuid references public.games(id) on delete set null,
  duration_seconds numeric not null check (duration_seconds > 0 and duration_seconds <= 15),
  created_at timestamptz not null default now()
);

create index if not exists highlights_created_at_id_idx
  on public.highlights (created_at desc, id desc);

create index if not exists highlights_user_id_idx
  on public.highlights (user_id, created_at desc);

alter table public.highlights enable row level security;

drop policy if exists highlights_select_authenticated on public.highlights;
create policy highlights_select_authenticated on public.highlights
  for select to authenticated
  using (true);

drop policy if exists highlights_insert_own on public.highlights;
create policy highlights_insert_own on public.highlights
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists highlights_update_own on public.highlights;
create policy highlights_update_own on public.highlights
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists highlights_delete_own on public.highlights;
create policy highlights_delete_own on public.highlights
  for delete to authenticated
  using (user_id = (select auth.uid()));

create table if not exists public.highlight_likes (
  highlight_id uuid not null references public.highlights(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (highlight_id, user_id),
  constraint highlight_likes_highlight_user_unique unique (highlight_id, user_id)
);

create index if not exists highlight_likes_highlight_id_idx
  on public.highlight_likes (highlight_id);

alter table public.highlight_likes enable row level security;

drop policy if exists highlight_likes_select_authenticated on public.highlight_likes;
create policy highlight_likes_select_authenticated on public.highlight_likes
  for select to authenticated
  using (true);

drop policy if exists highlight_likes_insert_own on public.highlight_likes;
create policy highlight_likes_insert_own on public.highlight_likes
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists highlight_likes_delete_own on public.highlight_likes;
create policy highlight_likes_delete_own on public.highlight_likes
  for delete to authenticated
  using (user_id = (select auth.uid()));

create table if not exists public.highlight_comments (
  id uuid primary key default gen_random_uuid(),
  highlight_id uuid not null references public.highlights(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(trim(body)) >= 1 and char_length(body) <= 500),
  created_at timestamptz not null default now()
);

create index if not exists highlight_comments_highlight_id_idx
  on public.highlight_comments (highlight_id, created_at asc);

alter table public.highlight_comments enable row level security;

drop policy if exists highlight_comments_select_authenticated on public.highlight_comments;
create policy highlight_comments_select_authenticated on public.highlight_comments
  for select to authenticated
  using (true);

drop policy if exists highlight_comments_insert_own on public.highlight_comments;
create policy highlight_comments_insert_own on public.highlight_comments
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists highlight_comments_delete_own on public.highlight_comments;
create policy highlight_comments_delete_own on public.highlight_comments
  for delete to authenticated
  using (user_id = (select auth.uid()));


create table if not exists public.highlight_shares (
  id uuid primary key default gen_random_uuid(),
  highlight_id uuid not null references public.highlights(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create index if not exists highlight_shares_highlight_id_idx
  on public.highlight_shares (highlight_id);

alter table public.highlight_shares enable row level security;

drop policy if exists highlight_shares_select_authenticated on public.highlight_shares;
create policy highlight_shares_select_authenticated on public.highlight_shares
  for select to authenticated
  using (true);

drop policy if exists highlight_shares_insert_own on public.highlight_shares;
create policy highlight_shares_insert_own on public.highlight_shares
  for insert to authenticated
  with check (user_id = (select auth.uid()));

-- Storage bucket "highlights" + policies, only where Supabase Storage is installed.
do $$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values (
    'highlights',
    'highlights',
    true,
    12582912,
    array['video/mp4', 'video/quicktime', 'video/webm']
  )
  on conflict (id) do update
    set public = excluded.public,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

  execute 'drop policy if exists highlights_storage_public_read on storage.objects';
  execute $p$
    create policy highlights_storage_public_read on storage.objects
      for select
      using (bucket_id = 'highlights')
  $p$;

  execute 'drop policy if exists highlights_storage_owner_insert on storage.objects';
  execute $p$
    create policy highlights_storage_owner_insert on storage.objects
      for insert to authenticated
      with check (
        bucket_id = 'highlights'
        and (storage.foldername(name))[1] = auth.uid()::text
      )
  $p$;

  execute 'drop policy if exists highlights_storage_owner_update on storage.objects';
  execute $p$
    create policy highlights_storage_owner_update on storage.objects
      for update to authenticated
      using (
        bucket_id = 'highlights'
        and (storage.foldername(name))[1] = auth.uid()::text
      )
      with check (
        bucket_id = 'highlights'
        and (storage.foldername(name))[1] = auth.uid()::text
      )
  $p$;

  execute 'drop policy if exists highlights_storage_owner_delete on storage.objects';
  execute $p$
    create policy highlights_storage_owner_delete on storage.objects
      for delete to authenticated
      using (
        bucket_id = 'highlights'
        and (storage.foldername(name))[1] = auth.uid()::text
      )
  $p$;
end $$;
