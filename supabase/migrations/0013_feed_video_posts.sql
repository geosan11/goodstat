-- 0013: 15-second Feed video posts.
-- Adds optional video columns to public.feed_posts and (when the Supabase storage
-- schema exists) a public "feed-videos" bucket with owner-scoped write policies.
-- Idempotent: safe to re-apply. Runs cleanly on Supabase and on plain Postgres/PGlite
-- (the storage section is skipped when the storage schema is absent).

alter table public.feed_posts add column if not exists video_url text;
alter table public.feed_posts add column if not exists video_poster_url text;
alter table public.feed_posts add column if not exists video_duration_sec numeric(4,1);

alter table public.feed_posts drop constraint if exists feed_posts_video_duration_sec_check;
alter table public.feed_posts add constraint feed_posts_video_duration_sec_check
  check (video_duration_sec is null or (video_duration_sec > 0 and video_duration_sec <= 15.5));

-- A video post may have no caption. Text-only posts still need 1..1000 characters.
do $$
declare c text;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.feed_posts'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%body%'
  loop
    execute format('alter table public.feed_posts drop constraint %I', c);
  end loop;
end $$;

alter table public.feed_posts add constraint feed_posts_body_check
  check (
    char_length(body) <= 1000
    and (char_length(body) >= 1 or video_duration_sec is not null)
  );

-- Storage bucket + policies, only where Supabase Storage is installed.
do $$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values (
    'feed-videos',
    'feed-videos',
    true,
    15728640,
    array['video/mp4', 'video/webm', 'video/quicktime', 'image/jpeg']
  )
  on conflict (id) do update
    set public = excluded.public,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

  execute 'drop policy if exists feed_videos_public_read on storage.objects';
  execute $p$
    create policy feed_videos_public_read on storage.objects
      for select
      using (bucket_id = 'feed-videos')
  $p$;

  execute 'drop policy if exists feed_videos_owner_insert on storage.objects';
  execute $p$
    create policy feed_videos_owner_insert on storage.objects
      for insert to authenticated
      with check (
        bucket_id = 'feed-videos'
        and split_part(name, '/', 1) = (select auth.uid())::text
      )
  $p$;

  execute 'drop policy if exists feed_videos_owner_update on storage.objects';
  execute $p$
    create policy feed_videos_owner_update on storage.objects
      for update to authenticated
      using (
        bucket_id = 'feed-videos'
        and split_part(name, '/', 1) = (select auth.uid())::text
      )
      with check (
        bucket_id = 'feed-videos'
        and split_part(name, '/', 1) = (select auth.uid())::text
      )
  $p$;

  execute 'drop policy if exists feed_videos_owner_delete on storage.objects';
  execute $p$
    create policy feed_videos_owner_delete on storage.objects
      for delete to authenticated
      using (
        bucket_id = 'feed-videos'
        and split_part(name, '/', 1) = (select auth.uid())::text
      )
  $p$;
end $$;
