import { beforeEach, describe, expect, it } from 'vitest'
import {
  advanceBracketFromGameLocal,
  createEventLocal,
  db,
  generateEventBracketLocal,
  issueEventTicketLocal,
  launchBracketMatchGameLocal,
  markBracketMatchForfeitLocal,
  redeemEventTicketLocal,
  registerForEventLocal,
  swapBracketR16SlotsLocal,
  updateRegistrationPaymentLocal,
} from '../db/dexie'
import {
  buildQrPayload,
  computeTournamentProgress,
  mergeTicketRedemptionAuthority,
  parseQrPayload,
  CREATION_DEFAULT_TICKET_PRICE_REG_NGN,
  CREATION_DEFAULT_TICKET_PRICE_VIP_NGN,
  CREATION_DEFAULT_TICKET_PRICE_SNACK_NGN,
  validatePassOffline,
  verifyTicketPayloadHmac,
} from './tickets'
import { hmacSha256Hex } from './hmac'
import type { EventTicket } from './types'

async function resetDb() {
  await db.delete()
  await db.open()
}

async function seedPaidTeams(eventId: string, hostId: string, count: number) {
  for (let i = 1; i <= count; i++) {
    const reg = await registerForEventLocal({
      event_id: eventId,
      user_id: 'player-' + i,
      player_name: 'Team ' + i,
      jersey_size: 'L',
      preferred_position: ((i % 5) + 1) as 1 | 2 | 3 | 4 | 5,
    })
    await updateRegistrationPaymentLocal({
      registration_id: reg.id,
      payment_status: 'paid',
      payment_method: 'manual',
      actorUserId: hostId,
      auditNote: 'test seed',
    })
  }
}

