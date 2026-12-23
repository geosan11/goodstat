import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  applyClockActionLocal, correctPlayerStatLocal, createGameLocal, addGamePlayerLocal, db,
  recordEventAndUpdateScoreLocal, updateGameLocal, voidLatestGameEventLocal,
} from '../db/dexie'
import { computeGameFlow, periodBands, TARGET_PRESETS } from './periods'
import {
  allPeriodElapsed, clockPeriod, formatCountdown, formatElapsed, nextTimePeriod, pauseClock, previousTimePeriod,
  readClock, remainingSeconds, startClock,
} from './clock'
import type { EventType } from './types'

let n = 0
const ev = (id: string, player: string, type: EventType, extra: Partial<{ voided: boolean; period_number: number }> = {}) => ({
  id, game_player_id: player, event_type: type, voided: extra.voided ?? false, period_number: extra.period_number,
  occurred_at: new Date(Date.UTC(2026, 0, 1, 0, 0, n++)).toISOString(),
})
const players = [{ id: 'h1', side: 'home' as const }, { id: 'a1', side: 'away' as const }]
const bands = (t: number, f: 'quarters' | 'halves') => periodBands(t, f).map((b) => b.from + '–' + b.to).join(', ')

describe('custom target scores above 100 and threshold scaling', () => {
  it('offers presets 21, 50, 100, 120, 150', () => {
    expect([...TARGET_PRESETS]).toEqual([21, 50, 100, 120, 150])
  })
  it('scales quarters/halves to the target', () => {
    expect(bands(100, 'quarters')).toBe('0–25, 26–50, 51–75, 76–100')
    expect(bands(120, 'quarters')).toBe('0–30, 31–60, 61–90, 91–120')
    expect(bands(150, 'quarters')).toBe('0–38, 39–75, 76–113, 114–150')
    expect(bands(120, 'halves')).toBe('0–60, 61–120')
    expect(bands(50, 'quarters')).toBe('0–13, 14–25, 26–38, 39–50')
  })
  it('keeps non-divisible targets contiguous', () => {
    for (const t of [7, 22, 99, 101, 121, 333, 999]) {
      for (const f of ['quarters', 'halves'] as const) {
        const b = periodBands(t, f)
        for (let i = 1; i < b.length; i++) expect(b[i].from).toBe(b[i - 1].to + 1)
        expect(b[b.length - 1].to).toBeGreaterThanOrEqual(t)
      }
    }
  })
  it('advances points periods past 100 for a game to 120', () => {
    const events = Array.from({ length: 31 }, (_, i) => ev('e' + i, 'h1', 'fg3_made')) // 93
    let f = computeGameFlow(events, players, { targetScore: 120, periodFormat: 'quarters' })
    expect(f.currentPeriod).toBe(4)
    const more = [...events, ev('x1', 'h1', 'fg3_made'), ev('x2', 'h1', 'fg3_made'), ev('x3', 'h1', 'fg3_made')] // 102
    f = computeGameFlow(more, players, { targetScore: 120, periodFormat: 'quarters' })
    expect(f.leadingScore).toBe(102)
    expect(f.currentPeriod).toBe(4)
    expect(f.targetReached).toBe(false)
  })
})

describe('time-based periods are not point-sensitive', () => {
  it('keeps each event in the period it was logged in, whatever the score', () => {
    const events = [
      ev('a', 'h1', 'fg3_made', { period_number: 1 }),
      ev('b', 'a1', 'fg3_made', { period_number: 1 }),
      ...Array.from({ length: 40 }, (_, i) => ev('c' + i, 'h1', 'fg3_made', { period_number: 2 })), // 123 points
      ev('d', 'a1', 'pf', { period_number: 2 }),
    ]
    const f = computeGameFlow(events, players, { targetScore: 100, periodFormat: 'quarters', periodMode: 'time', timePeriod: 2 })
    expect(f.leadingScore).toBe(123)
    expect(f.currentPeriod).toBe(2)
    expect(f.periodByEventId.get('a')).toBe(1)
    expect(f.periodByEventId.get('c39')).toBe(2)
    expect(f.teamStats[0].home.pts).toBe(3)
    expect(f.teamStats[1].home.pts).toBe(120)
    expect(f.currentFouls.away).toBe(1)
  })
  it('follows the clock period even with no events, and supports overtime slots', () => {
    let f = computeGameFlow([], players, { periodMode: 'time', timePeriod: 3 })
    expect(f.currentPeriod).toBe(3)
    f = computeGameFlow([ev('o', 'h1', 'ft_made', { period_number: 5 })], players, { periodMode: 'time', timePeriod: 5 })
    expect(f.teamStats.map((p) => p.label)).toEqual(['Q1', 'Q2', 'Q3', 'Q4', 'OT1'])
    expect(f.teamStats[4].home.pts).toBe(1)
  })
})

