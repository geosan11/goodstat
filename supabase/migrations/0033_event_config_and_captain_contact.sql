-- goodstat 0033_event_config_and_captain_contact.sql
-- Move remaining event display/payment configuration into the event row and store
-- the required team captain contact details. Idempotent: safe to re-run.

alter table public.events
  add column if not exists prize_percent integer not null default 50,
  add column if not exists roster_min_players integer not null default 7,
  add column if not exists roster_max_players integer not null default 10,
  add column if not exists ticket_benefit_reg text not null default 'General admission and gate entry.',
  add column if not exists ticket_benefit_vip text not null default 'Front-row seat and priority gate entry.',
  add column if not exists ticket_benefit_snack text not null default 'One court-side fuel pack (snack + drink).',
  add column if not exists max_tickets_per_order integer not null default 10;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'events_roster_7_10_chk' and conrelid = 'public.events'::regclass) then
    alter table public.events
      add constraint events_roster_7_10_chk
      check (roster_min_players between 7 and 10 and roster_max_players between 7 and 10 and roster_max_players >= roster_min_players);
  end if;
end $$;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'events_prize_percent_chk' and conrelid = 'public.events'::regclass) then
    alter table public.events
      add constraint events_prize_percent_chk check (prize_percent in (50, 70));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'events_max_tickets_per_order_chk' and conrelid = 'public.events'::regclass) then
    alter table public.events
      add constraint events_max_tickets_per_order_chk check (max_tickets_per_order between 1 and 50);
  end if;
end $$;

alter table public.event_team_registrations
  add column if not exists captain_email text,
  add column if not exists captain_phone text;

-- Captain contact is required when creating a pending team registration.
drop function if exists public.create_event_team_registration(uuid, text, text);

create or replace function public.create_event_team_registration(
  p_event_id uuid,
  p_division text,
  p_team_name text,
  p_captain_email text,
  p_captain_phone text
)
returns public.event_team_registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_div text := lower(trim(coalesce(p_division, '')));
  v_name text := trim(coalesce(p_team_name, ''));
  v_email text := lower(trim(coalesce(p_captain_email, '')));
  v_phone text := regexp_replace(coalesce(p_captain_phone, ''), '[\s()-]', '', 'g');
  v_event public.events;
  v_div_row public.event_divisions;
  v_paid_count integer;
  v_row public.event_team_registrations;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;
  if char_length(v_div) < 1 or char_length(v_div) > 40 then
    raise exception 'invalid_division' using errcode = '22023';
  end if;
  if char_length(v_name) < 1 or char_length(v_name) > 80 then
    raise exception 'invalid_team_name' using errcode = '22023';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'captain_email_invalid' using errcode = '22023';
  end if;
  if v_phone !~ '^(\+234|234|0)[789][01][0-9]{8}$' then
    raise exception 'captain_phone_invalid' using errcode = '22023';
  end if;

  select * into v_event
  from public.events e
  where e.id = p_event_id and e.deleted_at is null;

  if not found then
    raise exception 'event_not_found' using errcode = 'P0002';
  end if;
  if v_event.status <> 'open' then
    raise exception 'event_closed' using errcode = 'P0001';
  end if;
  if v_event.event_date <= now() then
    raise exception 'event_started' using errcode = 'P0001';
  end if;

  -- Lock division row to serialize cap checks across concurrent registrations/payments.
  select * into v_div_row
  from public.event_divisions d
  where d.event_id = p_event_id and d.division = v_div
  for update;

  if not found then
    raise exception 'division_not_found' using errcode = 'P0002';
  end if;

  select count(*)::int into v_paid_count
  from public.event_team_registrations r
  where r.event_id = p_event_id
    and r.division = v_div
    and r.payment_status = 'paid';

  if v_paid_count >= v_div_row.team_cap then
    raise exception 'division_full' using errcode = 'P0001';
  end if;

  insert into public.event_team_registrations (
    event_id, division, team_name, delegate_user_id, payment_status, amount_ngn, invite_token,
    captain_email, captain_phone
  ) values (
    p_event_id, v_div, v_name, v_uid, 'pending', v_div_row.entry_fee_ngn, public.generate_team_invite_token(),
    v_email, v_phone
  )
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.create_event_team_registration(uuid, text, text, text, text) from public, anon;
grant execute on function public.create_event_team_registration(uuid, text, text, text, text) to authenticated, service_role;
