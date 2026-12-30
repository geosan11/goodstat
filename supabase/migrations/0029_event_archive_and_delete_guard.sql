-- goodstat 0029_event_archive_and_delete_guard.sql
-- Event deletion vs. archive-to-history:
--   * Paid / ticketed / played events can NEVER be hard-deleted (RLS policy + trigger).
--   * Empty draft/unstarted events can still be deleted by the host.
--   * archive_event(p_event_id) moves a completed event into read-only Event History
--     (status = 'completed', archived_at = now()).
-- Idempotent: safe to re-run.

alter table public.events add column if not exists archived_at timestamptz;

-- True when an event "went through": paid registrations (player or team),
-- issued tickets, or started/completed bracket games.
create or replace function public.event_has_paid_or_logged(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    exists (
      select 1 from public.event_registrations r
      where r.event_id = p_event_id
        and r.deleted_at is null
        and r.payment_status = 'paid'
        and r.payment_method <> 'free'
    )
    or exists (
      select 1 from public.event_team_registrations r
      where r.event_id = p_event_id
        and r.payment_status = 'paid'
    )
    or exists (
      select 1 from public.tickets t
      where t.event_id = p_event_id
        and t.deleted_at is null
        and t.payment_status = 'paid'
    )
    or exists (
      select 1 from public.bracket_matches b
      where b.event_id = p_event_id
        and b.deleted_at is null
        and (b.linked_game_id is not null or b.status <> 'scheduled')
    );
$$;

revoke all on function public.event_has_paid_or_logged(uuid) from public, anon;
grant execute on function public.event_has_paid_or_logged(uuid) to authenticated, service_role;

-- Last line of defence: even a direct/service-role DELETE cannot wipe a paid,
-- ticketed, played, archived or completed event.
create or replace function public.guard_event_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'completed'
     or old.archived_at is not null
     or public.event_has_paid_or_logged(old.id) then
    raise exception 'event_has_paid_or_logged_records' using errcode = 'P0001';
  end if;
  return old;
end;
$$;

revoke all on function public.guard_event_delete() from public, anon, authenticated;

drop trigger if exists events_guard_delete on public.events;
create trigger events_guard_delete before delete on public.events
  for each row execute function public.guard_event_delete();

-- Keep archived events read-only: completing stamps archived_at, and archived
-- events cannot be un-archived or moved back to another status.
create or replace function public.events_guard_archive_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'completed' and new.archived_at is null then
    new.archived_at := coalesce(old.archived_at, now());
  end if;
  if old.archived_at is not null then
    if new.archived_at is null then
      raise exception 'archived_event_read_only' using errcode = 'P0001';
    end if;
    if new.status <> 'completed' then
      raise exception 'archived_event_read_only' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.events_guard_archive_update() from public, anon, authenticated;

drop trigger if exists events_guard_archive_update on public.events;
create trigger events_guard_archive_update before update on public.events
  for each row execute function public.events_guard_archive_update();

-- Hosts can delete only events that have not gone through.
drop policy if exists events_delete_host on public.events;
create policy events_delete_host on public.events for delete to authenticated
  using (
    host_user_id = (select auth.uid())
    and status <> 'completed'
    and archived_at is null
    and not public.event_has_paid_or_logged(id)
  );

-- Archived events cannot be edited through client updates (archive_event RPC bypasses RLS).
drop policy if exists events_update_host on public.events;
create policy events_update_host on public.events for update to authenticated
  using (host_user_id = (select auth.uid()) and archived_at is null)
  with check (host_user_id = (select auth.uid()));

-- Archive / End Event RPC: host or accepted co-organizer moves an event into History.
create or replace function public.archive_event(p_event_id uuid)
returns public.events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_event public.events;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  select * into v_event
  from public.events e
  where e.id = p_event_id
  for update;
  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;
  if v_event.deleted_at is not null then
    raise exception 'event_deleted' using errcode = 'P0001';
  end if;
  if v_event.host_user_id <> v_uid and not public.is_accepted_event_organizer(p_event_id) then
    raise exception 'not_event_organizer' using errcode = '42501';
  end if;
  update public.events
     set status = 'completed',
         archived_at = coalesce(archived_at, now()),
         updated_at = now()
   where id = p_event_id
  returning * into v_event;
  return v_event;
end;
$$;

revoke all on function public.archive_event(uuid) from public, anon;
grant execute on function public.archive_event(uuid) to authenticated, service_role;
