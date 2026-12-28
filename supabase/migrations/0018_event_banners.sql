-- 0018: optional event banner / flyer image.
-- Adds events.banner_url and a public "event-banners" Storage bucket.
-- Safe to re-run. The storage section is skipped when the storage schema is absent.
-- NOTE: not applied to the live project yet; the app keeps banner_url local until it is.

alter table public.events add column if not exists banner_url text;

-- Storage bucket + policies, only where Supabase Storage is installed.
do $$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values (
    'event-banners',
    'event-banners',
    true,
    5242880,
    array['image/jpeg', 'image/png', 'image/webp']
  )
  on conflict (id) do update
    set public = excluded.public,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

  execute 'drop policy if exists event_banners_public_read on storage.objects';
  execute $p$
    create policy event_banners_public_read on storage.objects
      for select
      using (bucket_id = 'event-banners')
  $p$;

  execute 'drop policy if exists event_banners_owner_insert on storage.objects';
  execute $p$
    create policy event_banners_owner_insert on storage.objects
      for insert to authenticated
      with check (
        bucket_id = 'event-banners'
        and split_part(name, '/', 1) = (select auth.uid())::text
      )
  $p$;

  execute 'drop policy if exists event_banners_owner_update on storage.objects';
  execute $p$
    create policy event_banners_owner_update on storage.objects
      for update to authenticated
      using (
        bucket_id = 'event-banners'
        and split_part(name, '/', 1) = (select auth.uid())::text
      )
      with check (
        bucket_id = 'event-banners'
        and split_part(name, '/', 1) = (select auth.uid())::text
      )
  $p$;

  execute 'drop policy if exists event_banners_owner_delete on storage.objects';
  execute $p$
    create policy event_banners_owner_delete on storage.objects
      for delete to authenticated
      using (
        bucket_id = 'event-banners'
        and split_part(name, '/', 1) = (select auth.uid())::text
      )
  $p$;
end $$;
