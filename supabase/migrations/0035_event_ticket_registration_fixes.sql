-- 0035_event_ticket_registration_fixes.sql
-- No transaction wrapper (matches 0034). All statements idempotent.
-- NOTE: Apply this migration BEFORE deploying API code that writes
-- issuance_source = 'free_verified' or calls confirm_event_team_payment
-- with a synthesized free_manual reference.

-- ─────────────────────────────────────────────────────────────
-- 1. Widen tickets.issuance_source CHECK to include 'free_verified'
-- ─────────────────────────────────────────────────────────────
DO $$
DECLARE c record;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.tickets'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) ILIKE '%issuance_source%'
  LOOP
    EXECUTE format('ALTER TABLE public.tickets DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE public.tickets
  ADD CONSTRAINT tickets_issuance_source_check
  CHECK (issuance_source IN
    ('paystack_verified', 'host_manual_override', 'free_verified'));

-- ─────────────────────────────────────────────────────────────
-- 2. rename_own_ticket — owner-scoped rename.
-- ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.rename_own_ticket(
  p_ticket_id uuid,
  p_name text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid  uuid := auth.uid();
  v_name text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  v_name := btrim(coalesce(p_name, ''), E' \t\r\n');
  IF length(v_name) < 1 OR length(v_name) > 80 THEN
    RAISE EXCEPTION 'invalid_name' USING ERRCODE = '22023';
  END IF;

  UPDATE public.tickets
  SET attendee_name = v_name,
      updated_at    = now()
  WHERE id = p_ticket_id
    AND user_id = v_uid
    AND deleted_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ticket_not_found' USING ERRCODE = 'P0002';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.rename_own_ticket(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rename_own_ticket(uuid, text) TO authenticated;

-- ─────────────────────────────────────────────────────────────
-- 3. claim_event_staff — set updated_at (no trigger on event_staff),
--    so incremental pulls will see the claim. Blank contacts skipped.
-- ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.claim_event_staff(p_event_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_email  text := '';
  v_handle text := '';
  v_count  integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '28000';
  END IF;

  SELECT regexp_replace(lower(btrim(coalesce(u.email, ''))), '^@+', '')
    INTO v_email
    FROM auth.users u
    WHERE u.id = v_uid;

  SELECT regexp_replace(lower(btrim(coalesce(p.handle, ''))), '^@+', '')
    INTO v_handle
    FROM public.profiles p
    WHERE p.id = v_uid;

  UPDATE public.event_staff
  SET staff_user_id = v_uid,
      updated_at    = now()
  WHERE event_id     = p_event_id
    AND staff_user_id IS NULL
    AND deleted_at    IS NULL
    AND regexp_replace(lower(btrim(coalesce(staff_contact, ''))), '^@+', '') <> ''
    AND (
      (v_email  <> '' AND regexp_replace(lower(btrim(staff_contact)), '^@+', '') = v_email)
      OR
      (v_handle <> '' AND regexp_replace(lower(btrim(staff_contact)), '^@+', '') = v_handle)
    );

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_event_staff(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_event_staff(uuid) TO authenticated, service_role;

-- ─────────────────────────────────────────────────────────────
-- 4. confirm_event_team_payment — paid/refunded checks run BEFORE
--    amount resolution. Non-empty ref resolves
--    snapshot → provided → division fee. Empty ref on pending resolves
--    snapshot → division fee only (ignores p_amount_ngn) and
--    synthesizes free_manual:<id> when 0.
-- ─────────────────────────────────────────────────────────────
create or replace function public.confirm_event_team_payment(
  p_registration_id uuid,
  p_payment_reference text,
  p_amount_ngn integer default null
)
returns public.event_team_registrations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_is_service boolean := public.is_service_role_caller();
  v_ref text := trim(coalesce(p_payment_reference, ''));
  v_reg public.event_team_registrations;
  v_div_row public.event_divisions;
  v_paid_count integer;
  v_amount integer;
begin
  select * into v_reg
  from public.event_team_registrations r
  where r.id = p_registration_id
  for update;

  if not found then
    raise exception 'registration_not_found' using errcode = 'P0002';
  end if;

  if not v_is_service then
    if v_uid is null then
      raise exception 'authentication_required' using errcode = '42501';
    end if;
    if v_reg.delegate_user_id = v_uid then
      raise exception 'cannot_self_confirm_payment' using errcode = '42501';
    end if;
    if not (public.is_event_host(v_reg.event_id) or public.is_accepted_event_organizer(v_reg.event_id)) then
      raise exception 'payment_confirmation_forbidden' using errcode = '42501';
    end if;
  end if;

  -- ── Paid / refunded checks run BEFORE amount resolution. ──────
  -- Invariant: an already-paid row always returns replay or
  -- already_paid, regardless of whether the fee is resolvable.
  if v_reg.payment_status = 'paid' then
    -- Empty ref on a paid row is a "did this free_manual confirm
    -- already happen?" query. Compare against the synthesized
    -- free_manual:<id> reference; anything else → already_paid.
    if char_length(v_ref) = 0 then
      if v_reg.payment_reference = 'free_manual:' || v_reg.id::text then
        return v_reg;
      end if;
      raise exception 'already_paid' using errcode = 'P0001';
    end if;
    if v_reg.payment_reference = v_ref then
      return v_reg;
    end if;
    raise exception 'already_paid' using errcode = 'P0001';
  end if;

  if v_reg.payment_status = 'refunded' then
    raise exception 'registration_refunded' using errcode = 'P0001';
  end if;

  -- ── Pending row: resolve amount + reference. ──────────────────
  select * into v_div_row
  from public.event_divisions d
  where d.event_id = v_reg.event_id and d.division = v_reg.division
  for update;

  if not found then
    raise exception 'division_not_found' using errcode = 'P0002';
  end if;

  if char_length(v_ref) > 0 then
    if char_length(v_ref) > 120 then
      raise exception 'invalid_payment_reference' using errcode = '22023';
    end if;
    v_amount := coalesce(
      v_reg.amount_ngn,
      case when p_amount_ngn is null then null else greatest(0, p_amount_ngn) end,
      v_div_row.entry_fee_ngn
    );
    if v_amount is null then
      raise exception 'amount_required' using errcode = '22023';
    end if;
  else
    -- Empty ref on pending row: resolve from snapshot / division fee
    -- only (ignore p_amount_ngn). Null → amount_required.
    -- Zero → synthesize free_manual:<id>. Nonzero → reject below.
    v_amount := coalesce(v_reg.amount_ngn, v_div_row.entry_fee_ngn);
    if v_amount is null then
      raise exception 'amount_required' using errcode = '22023';
    end if;
    if v_amount = 0 then
      v_ref := 'free_manual:' || v_reg.id::text;
    end if;
  end if;

  if char_length(v_ref) = 0 then
    -- Pending + empty ref + nonzero resolved fee → reject.
    raise exception 'invalid_payment_reference' using errcode = '22023';
  end if;

  select count(*)::int into v_paid_count
  from public.event_team_registrations r
  where r.event_id = v_reg.event_id
    and r.division = v_reg.division
    and r.payment_status = 'paid';

  if v_paid_count >= v_div_row.team_cap then
    raise exception 'division_full' using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.event_team_registrations r
    where r.payment_reference = v_ref and r.id <> v_reg.id
  ) then
    raise exception 'duplicate_payment_reference' using errcode = '23505';
  end if;

  update public.event_team_registrations
     set payment_status = 'paid',
         payment_reference = v_ref,
         amount_ngn = v_amount,
         paid_at = coalesce(paid_at, now()),
         updated_at = now()
   where id = v_reg.id
  returning * into v_reg;

  return v_reg;
end;
$$;

revoke all on function public.confirm_event_team_payment(uuid, text, integer) from public, anon;
grant execute on function public.confirm_event_team_payment(uuid, text, integer) to authenticated, service_role;

-- ─────────────────────────────────────────────────────────────
-- 5. event_ticket_issued_counts — gate by staff/host/organizer,
--    service_role bypass. Counts non-deleted, non-refunded rows
--    (includes pending — matches src/lib/tickets.ts helper and
--     reserve/complete predicates 0034:470-476, 588-594).
--    Snack pack = SNACK_PACK ticket_type OR has_snack_pack.
-- ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.event_ticket_issued_counts(p_event_id uuid)
RETURNS TABLE (
  spectator_reg bigint,
  spectator_vip bigint,
  snack_pack    bigint
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT (
    public.is_service_role_caller()
    OR public.is_event_staff_or_organizer(p_event_id)
  ) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
    SELECT
      count(*) FILTER (WHERE ticket_type = 'SPECTATOR_REG')::bigint,
      count(*) FILTER (WHERE ticket_type = 'SPECTATOR_VIP')::bigint,
      count(*) FILTER (
        WHERE ticket_type = 'SNACK_PACK' OR coalesce(has_snack_pack, false)
      )::bigint
    FROM public.tickets
    WHERE event_id = p_event_id
      AND deleted_at IS NULL
      AND coalesce(payment_status, 'paid') <> 'refunded';
END;
$$;

REVOKE ALL ON FUNCTION public.event_ticket_issued_counts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.event_ticket_issued_counts(uuid) TO authenticated, service_role;
