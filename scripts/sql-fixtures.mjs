// scripts/sql-fixtures.mjs
// Minimal seed for the behavioural suite. Does not import from sql-test.mjs.
// Satisfies both legacy (pre-0034) and current division constraints.

export async function buildFixture(db) {
  const IDS = {
    hostId:          '00000000-0000-0000-0000-000000000001',
    delegateId:      '00000000-0000-0000-0000-000000000002',
    eventId:         '00000000-0000-0000-0000-000000000010',
    divFee5000Id:    '00000000-0000-0000-0000-000000000020', // entry_fee_ngn = 5000
    divNullFeeId:    '00000000-0000-0000-0000-000000000021', // entry_fee_ngn = null
    divZeroFeeId:    '00000000-0000-0000-0000-000000000022', // entry_fee_ngn = 0
    regSnap10000Id:  '00000000-0000-0000-0000-000000000030', // snapshot 10000, div 5000
    regNullSnapDiv5k:'00000000-0000-0000-0000-000000000031', // null snap, div 5000
    regNullSnapDiv5k2:'00000000-0000-0000-0000-000000000032',// null snap, div 5000
    regAllNullId:    '00000000-0000-0000-0000-000000000033', // null snap, div null → amount_required
    regFreeManualId: '00000000-0000-0000-0000-000000000034', // null snap, div 0 → free_manual
    regFeePendingId: '00000000-0000-0000-0000-000000000035', // null snap, div 5000 → reject empty ref
    regPaystackReplayId: '00000000-0000-0000-0000-000000000036', // snapshot 10000, div 5000
  };

  // Auth users — different host vs delegate so cannot_self_confirm_payment
  // does not fire on host-authenticated tests.
  await db.query(
    `insert into auth.users (id, email) values
       ($1, 'host@test.local'),
       ($2, 'delegate@test.local')`,
    [IDS.hostId, IDS.delegateId],
  );
  // Profile trigger from 0001 creates public.profiles rows.

  // Event — open, future, event_code 2-16 chars.
  await db.query(
    `insert into public.events
       (id, host_user_id, title, event_code, court_name, event_date, status)
     values ($1, $2, 'Behavioural Test Event', 'BHV001',
             'Test Court', now() + interval '7 days', 'open')`,
    [IDS.eventId, IDS.hostId],
  );

  // Divisions — satisfy both legacy and post-0034 constraints.
  const division = (id, name, fee) => db.query(
    `insert into public.event_divisions
       (id, event_id, division, entry_fee_ngn, team_cap,
        min_players, max_players, coach_counts_toward_cap)
     values ($1, $2, $3, $4, 16, 7, 10, true)`,
    [id, IDS.eventId, name, fee],
  );
  await division(IDS.divFee5000Id, 'open-fee', 5000);
  await division(IDS.divNullFeeId, 'open-null', null);
  await division(IDS.divZeroFeeId, 'open-zero', 0);

  // Registrations — all delegate_user_id = delegateId (not host).
  // payment_reference left null so paid/replay paths start clean.
  const reg = (id, division, amount_ngn) => db.query(
    `insert into public.event_team_registrations
       (id, event_id, division, delegate_user_id, team_name,
        amount_ngn, payment_status, payment_reference)
     values ($1, $2, $3, $4, $6, $5, 'pending', null)`,
    [id, IDS.eventId, division, IDS.delegateId, amount_ngn, 'Team ' + String(id).slice(-6)],
  );
  await reg(IDS.regSnap10000Id,   'open-fee',  10000);
  await reg(IDS.regNullSnapDiv5k, 'open-fee',  null);
  await reg(IDS.regNullSnapDiv5k2,'open-fee',  null);
  await reg(IDS.regAllNullId,     'open-null', null);
  await reg(IDS.regFreeManualId,  'open-zero', null);
  await reg(IDS.regFeePendingId,  'open-fee',  null);
  await reg(IDS.regPaystackReplayId, 'open-fee', 10000);

  return IDS;
}