describe('period clock math', () => {
  const t0 = Date.parse('2026-12-23T10:00:00Z')
  const base = { status: 'live' as const, period_format: 'quarters' as const, clock_period: 1, clock_running: true }

  it('formats elapsed and countdown', () => {
    expect(formatElapsed(862)).toBe('14m 22s')
    expect(formatElapsed(600)).toBe('10m 00s')
    expect(formatCountdown(600)).toBe('10:00')
    expect(formatCountdown(599.2)).toBe('10:00')
    expect(formatCountdown(0)).toBe('0:00')
  })

  it('points mode accumulates elapsed time in the current period', () => {
    const c = readClock({ ...base, period_mode: 'points', period_elapsed_seconds: [0, 0, 0, 0], clock_anchor_at: new Date(t0).toISOString() })
    expect(allPeriodElapsed(c, t0 + 65_000)[0]).toBeCloseTo(65)
  })

  it('time mode counts down, auto-advances at 0:00 and splits time across periods', () => {
    const c = readClock({ ...base, period_mode: 'time', period_duration_seconds: 600, period_elapsed_seconds: [0, 0, 0, 0], clock_anchor_at: new Date(t0).toISOString() })
    expect(remainingSeconds(c, t0 + 60_000)).toBeCloseTo(540)
    expect(clockPeriod(c, t0 + 599_000)).toBe(1)
    expect(clockPeriod(c, t0 + 600_000)).toBe(2)
    const later = t0 + 1_250_000 // 20:50 -> Q3 with 50s played
    expect(clockPeriod(c, later)).toBe(3)
    const all = allPeriodElapsed(c, later)
    expect(all[0]).toBeCloseTo(600)
    expect(all[1]).toBeCloseTo(600)
    expect(all[2]).toBeCloseTo(50)
  })

  it('time mode stops at the end of regulation instead of auto-starting overtime', () => {
    const c = readClock({ ...base, period_mode: 'time', period_duration_seconds: 600, clock_period: 4, period_elapsed_seconds: [600, 600, 600, 0], clock_anchor_at: new Date(t0).toISOString() })
    const end = t0 + 900_000
    expect(clockPeriod(c, end)).toBe(4)
    expect(remainingSeconds(c, end)).toBe(0)
    expect(allPeriodElapsed(c, end)[3]).toBeCloseTo(600)
    const ot = nextTimePeriod(c, end)
    expect(ot.period).toBe(5)
    expect(ot.running).toBe(false)
    expect(startClock(ot, end).running).toBe(true)
  })

  it('pause/resume keeps elapsed time and manual previous/next move the period', () => {
    let c = readClock({ ...base, period_mode: 'time', period_duration_seconds: 480, period_elapsed_seconds: [0, 0, 0, 0], clock_anchor_at: new Date(t0).toISOString() })
    c = pauseClock(c, t0 + 100_000)
    expect(c.running).toBe(false)
    expect(remainingSeconds(c, t0 + 300_000)).toBeCloseTo(380)
    c = startClock(c, t0 + 300_000)
    expect(remainingSeconds(c, t0 + 310_000)).toBeCloseTo(370)
    c = nextTimePeriod(c, t0 + 310_000)
    expect(c.period).toBe(2)
    expect(c.running).toBe(true)
    expect(allPeriodElapsed(c, t0 + 310_000)[0]).toBeCloseTo(110)
    c = previousTimePeriod(c, t0 + 320_000)
    expect(c.period).toBe(1)
  })
})

