-- goodstat 0022_observability_retention.sql
-- Delete error_logs and analytics_events older than 30 days so these tables
-- do not grow without bound. Idempotent and safe to run more than once.

create or replace function public.prune_observability_logs()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.error_logs
  where created_at < now() - interval '30 days';

  delete from public.analytics_events
  where created_at < now() - interval '30 days';
end;
$$;

revoke all on function public.prune_observability_logs() from public;
grant execute on function public.prune_observability_logs() to service_role;

-- Optional: schedule daily at 03:00 UTC if pg_cron is available.
-- Uncomment the block below after enabling the pg_cron extension in Supabase.
--
-- create extension if not exists pg_cron with schema extensions;
-- select cron.schedule(
--   'prune-observability-logs',
--   '0 3 * * *',
--   $$select public.prune_observability_logs()$$
-- );