describe('tournament security must-fixes', () => {
  beforeEach(async () => {
    await resetDb()
  })

  it('1) blocks non-host payment flips and self-mint; audited host + paystack paths work; spectators stay off roster', async () => {
    const hostId = 'host-1'
    const ev = await createEventLocal({
      host_user_id: hostId,
      title: 'Jan 2 Cup',
      court_name: 'Rowe Park',
      event_date: '2026-01-02T10:00:00.000Z',
      registration_fee_ngn: 20000,
      max_players: 16,
    })
    const reg = await registerForEventLocal({
      event_id: ev.id,
      user_id: 'player-1',
      player_name: 'Lagos Ballers',
      jersey_size: 'L',
      preferred_position: 1,
    })

    await expect(
      updateRegistrationPaymentLocal({
        registration_id: reg.id,
        payment_status: 'paid',
        actorUserId: 'random-user',
      }),
    ).rejects.toThrow(/host|co-organizer/i)

    const stillPending = await db.event_registrations.get(reg.id)
    expect(stillPending?.payment_status).toBe('pending')

    await expect(
      issueEventTicketLocal({
        event_id: ev.id,
        user_id: 'random-user',
        attendee_name: 'Hacker',
        ticket_type: 'SPECTATOR_VIP',
        amount_ngn: 2500,
        issuance_source: 'host_manual_override',
        issued_by: 'random-user',
      }),
    ).rejects.toThrow(/host|co-organizer/i)

    await expect(
      issueEventTicketLocal({
        event_id: ev.id,
        user_id: 'buyer-1',
        attendee_name: 'Buyer',
        ticket_type: 'SPECTATOR_REG',
        amount_ngn: 1000,
        issuance_source: 'paystack_verified',
        // missing paystack_reference
      }),
    ).rejects.toThrow(/Paystack reference/i)

    const paid = await updateRegistrationPaymentLocal({
      registration_id: reg.id,
      payment_status: 'paid',
      payment_method: 'manual',
      payment_reference: 'GTB-42',
      actorUserId: hostId,
      auditNote: 'cash at table',
    })
    expect(paid?.payment_status).toBe('paid')

    const auditLogs = await db.scan_logs.where('event_id').equals(ev.id).toArray()
    expect(auditLogs.some((l) => l.scanned_code.includes('AUDIT|REG_PAYMENT') && l.scanner_user_id === hostId)).toBe(true)

    const teamPass = await issueEventTicketLocal({
      event_id: ev.id,
      user_id: 'player-1',
      registration_id: reg.id,
      attendee_name: 'Lagos Ballers',
      ticket_type: 'TEAM',
      amount_ngn: 20000,
      issuance_source: 'host_manual_override',
      issued_by: hostId,
      audit_note: 'host marked paid',
    })
    expect(teamPass.issuance_source).toBe('host_manual_override')
    expect(teamPass.hmac_secret).toBeTruthy()
    expect(teamPass.payload.split('|')).toHaveLength(5)

    const vip = await issueEventTicketLocal({
      event_id: ev.id,
      user_id: 'fan-1',
      attendee_name: 'VIP Fan',
      ticket_type: 'SPECTATOR_VIP',
      amount_ngn: CREATION_DEFAULT_TICKET_PRICE_VIP_NGN,
      issuance_source: 'paystack_verified',
      paystack_reference: 'PSK_VIP_001',
      payment_reference: 'PSK_VIP_001',
    })
    expect(vip.paystack_reference).toBe('PSK_VIP_001')
    expect(vip.issuance_source).toBe('paystack_verified')

    const snack = await issueEventTicketLocal({
      event_id: ev.id,
      user_id: 'fan-2',
      attendee_name: 'Snack Buyer',
      ticket_type: 'SNACK_PACK',
      amount_ngn: CREATION_DEFAULT_TICKET_PRICE_SNACK_NGN,
      issuance_source: 'paystack_verified',
      paystack_reference: 'PSK_SNACK_001',
    })
    expect(snack.ticket_type).toBe('SNACK_PACK')

    // Spectator / snack never touch event_registrations or the 16-slot counter
    const regs = await db.event_registrations.where('event_id').equals(ev.id).toArray()
    expect(regs).toHaveLength(1)
    expect(regs[0]?.payment_status).toBe('paid')
    const progress = computeTournamentProgress(ev, regs, [vip, snack])
    expect(progress.paidTeams).toBe(1)
    expect(progress.maxTeams).toBe(16)
  })

  it('2) builds GS|event|ticket|type|hmac and rejects tampered hmac/type offline', async () => {
    const hostId = 'host-1'
    const ev = await createEventLocal({
      host_user_id: hostId,
      title: 'HMAC Cup',
      court_name: 'National',
      event_date: '2026-01-02T10:00:00.000Z',
      registration_fee_ngn: 10000,
      max_players: 16,
    })
    const ticket = await issueEventTicketLocal({
      event_id: ev.id,
      user_id: 'fan-1',
      attendee_name: 'Amina',
      ticket_type: 'SPECTATOR_REG',
      amount_ngn: CREATION_DEFAULT_TICKET_PRICE_REG_NGN,
      issuance_source: 'host_manual_override',
      issued_by: hostId,
    })

    const parts = ticket.payload.split('|')
    expect(parts).toHaveLength(5)
    expect(parts[0]).toBe('GS')
    expect(parts[3]).toBe('SPECTATOR_REG')
    expect(parts[4]).toBe(ticket.payload_hmac)

    const parsed = parseQrPayload(ticket.payload)
    expect(parsed).not.toBeNull()
    expect(verifyTicketPayloadHmac(parsed!, ticket)).toBe(true)

    const tamperedHmac = parts.slice(0, 4).join('|') + '|' + '0'.repeat(64)
    const badHmac = validatePassOffline({
      code: tamperedHmac,
      eventId: ev.id,
      mode: 'gate',
      tickets: [ticket],
    })
    expect(badHmac.outcome).toBe('hmac_mismatch')
    expect(badHmac.message).toBe('Invalid Pass')

    const tamperedType = buildQrPayload(ev.id, ticket.id, 'SPECTATOR_VIP', ticket.hmac_secret).payload
    const badType = validatePassOffline({
      code: tamperedType,
      eventId: ev.id,
      mode: 'gate',
      tickets: [ticket],
    })
    expect(badType.outcome).toBe('hmac_mismatch')

    const legacy4 = 'GS|' + ev.id + '|' + ticket.id + '|SPECTATOR_REG'
    expect(parseQrPayload(legacy4)).toBeNull()
    expect(validatePassOffline({ code: legacy4, eventId: ev.id, mode: 'gate', tickets: [ticket] }).outcome).toBe('invalid')

    // Redeem logs hmac_mismatch into scan_logs
    const res = await redeemEventTicketLocal({
      eventId: ev.id,
      code: tamperedHmac,
      mode: 'gate',
      scannerUserId: hostId,
    })
    expect(res.outcome).toBe('hmac_mismatch')
    const logs = await db.scan_logs.where('event_id').equals(ev.id).toArray()
    expect(logs.some((l) => l.result === 'hmac_mismatch')).toBe(true)
  })

  it('3) logs every scan; earliest server redemption wins; shows Already redeemed (synced)', async () => {
    const hostId = 'host-1'
    const ev = await createEventLocal({
      host_user_id: hostId,
      title: 'Scan Cup',
      court_name: 'Surulere',
      event_date: '2026-01-02T10:00:00.000Z',
      registration_fee_ngn: 5000,
      max_players: 16,
    })
    const ticket = await issueEventTicketLocal({
      event_id: ev.id,
      user_id: 'fan-1',
      attendee_name: 'Chidi',
      ticket_type: 'SPECTATOR_VIP',
      has_snack_pack: true,
      amount_ngn: CREATION_DEFAULT_TICKET_PRICE_VIP_NGN + CREATION_DEFAULT_TICKET_PRICE_SNACK_NGN,
      issuance_source: 'paystack_verified',
      paystack_reference: 'PSK_SCAN_1',
    })

    const gate1 = await redeemEventTicketLocal({
      eventId: ev.id,
      code: ticket.payload,
      mode: 'gate',
      scannerUserId: 'staff-1',
    })
    expect(gate1.outcome).toBe('valid')

    const gate2 = await redeemEventTicketLocal({
      eventId: ev.id,
      code: ticket.payload,
      mode: 'gate',
      scannerUserId: 'staff-1',
    })
    expect(gate2.outcome).toBe('already_used')

    // Simulate server-authoritative earlier redemption colliding with a later local one
    const local = (await db.tickets.get(ticket.id))!
    const remote: EventTicket = {
      ...local,
      gate_checked_in: true,
      gate_checked_in_at: '2026-01-02T07:00:00.000Z', // earlier than local
      gate_redemption_synced: true,
      gate_conflict: false,
      updated_at: '2026-01-02T07:00:01.000Z',
    }
    // Make local look later
    const lateLocal: EventTicket = {
      ...local,
      gate_checked_in: true,
      gate_checked_in_at: '2026-01-02T09:00:00.000Z',
      gate_redemption_synced: false,
    }
    const merged = mergeTicketRedemptionAuthority(lateLocal, remote)
    expect(merged.gate_checked_in_at).toBe('2026-01-02T07:00:00.000Z')
    expect(merged.gate_redemption_synced).toBe(true)
    expect(merged.gate_conflict).toBe(true)

    await db.tickets.put({ ...merged, _dirty: 0 })

    const gate3 = await redeemEventTicketLocal({
      eventId: ev.id,
      code: ticket.payload,
      mode: 'gate',
      scannerUserId: 'staff-1',
    })
    expect(gate3.outcome).toBe('already_redeemed_synced')
    expect(gate3.message).toMatch(/Already redeemed \(synced\)/i)

    const logs = await db.scan_logs.where('event_id').equals(ev.id).toArray()
    expect(logs.length).toBeGreaterThanOrEqual(3)
    expect(logs.every((l) => l.event_id === ev.id)).toBe(true)
  })

  it('4) blocks non-host / non-accepted-organizer from bracket writes and forfeit', async () => {
    const hostId = 'host-1'
    const ev = await createEventLocal({
      host_user_id: hostId,
      title: 'Auth Cup',
      court_name: 'Lekki',
      event_date: '2026-01-02T10:00:00.000Z',
      registration_fee_ngn: 10000,
      max_players: 16,
    })
    await seedPaidTeams(ev.id, hostId, 16)

    await expect(
      generateEventBracketLocal({ eventId: ev.id, actorUserId: 'intruder' }),
    ).rejects.toThrow(/host|co-organizer/i)

    const bracket = await generateEventBracketLocal({ eventId: ev.id, actorUserId: hostId })
    expect(bracket).toHaveLength(15)

    const r16 = bracket.find((m) => m.round === 'r16' && m.match_index === 0)!
    await expect(
      swapBracketR16SlotsLocal(
        ev.id,
        { matchIndex: 0, side: 'a' },
        { matchIndex: 1, side: 'a' },
        { userId: 'intruder' },
      ),
    ).rejects.toThrow(/host|co-organizer/i)

    await expect(
      markBracketMatchForfeitLocal({
        matchId: r16.id,
        forfeitedSide: 'a',
        actorUserId: 'intruder',
      }),
    ).rejects.toThrow(/host|co-organizer|table official/i)

    const ff = await markBracketMatchForfeitLocal({
      matchId: r16.id,
      forfeitedSide: 'b',
      actorUserId: hostId,
    })
    expect(ff.bracketUpdated.some((m) => m.id === r16.id && m.status === 'forfeit')).toBe(true)
  })

  it('5) spectator & snack revenue never moves the 50% team-only prize pot or X/16', async () => {
    const hostId = 'host-1'
    const ev = await createEventLocal({
      host_user_id: hostId,
      title: 'Pot Cup',
      court_name: 'Yaba',
      event_date: '2026-01-02T10:00:00.000Z',
      registration_fee_ngn: 20000,
      max_players: 16,
    })
    await seedPaidTeams(ev.id, hostId, 4)
    const regs = await db.event_registrations.where('event_id').equals(ev.id).toArray()
    const before = computeTournamentProgress(ev, regs)
    expect(before.paidTeams).toBe(4)
    expect(before.dynamicPrizePotNgn).toBe(Math.round(4 * 20000 * 0.5))

    // Add ₦50,000 of spectator / snack tickets
    const tickets: EventTicket[] = []
    // 10 x REG 1000 = 10000, 8 x VIP 2500 = 20000, 10 x SNACK 2000 = 20000 => 50000
    for (let i = 0; i < 10; i++) {
      tickets.push(
        await issueEventTicketLocal({
          event_id: ev.id,
          user_id: 'reg-' + i,
          attendee_name: 'Reg ' + i,
          ticket_type: 'SPECTATOR_REG',
          amount_ngn: CREATION_DEFAULT_TICKET_PRICE_REG_NGN,
          issuance_source: 'paystack_verified',
          paystack_reference: 'REG' + i,
        }),
      )
    }
    for (let i = 0; i < 8; i++) {
      tickets.push(
        await issueEventTicketLocal({
          event_id: ev.id,
          user_id: 'vip-' + i,
          attendee_name: 'Vip ' + i,
          ticket_type: 'SPECTATOR_VIP',
          amount_ngn: CREATION_DEFAULT_TICKET_PRICE_VIP_NGN,
          issuance_source: 'paystack_verified',
          paystack_reference: 'VIP' + i,
        }),
      )
    }
    for (let i = 0; i < 10; i++) {
      tickets.push(
        await issueEventTicketLocal({
          event_id: ev.id,
          user_id: 'snack-' + i,
          attendee_name: 'Snack ' + i,
          ticket_type: 'SNACK_PACK',
          amount_ngn: CREATION_DEFAULT_TICKET_PRICE_SNACK_NGN,
          issuance_source: 'paystack_verified',
          paystack_reference: 'SNK' + i,
        }),
      )
    }
    const spectatorRevenue = tickets.reduce((s, t) => s + t.amount_ngn, 0)
    expect(spectatorRevenue).toBe(50_000)

    const after = computeTournamentProgress(ev, regs, tickets)
    expect(after.paidTeams).toBe(before.paidTeams)
    expect(after.dynamicPrizePotNgn).toBe(before.dynamicPrizePotNgn)
    expect(after.dynamicPrizePotNgn - before.dynamicPrizePotNgn).toBe(0)
    expect(after.paidTeams - before.paidTeams).toBe(0)

    // Roster / registrations unchanged
    const regsAfter = await db.event_registrations.where('event_id').equals(ev.id).toArray()
    expect(regsAfter).toHaveLength(4)
  })

  it('keeps auto-advancement + forfeit exclusion working with auth', async () => {
    const hostId = 'host-1'
    const ev = await createEventLocal({
      host_user_id: hostId,
      title: 'Play Cup',
      court_name: 'Ikeja',
      event_date: '2026-01-02T10:00:00.000Z',
      registration_fee_ngn: 10000,
      max_players: 16,
    })
    await seedPaidTeams(ev.id, hostId, 16)
    const bracket = await generateEventBracketLocal({ eventId: ev.id, actorUserId: hostId })
    const m0 = bracket.find((m) => m.round === 'r16' && m.match_index === 0)!
    const gameId = await launchBracketMatchGameLocal({
      matchId: m0.id,
      actorUserId: hostId,
      courtName: ev.court_name,
      eventTitle: ev.title,
    })
    await advanceBracketFromGameLocal(gameId, 21, 15)
    const updated = await db.bracket_matches.get(m0.id)
    expect(updated?.status).toBe('final')
    expect(updated?.winner_side).toBe('a')
  })

  it('hmac helper is deterministic', () => {
    const hex = hmacSha256Hex('secret', 'GS|e|t|TEAM')
    expect(hex).toHaveLength(64)
    expect(hmacSha256Hex('secret', 'GS|e|t|TEAM')).toBe(hex)
    expect(hmacSha256Hex('secret', 'GS|e|t|VIP')).not.toBe(hex)
  })
})
