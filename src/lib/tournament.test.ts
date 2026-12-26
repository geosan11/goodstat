import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  advanceBracketFromGameLocal,
  addEventStaffLocal,
  addGamePlayerLocal,
  createEventLocal,
  createGameLocal,
  db,
  generateEventBracketLocal,
  issueEventTicketLocal,
  launchBracketMatchGameLocal,
  markBracketMatchForfeitLocal,
  recordEventAndUpdateScoreLocal,
  redeemEventTicketLocal,
  registerForEventLocal,
  swapBracketR16SlotsLocal,
  updateRegistrationPaymentLocal,
} from '../db/dexie'
import {
  generate16TeamBracket,
  isBracketLockedForSwap,
  nextRoundTarget,
  resolveBracketMatchResult,
  STANDARD_R16_SEED_PAIRS,
  swapBracketR16Slots,
} from './bracket'
import {
  buildQrPayload,
  buildTournamentBackupCsv,
  computeTournamentProgress,
  matchesEventStaff,
  parseQrPayload,
  SNACK_PACK_PRICE_NGN,
  SPECTATOR_REG_PRICE_NGN,
  SPECTATOR_VIP_PRICE_NGN,
  TOURNAMENT_PRIZE_POT_SHARE,
  validatePassOffline,
} from './tickets'
import { computeCourtPlayerStandings, ALL_COURTS } from './standings'
import { computePlayerProfileStats } from './playerProfileStats'
import { evaluateAchievements } from './achievements'

