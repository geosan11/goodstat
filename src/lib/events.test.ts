import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addChecklistItemLocal,
  createEventLocal,
  db,
  inviteEventOrganizerLocal,
  recordOrganizerPayoutLocal,
  registerForEventLocal,
  removeEventOrganizerLocal,
  respondToOrganizerInviteLocal,
  toggleChecklistItemLocal,
  updateChecklistItemBudgetLocal,
  updateOrganizerBankDetailsLocal,
  updateRegistrationPaymentLocal,
} from '../db/dexie'
import {
  buildEventCode,
  computeEventPool,
  DEFAULT_CHECKLIST_ITEMS,
  formatNaira,
  generateRegistrationNumber,
  initiateOrganizerPaystackTransfer,
  startEventTicketCheckout,
  startTeamRegistrationCheckout,
  matchesOrganizerInvite,
} from './events'

async function resetEventTables() {
  await db.transaction(
    'rw',
    [db.events, db.event_registrations, db.event_organizers, db.event_checklist_items, db.sync_queue],
    async () => {
      await db.events.clear()
      await db.event_registrations.clear()
      await db.event_organizers.clear()
      await db.event_checklist_items.clear()
      await db.sync_queue.clear()
    },
  )
}

describe('Event Registration, Co-Organizer Invites & Payouts', () => {
  beforeEach(async () => {
    await resetEventTables()
  })

  it('formats Naira amounts cleanly and builds deterministic event codes', () => {
    expect(formatNaira(15000)).toBe('₦15,000')
    expect(formatNaira(0)).toBe('₦0')
    expect(formatNaira(-5000)).toBe('-₦5,000')
    expect(buildEventCode('goodStat Lagos Launch Cup', '2026-12-30T09:00:00Z')).toBe('LAGO26')
    expect(buildEventCode('Rowe Park Classic', '2027-01-15T09:00:00Z')).toBe('RPC27')
  })

  it('generates collision-safe sequential registration numbers', () => {
    const first = generateRegistrationNumber('LAG26', [])
    expect(first).toBe('GS-LAG26-001')
    const second = generateRegistrationNumber('LAG26', [first])
    expect(second).toBe('GS-LAG26-002')
    const skipped = generateRegistrationNumber('LAG26', ['GS-LAG26-001', 'GS-LAG26-005'])
    expect(skipped).toBe('GS-LAG26-006')
  })

  it('creates an event with default checklist items and computes pool metrics', async () => {
    const ev = await createEventLocal({
      host_user_id: 'host-1',
      host_name: 'Sanni',
      title: 'goodStat Lagos Launch Cup',
      court_name: 'Rowe Park, Yaba',
      event_date: '2026-12-30T09:00:00.000Z',
      registration_fee_ngn: 5000,
      max_players: 20,
      jersey_notes: 'Burgundy & white jerseys included',
    })

    const checklist = await db.event_checklist_items.where('event_id').equals(ev.id).sortBy('sort_order')
    expect(checklist).toHaveLength(DEFAULT_CHECKLIST_ITEMS.length)
    expect(checklist.map((c) => c.label)).toContain('Court booked')
    expect(checklist.map((c) => c.label)).toContain('Shirts & jerseys ordered')

    const pool = computeEventPool(ev, [], [], checklist)
    expect(pool.targetPoolNgn).toBe(100000)
    expect(pool.collectedNgn).toBe(0)
    expect(pool.spotsRemaining).toBe(20)
    expect(pool.isFull).toBe(false)
  })

  it('registers players with unique registration numbers, enforces capacity, and tracks payments', async () => {
    const ev = await createEventLocal({
      host_user_id: 'host-1',
      title: 'Yaba 3x3',
      court_name: 'Rowe Park',
      event_date: '2026-12-30T09:00:00.000Z',
      registration_fee_ngn: 5000,
      max_players: 2,
    })

    const r1 = await registerForEventLocal({
      event_id: ev.id,
      user_id: 'player-1',
      player_name: 'Chidi Okafor',
      phone: '08031112222',
      jersey_size: 'L',
      preferred_position: 1,
    })
    expect(r1.registration_number).toMatch(/^GS-/)
    expect(r1.registration_number.endsWith('-001')).toBe(true)
    expect(r1.payment_status).toBe('pending')

    // Duplicate registration by same user is blocked
    await expect(
      registerForEventLocal({
        event_id: ev.id,
        user_id: 'player-1',
        player_name: 'Chidi Okafor',
        jersey_size: 'L',
        preferred_position: 1,
      }),
    ).rejects.toThrow(/already registered/i)

    const r2 = await registerForEventLocal({
      event_id: ev.id,
      user_id: 'player-2',
      player_name: 'Kemi Adeyemi',
      jersey_size: 'M',
      preferred_position: 2,
    })
    expect(r2.registration_number.endsWith('-002')).toBe(true)
    expect(r2.registration_number).not.toBe(r1.registration_number)

    // Capacity check (max_players = 2)
    await expect(
      registerForEventLocal({
        event_id: ev.id,
        user_id: 'player-3',
        player_name: 'Tobi',
        jersey_size: 'XL',
        preferred_position: 5,
      }),
    ).rejects.toThrow(/max capacity/i)

    // Mark player 1 paid
    const paid1 = await updateRegistrationPaymentLocal({
      registration_id: r1.id,
      payment_status: 'paid',
      payment_reference: 'GTB-0042',
      actorUserId: 'host-1',
    })
    expect(paid1?.payment_status).toBe('paid')
    expect(paid1?.payment_reference).toBe('GTB-0042')
    expect(paid1?.paid_at).toBeTruthy()

    const regs = await db.event_registrations.where('event_id').equals(ev.id).toArray()
    const pool = computeEventPool(ev, regs)
    expect(pool.paidCount).toBe(1)
    expect(pool.pendingCount).toBe(1)
    expect(pool.collectedNgn).toBe(5000)
    expect(pool.pendingPoolNgn).toBe(5000)
    expect(pool.isFull).toBe(true)
  })

  it('auto-marks free events as paid upon registration', async () => {
    const ev = await createEventLocal({
      host_user_id: 'host-1',
      title: 'Community Run',
      court_name: 'Surulere Court',
      event_date: '2026-12-30T09:00:00.000Z',
      registration_fee_ngn: 0,
      max_players: 12,
    })
    const reg = await registerForEventLocal({
      event_id: ev.id,
      user_id: 'player-1',
      player_name: 'Dayo',
      jersey_size: 'M',
      preferred_position: 3,
    })
    expect(reg.payment_status).toBe('paid')
    expect(reg.payment_method).toBe('free')
    expect(reg.amount_ngn).toBe(0)
  })

  it('supports co-organizer invites, Accept / Decline transitions, and identity matching', async () => {
    const ev = await createEventLocal({
      host_user_id: 'host-1',
      title: 'Lagos Launch Cup',
      court_name: 'Rowe Park',
      event_date: '2026-12-30T09:00:00.000Z',
      registration_fee_ngn: 5000,
      max_players: 24,
    })

    const inv1 = await inviteEventOrganizerLocal({
      event_id: ev.id,
      host_user_id: 'host-1',
      invitee_name: 'Tunde Balogun',
      invitee_contact: '@Tunde',
      role: 'Court Coordinator',
      agreed_payout_ngn: 20000,
    })
    expect(inv1.invite_status).toBe('pending')
    expect(inv1.invitee_contact).toBe('tunde')

    // Matches by handle regardless of @ or case
    expect(matchesOrganizerInvite(inv1, { handle: '@TUNDE' })).toBe(true)
    expect(matchesOrganizerInvite(inv1, { handle: 'someoneelse' })).toBe(false)

    // Duplicate invite blocked
    await expect(
      inviteEventOrganizerLocal({
        event_id: ev.id,
        host_user_id: 'host-1',
        invitee_name: 'Tunde Again',
        invitee_contact: 'tunde',
        role: 'Logistics',
        agreed_payout_ngn: 10000,
      }),
    ).rejects.toThrow(/already been invited/i)

    // Cannot mark pending organizer as paid before acceptance
    await expect(
      recordOrganizerPayoutLocal({
        organizer_id: inv1.id,
        payout_status: 'paid',
        payout_reference: 'TRF-1',
      }),
    ).rejects.toThrow(/accepted/i)

    // Accept invite
    const accepted = await respondToOrganizerInviteLocal({
      organizer_id: inv1.id,
      invite_status: 'accepted',
      responder_user_id: 'user-tunde',
    })
    expect(accepted?.invite_status).toBe('accepted')
    expect(accepted?.invitee_user_id).toBe('user-tunde')

    // Invite a second organizer and decline with a note
    const inv2 = await inviteEventOrganizerLocal({
      event_id: ev.id,
      host_user_id: 'host-1',
      invitee_name: 'Bola',
      invitee_contact: 'bola@court.ng',
      role: 'Ref Lead',
      agreed_payout_ngn: 15000,
    })
    const declined = await respondToOrganizerInviteLocal({
      organizer_id: inv2.id,
      invite_status: 'declined',
      responder_user_id: 'user-bola',
      decline_note: 'Traveling that weekend',
    })
    expect(declined?.invite_status).toBe('declined')
    expect(declined?.decline_note).toBe('Traveling that weekend')

    // Host can soft-remove an organizer
    await removeEventOrganizerLocal(inv2.id)
    const afterRemove = await db.event_organizers.get(inv2.id)
    expect(afterRemove?.deleted_at).toBeTruthy()
  })

  it('records organizer payouts, bank details, checklist budgets, and computes net pool accurately', async () => {
    const ev = await createEventLocal({
      host_user_id: 'host-1',
      title: 'Lagos Launch Cup',
      court_name: 'Rowe Park',
      event_date: '2026-12-30T09:00:00.000Z',
      registration_fee_ngn: 10000,
      max_players: 20,
    })

    // 10 players register and pay -> ₦100,000 collected
    for (let i = 1; i <= 10; i++) {
      const r = await registerForEventLocal({
        event_id: ev.id,
        user_id: 'p-' + i,
        player_name: 'Player ' + i,
        jersey_size: 'L',
        preferred_position: ((i % 5) + 1) as 1 | 2 | 3 | 4 | 5,
      })
      await updateRegistrationPaymentLocal({ registration_id: r.id, payment_status: 'paid', actorUserId: 'host-1' })
    }

    // 1 accepted organizer @ ₦20,000, paid manually
    const org = await inviteEventOrganizerLocal({
      event_id: ev.id,
      host_user_id: 'host-1',
      invitee_name: 'Tunde',
      invitee_contact: 'tunde@court.ng',
      role: 'Court Coordinator',
      agreed_payout_ngn: 20000,
    })
    await respondToOrganizerInviteLocal({ organizer_id: org.id, invite_status: 'accepted', responder_user_id: 'u-tunde' })
    const banked = await updateOrganizerBankDetailsLocal({
      organizer_id: org.id,
      bank_name: 'GTBank',
      bank_account_number: '0123456789',
      bank_account_name: 'Tunde Balogun',
    })
    expect(banked?.bank_name).toBe('GTBank')

    const paidOrg = await recordOrganizerPayoutLocal({
      organizer_id: org.id,
      payout_status: 'paid',
      payout_method: 'manual',
      payout_reference: 'TRF-9001',
    })
    expect(paidOrg?.payout_status).toBe('paid')
    expect(paidOrg?.payout_reference).toBe('TRF-9001')

    // Update checklist budgets: Court ₦30,000 (completed) + Jerseys ₦35,000 + Custom item ₦5,000 = ₦70,000
    const items = await db.event_checklist_items.where('event_id').equals(ev.id).sortBy('sort_order')
    await updateChecklistItemBudgetLocal(items[0].id, 30000)
    await toggleChecklistItemLocal(items[0].id)
    await updateChecklistItemBudgetLocal(items[1].id, 35000)
    await addChecklistItemLocal({ event_id: ev.id, label: 'Photographer', budget_ngn: 5000 })

    const [regs, orgs, chk] = await Promise.all([
      db.event_registrations.where('event_id').equals(ev.id).toArray(),
      db.event_organizers.where('event_id').equals(ev.id).toArray(),
      db.event_checklist_items.where('event_id').equals(ev.id).toArray(),
    ])
    const pool = computeEventPool(ev, regs, orgs, chk)
    expect(pool.collectedNgn).toBe(100000)
    expect(pool.agreedPayoutsNgn).toBe(20000)
    expect(pool.paidPayoutsNgn).toBe(20000)
    expect(pool.unpaidPayoutsNgn).toBe(0)
    expect(pool.checklistBudgetNgn).toBe(70000)
    expect(pool.checklistCompletedCount).toBe(1)
    expect(pool.checklistTotalCount).toBe(5)
    // Net pool = 100,000 - 20,000 - 70,000 = 10,000
    expect(pool.netPoolNgn).toBe(10000)
    expect(pool.cashOnHandNgn).toBe(80000)
  })

  it('starts real event ticket checkout through /api/paystack/initialize with no client amount', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ authorization_url: 'https://checkout.paystack.com/abc' }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const res = await startEventTicketCheckout('jwt-token', {
        eventId: 'ev-1',
        ticketType: 'SPECTATOR_VIP',
        attendeeName: 'Tunde',
        hasSnackPack: true,
      })
      expect(res).toEqual({ ok: true, authorizationUrl: 'https://checkout.paystack.com/abc', status: 200 })
      const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
      expect(url).toBe('/api/paystack/initialize')
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer jwt-token')
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      expect(body).toMatchObject({
        product: 'event_ticket',
        event_id: 'ev-1',
        ticket_type: 'SPECTATOR_VIP',
        attendee_name: 'Tunde',
        has_snack_pack: true,
      })
      expect(body).not.toHaveProperty('amount')
      expect(body).not.toHaveProperty('amount_kobo')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('starts team registration checkout and surfaces server errors', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ code: 'CHECKOUT_BLOCKED', error: 'division_full' }), { status: 409 }))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const res = await startTeamRegistrationCheckout('jwt-token', {
        registrationId: 'reg-1',
        eventId: 'ev-1',
        captainEmail: 'captain@example.com',
        captainPhone: '08031234567',
      })
      expect(res).toEqual({ ok: false, notConfigured: false, error: 'division_full', status: 409 })
      const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as Record<string, unknown>
      expect(body).toMatchObject({ product: 'event_team_registration', registration_id: 'reg-1' })
      expect(body).not.toHaveProperty('amount')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('requires sign-in before starting any event checkout', async () => {
    const res = await startEventTicketCheckout(null, { eventId: 'ev-1', ticketType: 'SNACK_PACK', attendeeName: 'Tunde' })
    expect(res.ok).toBe(false)
    expect(res.error).toContain('Sign in')
  })

  it('reports honest manual_required fallback for organizer payouts', () => {
    const transfer = initiateOrganizerPaystackTransfer({ organizerName: 'Tunde', amountNgn: 20000 })
    expect(transfer.mode).toBe('manual_required')
    expect(transfer.message).toContain('Mark Paid')
  })
})