describe('offline-first clock + corrections in Dexie', () => {
  beforeEach(async () => { await db.delete(); await db.open() })

  async function setup(opts: Parameters<typeof createGameLocal>[0]) {
    const g = await createGameLocal(opts)
    const h = await addGamePlayerLocal({ game_id: g.id, guest_name: 'Marcus', side: 'home' })
    const a = await addGamePlayerLocal({ game_id: g.id, guest_name: 'Kunle', side: 'away' })
    return { g, h, a }
  }
  const log = (game_id: string, game_player_id: string, event_type: EventType) =>
    recordEventAndUpdateScoreLocal({ game_id, game_player_id, recorded_by: 'keeper', event_type })

  it('stores target scores above 100 locally', async () => {
    const g = await createGameLocal({ created_by: 'keeper', target_score: 150 })
    expect((await db.games.get(g.id))?.target_score).toBe(150)
    expect(g.period_mode).toBe('points')
    expect(g.clock_running).toBe(true)
  })

  it('points mode: rolls the elapsed timer to the next period when a threshold is crossed, and records Q1 time', async () => {
    const { g, h } = await setup({ created_by: 'keeper', target_score: 120 })
    const past = new Date(Date.now() - 90_000).toISOString()
    await db.games.update(g.id, { clock_anchor_at: past })
    for (let i = 0; i < 11; i++) await log(g.id, h.id, "fg3_made") // 33 -> Q2 for a game to 120
    const row = (await db.games.get(g.id))!
    expect(row.clock_period).toBe(2)
    expect(row.period_elapsed_seconds![0]).toBeGreaterThanOrEqual(89)
    expect(row.period_elapsed_seconds![1]).toBe(0)
    // Undo back across the boundary returns the clock to Q1 and keeps the recorded time
    await voidLatestGameEventLocal(g.id)
    const back = (await db.games.get(g.id))!
    expect(back.clock_period).toBe(1)
    expect(back.period_elapsed_seconds![0]).toBeGreaterThanOrEqual(89)
  })

  it('time mode: scoring never advances the period and events are tagged with the clock period', async () => {
    const { g, h } = await setup({ created_by: 'keeper', target_score: 21, period_mode: 'time', period_duration_seconds: 600 })
    for (let i = 0; i < 40; i++) await log(g.id, h.id, 'fg3_made') // 120 points
    const row = (await db.games.get(g.id))!
    expect(row.clock_period).toBe(1)
    const evs = await db.game_events.where('game_id').equals(g.id).toArray()
    expect(evs.every((e) => e.period_number === 1)).toBe(true)
    await applyClockActionLocal(g.id, 'next', nextTimePeriod)
    await log(g.id, h.id, 'reb_def')
    const last = (await db.game_events.where('game_id').equals(g.id).sortBy('occurred_at')).pop()!
    expect(last.period_number).toBe(2)
    expect((await db.games.get(g.id))!.clock_period).toBe(2)
  })

  it('time mode: auto-advances when the clock runs out, even after the app was closed', async () => {
    const { g } = await setup({ created_by: 'keeper', period_mode: 'time', period_duration_seconds: 60, status: 'scheduled' })
    await updateGameLocal(g.id, { status: 'live' })
    await db.games.update(g.id, { clock_anchor_at: new Date(Date.now() - 150_000).toISOString() })
    await applyClockActionLocal(g.id, 'sync')
    const row = (await db.games.get(g.id))!
    expect(row.clock_period).toBe(3)
    expect(row.period_elapsed_seconds![0]).toBeCloseTo(60)
    expect(row.period_elapsed_seconds![1]).toBeCloseTo(60)
    expect(row.period_elapsed_seconds![2]).toBeGreaterThanOrEqual(29)
  })

  it('end game freezes the clock; resume continues it', async () => {
    const { g } = await setup({ created_by: 'keeper' })
    await updateGameLocal(g.id, { status: 'completed' })
    let row = (await db.games.get(g.id))!
    expect(row.clock_running).toBe(false)
    expect(row.clock_anchor_at).toBeNull()
    await updateGameLocal(g.id, { status: 'live' })
    row = (await db.games.get(g.id))!
    expect(row.clock_running).toBe(true)
  })

  it('queues clock changes for incremental sync', async () => {
    const { g } = await setup({ created_by: 'keeper', period_mode: 'time' })
    await applyClockActionLocal(g.id, 'pause', pauseClock)
    const q = await db.sync_queue.where('record_id').equals(g.id).toArray()
    expect(q.length).toBeGreaterThanOrEqual(2)
    expect(q[q.length - 1].payload.clock_running).toBe(false)
  })

  it('Minus flow voids the latest matching stat for that player only, keeps audit fields, never goes below zero', async () => {
    const { g, h, a } = await setup({ created_by: 'keeper' })
    await log(g.id, h.id, 'fg2_made')
    await log(g.id, a.id, 'fg3_made')
    await log(g.id, h.id, 'ast')
    await log(g.id, h.id, 'fg2_made')
    await log(g.id, a.id, 'reb_def')
    const removed = await correctPlayerStatLocal({ game_id: g.id, game_player_id: h.id, event_types: ['fg2_made'], corrected_by: 'keeper' })
    expect(removed?.event_type).toBe('fg2_made')
    expect(removed?.void_reason).toBe('correction')
    expect(removed?.voided_by).toBe('keeper')
    expect(removed?.voided_at).toBeTruthy()
    let row = (await db.games.get(g.id))!
    expect(row.home_score).toBe(2)
    expect(row.away_score).toBe(3)
    const active = (await db.game_events.where('game_id').equals(g.id).toArray()).filter((e) => !e.voided)
    expect(active.filter((e) => e.game_player_id === h.id && e.event_type === 'fg2_made')).toHaveLength(1)
    expect(active.some((e) => e.event_type === 'ast')).toBe(true)
    // remove the second 2PT, then a third attempt finds nothing
    expect(await correctPlayerStatLocal({ game_id: g.id, game_player_id: h.id, event_types: ['fg2_made'], corrected_by: 'keeper' })).not.toBeNull()
    expect(await correctPlayerStatLocal({ game_id: g.id, game_player_id: h.id, event_types: ['fg2_made'], corrected_by: 'keeper' })).toBeNull()
    row = (await db.games.get(g.id))!
    expect(row.home_score).toBe(0)
    const queued = (await db.sync_queue.toArray()).filter((q) => q.op === 'void')
    expect(queued.some((q) => q.payload.void_reason === 'correction')).toBe(true)
  })

  it('correction updates per-period team rollups and foul bonus', async () => {
    const { g, a } = await setup({ created_by: 'keeper' })
    for (let i = 0; i < 5; i++) await log(g.id, a.id, 'pf')
    let events = await db.game_events.where('game_id').equals(g.id).toArray()
    const pls = await db.game_players.where('game_id').equals(g.id).toArray()
    expect(computeGameFlow(events, pls, {}).currentBonus.away).toBe(true)
    await correctPlayerStatLocal({ game_id: g.id, game_player_id: a.id, event_types: ['pf'], corrected_by: 'keeper' })
    events = await db.game_events.where('game_id').equals(g.id).toArray()
    const f = computeGameFlow(events, pls, {})
    expect(f.currentBonus.away).toBe(false)
    expect(f.teamStats[0].away.pf).toBe(4)
  })

  it('Undo still marks the latest action with an undo audit reason', async () => {
    const { g, h } = await setup({ created_by: 'keeper' })
    await log(g.id, h.id, 'stl')
    await voidLatestGameEventLocal(g.id)
    const e = (await db.game_events.where('game_id').equals(g.id).toArray())[0]
    expect(e.voided).toBe(true)
    expect(e.void_reason).toBe('undo')
  })
})