describe('Jan 2nd 16-Team Tournament Modules', () => {
  beforeEach(async () => {
    await db.delete()
    await db.open()
  })

  async function seedPaidTeams(eventId: string, count: number) {
    const regs = []
    for (let i = 1; i <= count; i++) {
      const r = await registerForEventLocal({
        event_id: eventId,
        user_id: 'user-' + i,
        player_name: 'Team ' + i,
        jersey_size: 'L',
        preferred_position: 1,
      })
      const paid = await updateRegistrationPaymentLocal({
        registration_id: r.id,
        payment_status: 'paid',
        payment_method: 'paystack',
        payment_reference: 'REF-' + i,
      })
      regs.push(paid!)
    }
    return regs
  }

  it('generates a 15-game 16-team bracket in payment order (1 vs 16, 8 vs 9, ..., 2 vs 15) and supports randomize + pre-tipoff swap', async () => {
    const ev = await createEventLocal({
      host_user_id: 'host-1',
      title: 'Jan 2 Lagos Cup',
      court_name: 'Rowe Park',
      event_date: '2027-01-02T09:00:00Z',
      registration_fee_ngn: 20000,
      max_players: 16,
    })
    await seedPaidTeams(ev.id, 16)

    const seeded = await generateEventBracketLocal({ eventId: ev.id, randomize: false })
    expect(seeded).toHaveLength(15)
    expect(seeded.filter((m) => m.round === 'r16')).toHaveLength(8)
    expect(seeded.filter((m) => m.round === 'qf')).toHaveLength(4)
    expect(seeded.filter((m) => m.round === 'sf')).toHaveLength(2)
    expect(seeded.filter((m) => m.round === 'f')).toHaveLength(1)

    // Exact standard seed pairings
    const r16 = seeded.filter((m) => m.round === 'r16').sort((a, b) => a.match_index - b.match_index)
    r16.forEach((m, idx) => {
      const [sA, sB] = STANDARD_R16_SEED_PAIRS[idx]!
      expect(m.team_a_seed).toBe(sA)
      expect(m.team_b_seed).toBe(sB)
      expect(m.team_a_name).toBe('Team ' + sA)
      expect(m.team_b_name).toBe('Team ' + sB)
    })

    // Manual slot swap before tip-off
    expect(isBracketLockedForSwap(seeded)).toBe(false)
    await swapBracketR16SlotsLocal(ev.id, { matchIndex: 0, side: 'a' }, { matchIndex: 7, side: 'a' })
    const afterSwap = await db.bracket_matches.where('event_id').equals(ev.id).toArray()
    const m0 = afterSwap.find((m) => m.round === 'r16' && m.match_index === 0)!
    const m7 = afterSwap.find((m) => m.round === 'r16' && m.match_index === 7)!
    expect(m0.team_a_name).toBe('Team 2')
    expect(m7.team_a_name).toBe('Team 1')

    // Randomize produces a valid 15-match bracket with deterministic rng
    const regs = await db.event_registrations.where('event_id').equals(ev.id).toArray()
    const rand = generate16TeamBracket({ eventId: ev.id, registrations: regs, randomize: true, rng: () => 0.1 })
    expect(rand).toHaveLength(15)
    expect(rand.filter((m) => m.round === 'r16')[0]!.team_a_name).not.toBe('Team 1')
  })

  it('auto-advances winners from R16 -> QF -> SF -> Final on Quick-Log game end and locks swaps after tip-off', async () => {
    const ev = await createEventLocal({
      host_user_id: 'host-1',
      title: 'Jan 2 Lagos Cup',
      court_name: 'Rowe Park',
      event_date: '2027-01-02T09:00:00Z',
      registration_fee_ngn: 20000,
      max_players: 16,
    })
    await seedPaidTeams(ev.id, 16)
    const bracket = await generateEventBracketLocal({ eventId: ev.id })
    const r16m0 = bracket.find((m) => m.round === 'r16' && m.match_index === 0)!

    // Launch Quick-Log game for R16 Match 0 (Team 1 vs Team 16)
    const gameId = await launchBracketMatchGameLocal({
      matchId: r16m0.id,
      actorUserId: 'host-1',
      courtName: ev.court_name,
      eventTitle: ev.title,
    })

    // Bracket is now locked for slot swaps
    const afterTipoff = await db.bracket_matches.where('event_id').equals(ev.id).toArray()
    expect(isBracketLockedForSwap(afterTipoff)).toBe(true)
    expect(() => swapBracketR16Slots(afterTipoff, { matchIndex: 0, side: 'a' }, { matchIndex: 1, side: 'a' })).toThrow()

    // End linked Quick-Log game -> auto-advances Team 1 into QF Match 0 slot A
    await advanceBracketFromGameLocal(gameId, 21, 14)
    const qf0 = (await db.bracket_matches.where('event_id').equals(ev.id).toArray())
      .find((m) => m.round === 'qf' && m.match_index === 0)!
    expect(qf0.team_a_name).toBe('Team 1')
    expect(nextRoundTarget('r16', 1)).toEqual({ round: 'qf', match_index: 0, slot: 'b' })
    expect(nextRoundTarget('sf', 1)).toEqual({ round: 'f', match_index: 0, slot: 'b' })
    expect(nextRoundTarget('f', 0)).toBeNull()

    // Idempotency: re-running advanceBracketFromGameLocal with same score keeps same QF slot cleanly
    await advanceBracketFromGameLocal(gameId, 21, 14)
    const qf0Again = (await db.bracket_matches.where('event_id').equals(ev.id).toArray())
      .find((m) => m.round === 'qf' && m.match_index === 0)!
    expect(qf0Again.team_a_name).toBe('Team 1')
  })

  it('keeps Spectator/VIP/Snack tickets strictly separate from 16/16 Team Roster and computes 50% dynamic prize pot', async () => {
    const ev = await createEventLocal({
      host_user_id: 'host-1',
      title: 'Jan 2 Lagos Cup',
      court_name: 'Rowe Park',
      event_date: '2027-01-02T09:00:00Z',
      registration_fee_ngn: 20000,
      max_players: 16,
    })
    await seedPaidTeams(ev.id, 10)

    // Issue spectator Regular, VIP + Fuel Pack, and standalone Fuel Pack
    const regTicket = await issueEventTicketLocal({
      event_id: ev.id,
      user_id: 'fan-1',
      attendee_name: 'Tunde Fan',
      ticket_type: 'SPECTATOR_REG',
      amount_ngn: SPECTATOR_REG_PRICE_NGN,
    })
    const vipTicket = await issueEventTicketLocal({
      event_id: ev.id,
      user_id: 'fan-2',
      attendee_name: 'Amaka VIP',
      ticket_type: 'SPECTATOR_VIP',
      has_snack_pack: true,
      amount_ngn: SPECTATOR_VIP_PRICE_NGN + SNACK_PACK_PRICE_NGN,
    })
    const snackTicket = await issueEventTicketLocal({
      event_id: ev.id,
      user_id: 'user-1',
      attendee_name: 'Team 1 Captain',
      ticket_type: 'SNACK_PACK',
      has_snack_pack: true,
      amount_ngn: SNACK_PACK_PRICE_NGN,
    })

    // Exact payload format GS|<eventId>|<ticketId>|<type>
    expect(regTicket.payload).toBe(buildQrPayload(ev.id, regTicket.id, 'SPECTATOR_REG'))
    expect(parseQrPayload(vipTicket.payload)).toEqual({
      eventId: ev.id,
      ticketId: vipTicket.id,
      ticketType: 'SPECTATOR_VIP',
    })
    expect(regTicket.gate_checked_in).toBe(false)
    expect(regTicket.snack_redeemed).toBe(false)
    expect(snackTicket.has_snack_pack).toBe(true)

    // Roster count is STILL 10 (spectators NEVER touch event_registrations)
    const regs = await db.event_registrations.where('event_id').equals(ev.id).toArray()
    expect(regs).toHaveLength(10)

    // Dynamic prize pot = 50% of collected paid team fees (10 * 20,000 * 0.5 = 100,000)
    const progress = computeTournamentProgress(ev, regs)
    expect(TOURNAMENT_PRIZE_POT_SHARE).toBe(0.5)
    expect(progress.paidTeams).toBe(10)
    expect(progress.maxTeams).toBe(16)
    expect(progress.dynamicPrizePotNgn).toBe(100000)
    expect(progress.targetPrizePotNgn).toBe(160000)
  })

  it('validates passes strictly offline in Dexie (Gate + Snack independent, duplicate blocked with timestamp, invalid rejected)', async () => {
    const ev = await createEventLocal({
      host_user_id: 'host-1',
      title: 'Jan 2 Lagos Cup',
      court_name: 'Rowe Park',
      event_date: '2027-01-02T09:00:00Z',
      registration_fee_ngn: 20000,
      max_players: 16,
    })
    const vip = await issueEventTicketLocal({
      event_id: ev.id,
      user_id: 'fan-2',
      attendee_name: 'Amaka VIP',
      ticket_type: 'SPECTATOR_VIP',
      has_snack_pack: true,
      amount_ngn: 4500,
    })
    const regNoSnack = await issueEventTicketLocal({
      event_id: ev.id,
      user_id: 'fan-3',
      attendee_name: 'Chidi Reg',
      ticket_type: 'SPECTATOR_REG',
      has_snack_pack: false,
      amount_ngn: 1000,
    })

    // 1. Valid gate check-in -> emerald valid + marks gate_checked_in=true
    const gate1 = await redeemEventTicketLocal({ eventId: ev.id, code: vip.payload, mode: 'gate', scannerUserId: 'staff-1' })
    expect(gate1.outcome).toBe('valid')
    expect(gate1.ticket?.gate_checked_in).toBe(true)
    expect(gate1.ticket?.snack_redeemed).toBe(false)

    // 2. Duplicate gate check-in -> already_used with exact prior timestamp
    const gate2 = await redeemEventTicketLocal({ eventId: ev.id, code: vip.payload, mode: 'gate', scannerUserId: 'staff-1' })
    expect(gate2.outcome).toBe('already_used')
    expect(gate2.usedAt).toBe(gate1.ticket?.gate_checked_in_at)

    // 3. Same VIP pass STILL valid for Snack Pickup independently
    const snack1 = await redeemEventTicketLocal({ eventId: ev.id, code: vip.payload, mode: 'snack', scannerUserId: 'staff-1' })
    expect(snack1.outcome).toBe('valid')
    expect(snack1.ticket?.snack_redeemed).toBe(true)

    // 4. Duplicate snack pickup -> already_used
    const snack2 = await redeemEventTicketLocal({ eventId: ev.id, code: vip.payload, mode: 'snack', scannerUserId: 'staff-1' })
    expect(snack2.outcome).toBe('already_used')

    // 5. Regular pass without Fuel Pack in snack mode -> not_eligible
    const noSnack = await redeemEventTicketLocal({ eventId: ev.id, code: regNoSnack.payload, mode: 'snack', scannerUserId: 'staff-1' })
    expect(noSnack.outcome).toBe('not_eligible')

    // 6. Unknown / wrong-event code -> invalid "Invalid Pass"
    const bad = validatePassOffline({ code: 'GS|wrong-event|nope|SPECTATOR_VIP', eventId: ev.id, mode: 'gate', tickets: [vip] })
    expect(bad.outcome).toBe('invalid')
    expect(bad.message).toBe('Invalid Pass')

    // 7. Staff role assignment & matching
    const staff = await addEventStaffLocal({
      event_id: ev.id,
      host_user_id: 'host-1',
      staff_name: 'Kemi Gate',
      staff_contact: '@kemigate',
      role: 'staff',
    })
    expect(matchesEventStaff(staff, { handle: 'kemigate' })).toBe(true)
    expect(matchesEventStaff(staff, { handle: 'stranger' })).toBe(false)
  })

  it('handles Forfeit (Walkover) as Final (FF) 20-0 and guarantees ZERO stats pollution on player averages, leaderboards & achievements', async () => {
    const ev = await createEventLocal({
      host_user_id: 'host-1',
      title: 'Jan 2 Lagos Cup',
      court_name: 'Rowe Park',
      event_date: '2027-01-02T09:00:00Z',
      registration_fee_ngn: 20000,
      max_players: 16,
    })
    await seedPaidTeams(ev.id, 16)
    const bracket = await generateEventBracketLocal({ eventId: ev.id })
    const r16m0 = bracket.find((m) => m.round === 'r16' && m.match_index === 0)!

    // Create linked Quick-Log game and log a bucket before forfeit happens
    const game = await createGameLocal({
      created_by: 'host-1',
      team_id: null,
      title: 'R16 Game 1',
      court_name: 'Rowe Park',
      home_label: 'Team 1',
      away_label: 'Team 16',
      status: 'live',
    })
    const p1 = await addGamePlayerLocal({ game_id: game.id, user_id: 'u-star', guest_name: 'Star Hooper', side: 'home' })
    await addGamePlayerLocal({ game_id: game.id, user_id: 'u-opp', guest_name: 'Opp Hooper', side: 'away' })
    await recordEventAndUpdateScoreLocal({ game_id: game.id, game_player_id: p1.id, recorded_by: 'host-1', event_type: 'fg3_made' })
    await db.bracket_matches.update(r16m0.id, { linked_game_id: game.id, status: 'live' })

    // Team B (Team 16) forfeits -> Team 1 wins 20-0 Final (FF) and advances to QF 0 slot A
    const res = await markBracketMatchForfeitLocal({ matchId: r16m0.id, forfeitedSide: 'b' })
    expect(res.game?.status).toBe('completed')
    expect(res.game?.is_forfeit).toBe(true)
    expect(res.game?.home_score).toBe(20)
    expect(res.game?.away_score).toBe(0)

    const updatedBracket = await db.bracket_matches.where('event_id').equals(ev.id).toArray()
    const finR16 = updatedBracket.find((m) => m.id === r16m0.id)!
    const qf0 = updatedBracket.find((m) => m.round === 'qf' && m.match_index === 0)!
    expect(finR16.status).toBe('forfeit')
    expect(finR16.score_a).toBe(20)
    expect(finR16.score_b).toBe(0)
    expect(qf0.team_a_name).toBe('Team 1')

    // STRICT ZERO STATS POLLUTION PROOF
    const allGames = await db.games.toArray()
    const allPlayers = await db.game_players.toArray()
    const allEvents = await db.game_events.toArray()

    const standings = computeCourtPlayerStandings(allGames, allPlayers, allEvents, ALL_COURTS)
    expect(standings).toHaveLength(0)

    const profileStats = computePlayerProfileStats({
      playerKey: 'u:u-star',
      games: allGames,
      gamePlayers: allPlayers,
      gameEvents: allEvents,
    })
    expect(profileStats.career.gamesPlayed).toBe(0)
    expect(profileStats.career.totals.pts).toBe(0)
    expect(profileStats.career.totals.reb).toBe(0)
    expect(profileStats.career.totals.ast).toBe(0)
    expect(profileStats.matches).toHaveLength(0)

    const achievements = evaluateAchievements({
      playerKey: 'u:u-star',
      games: allGames,
      players: allPlayers,
      events: allEvents,
    })
    expect(achievements.unlockedCount).toBe(0)

    // Verify pure resolver also handles Team A forfeiting cleanly
    const { matches: pureRes } = resolveBracketMatchResult(updatedBracket, bracket.find((m) => m.round === 'r16' && m.match_index === 1)!.id, {
      scoreA: 0,
      scoreB: 0,
      forfeitedSide: 'a',
    })
    const m1 = pureRes.find((m) => m.round === 'r16' && m.match_index === 1)!
    expect(m1.status).toBe('forfeit')
    expect(m1.score_a).toBe(0)
    expect(m1.score_b).toBe(20)
    expect(m1.winner_side).toBe('b')
  })

  it('exports a complete offline CSV backup with Paid Teams, Paid Passes, and 15-Game Bracket', async () => {
    const ev = await createEventLocal({
      host_user_id: 'host-1',
      title: 'Jan 2, "Lagos" Cup',
      court_name: 'Rowe Park',
      event_date: '2027-01-02T09:00:00Z',
      registration_fee_ngn: 20000,
      max_players: 16,
    })
    const regs = await seedPaidTeams(ev.id, 4)
    const tkt = await issueEventTicketLocal({
      event_id: ev.id,
      user_id: 'fan-1',
      attendee_name: 'Bola, VIP',
      ticket_type: 'SPECTATOR_VIP',
      has_snack_pack: true,
      amount_ngn: 4500,
    })
    const matches = await generateEventBracketLocal({ eventId: ev.id })

    const csv = buildTournamentBackupCsv({ event: ev, registrations: regs, tickets: [tkt], matches })
    expect(csv).toContain('PAID_TEAMS')
    expect(csv).toContain('PAID_PASSES')
    expect(csv).toContain('BRACKET')
    expect(csv).toContain('"Jan 2, ""Lagos"" Cup"')
    expect(csv).toContain('"Bola, VIP"')
    expect(csv).toContain(tkt.payload)
    expect(csv.split('\r\n').filter((l) => l.startsWith('MATCH,')).length).toBe(15)
  })
})
