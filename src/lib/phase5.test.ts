import { beforeEach, describe, expect, it } from 'vitest'
import { computeGameFlow, formatPeriodBadge, periodBands, periodForLeadingScore } from './periods'
import {
  addGamePlayerLocal, createGameLocal, db, recordEventAndUpdateScoreLocal, saveFeedbackLocal,
  updateGameLocal, voidLatestGameEventLocal,
} from '../db/dexie'
import { pushQueue, type Remote } from './sync'
import { cmToFeetInches, feetInchesToCm, formatHeight } from './height'
import { dataUrlBytes, squareCrop } from './avatar'
import type { EventType } from './types'


let t = 0
function ev(id: string, player: string, type: EventType, voided = false) {
  t++
  return { id, game_player_id: player, event_type: type, voided, occurred_at: new Date(1_700_000_000_000 + t * 1000).toISOString() }
}
const players = [{ id: 'h1', side: 'home' as const }, { id: 'h2', side: 'home' as const }, { id: 'a1', side: 'away' as const }]

describe('target score & period bands', () => {
  it('maps a game to 100 in quarters to 0–25 / 26–50 / 51–75 / 76–100', () => {
    expect(periodBands(100, 'quarters').map((b) => b.label + ' ' + b.from + '–' + b.to))
      .toEqual(['Q1 0–25', 'Q2 26–50', 'Q3 51–75', 'Q4 76–100'])
  })
  it('maps a game to 100 in halves to 0–50 / 51–100', () => {
    expect(periodBands(100, 'halves').map((b) => b.label + ' ' + b.from + '–' + b.to)).toEqual(['H1 0–50', 'H2 51–100'])
  })
  it('splits other targets proportionally', () => {
    expect(periodBands(21, 'quarters').map((b) => b.from + '–' + b.to)).toEqual(['0–5', '6–11', '12–16', '17–21'])
    expect(periodBands(21, 'halves').map((b) => b.from + '–' + b.to)).toEqual(['0–11', '12–21'])
    expect(periodBands(15, 'halves').map((b) => b.from + '–' + b.to)).toEqual(['0–8', '9–15'])
    expect(formatPeriodBadge(2, 100, 'quarters')).toBe('Q2 · 26–50')
    expect(formatPeriodBadge(1, 100, 'halves')).toBe('H1 · 0–50')
  })
  it('advances period on the leading score, keeping the band-ending basket in its period', () => {
    expect(periodForLeadingScore(0, 100, 'quarters')).toBe(1)
    expect(periodForLeadingScore(25, 100, 'quarters')).toBe(1)
    expect(periodForLeadingScore(26, 100, 'quarters')).toBe(2)
    expect(periodForLeadingScore(50, 100, 'quarters')).toBe(2)
    expect(periodForLeadingScore(51, 100, 'quarters')).toBe(3)
    expect(periodForLeadingScore(75, 100, 'quarters')).toBe(3)
    expect(periodForLeadingScore(76, 100, 'quarters')).toBe(4)
    expect(periodForLeadingScore(120, 100, 'quarters')).toBe(4)
    expect(periodForLeadingScore(50, 100, 'halves')).toBe(1)
    expect(periodForLeadingScore(51, 100, 'halves')).toBe(2)
  })
})

describe('team fouls: auto-rollup, period reset, bonus, history, Undo', () => {
  it('rolls individual fouls up to the side and resets at the next quarter while keeping history', () => {
    const events = [
      ev('e1', 'h1', 'pf'), ev('e2', 'h2', 'pf'), ev('e3', 'a1', 'pf'),
      // home reaches 26 -> Q2
      ...Array.from({ length: 13 }, (_, i) => ev('s' + i, 'h1', 'fg2_made')),
      ev('e4', 'h1', 'pf'),
    ]
    const f = computeGameFlow(events, players, { targetScore: 100, periodFormat: 'quarters' })
    expect(f.currentPeriod).toBe(2)
    expect(f.fouls[0]).toMatchObject({ home: 2, away: 1 })
    expect(f.fouls[1]).toMatchObject({ home: 1, away: 0 })
    expect(f.currentFouls).toEqual({ home: 1, away: 0 })
    expect(f.periodByEventId.get('e1')).toBe(1)
    expect(f.periodByEventId.get('e4')).toBe(2)
  })

  it('flags BONUS when a side reaches the 5-foul limit in the current period and clears it next period', () => {
    const fouls = Array.from({ length: 5 }, (_, i) => ev('f' + i, 'a1', 'pf'))
    let f = computeGameFlow(fouls, players, { targetScore: 100 })
    expect(f.currentBonus).toEqual({ home: false, away: true })
    const four = computeGameFlow(fouls.slice(0, 4), players, { targetScore: 100 })
    expect(four.currentBonus.away).toBe(false)
    const custom = computeGameFlow(fouls.slice(0, 4), players, { targetScore: 100, teamFoulLimit: 4 })
    expect(custom.currentBonus.away).toBe(true)
    // move to Q2: bonus resets, history keeps Q1 bonus
    f = computeGameFlow([...fouls, ...Array.from({ length: 9 }, (_, i) => ev('q' + i, 'h1', 'fg3_made'))], players, { targetScore: 100 })
    expect(f.leadingScore).toBe(27)
    expect(f.currentPeriod).toBe(2)
    expect(f.currentBonus.away).toBe(false)
    expect(f.fouls[0]).toMatchObject({ away: 5, awayBonus: true })
  })

  it('ignores voided fouls and restores period/fouls after Undo across a boundary', () => {
    const base = Array.from({ length: 12 }, (_, i) => ev('p' + i, 'h1', 'fg2_made')) // 24
    const cross = ev('cross', 'h1', 'fg2_made') // 26 -> still Q1 (before = 24)
    const after = ev('after', 'a1', 'pf') // Q2
    let f = computeGameFlow([...base, cross, after], players, { targetScore: 100 })
    expect(f.periodByEventId.get('cross')).toBe(1)
    expect(f.periodByEventId.get('after')).toBe(2)
    expect(f.fouls[1].away).toBe(1)
    f = computeGameFlow([...base, { ...cross, voided: true }, after], players, { targetScore: 100 })
    expect(f.currentPeriod).toBe(1)
    expect(f.periodByEventId.get('after')).toBe(1)
    expect(f.fouls[0].away).toBe(1)
    expect(f.fouls[1].away).toBe(0)
  })

  it('uses halves bands when the game is set to halves', () => {
    const events = Array.from({ length: 17 }, (_, i) => ev('x' + i, 'a1', 'fg3_made')) // 51
    const f = computeGameFlow(events, players, { targetScore: 100, periodFormat: 'halves' })
    expect(f.currentPeriod).toBe(2)
    expect(f.targetReached).toBe(false)
    const g = computeGameFlow([...events, ...Array.from({ length: 17 }, (_, i) => ev('y' + i, 'a1', 'fg3_made'))], players, { targetScore: 100, periodFormat: 'halves' })
    expect(g.targetReached).toBe(true)
    expect(g.currentPeriod).toBe(2)
  })
})

describe('Dexie period tagging, Start/End Game', () => {
  beforeEach(async () => { await db.delete(); await db.open() })

  it('tags events with the derived period_number and stores game format defaults', async () => {
    const g = await createGameLocal({ created_by: 'u1' })
    expect(g).toMatchObject({ target_score: 100, period_format: 'quarters', team_foul_limit: 5 })
    const p = await addGamePlayerLocal({ game_id: g.id, guest_name: 'Tunde', side: 'home' })
    const first = await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: p.id, recorded_by: 'u1', event_type: 'pf' })
    expect(first.period_number).toBe(1)
    for (let i = 0; i < 9; i++) await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: p.id, recorded_by: 'u1', event_type: 'fg3_made' })
    const q2 = await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: p.id, recorded_by: 'u1', event_type: 'pf' })
    expect(q2.period_number).toBe(2)
    const queued = await db.sync_queue.where('table').equals('game_events').toArray()
    expect(queued.every((q) => typeof q.payload.period_number === 'number')).toBe(true)
  })

  it('supports scheduled games with explicit Start, and early End before the target', async () => {
    const g = await createGameLocal({ created_by: 'u1', status: 'scheduled', target_score: 21, period_format: 'halves' })
    expect(g.status).toBe('scheduled')
    expect((await updateGameLocal(g.id, { status: 'live' }))?.status).toBe('live')
    const p = await addGamePlayerLocal({ game_id: g.id, guest_name: 'Kemi' })
    await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: p.id, recorded_by: 'u1', event_type: 'fg3_made' })
    const ended = await updateGameLocal(g.id, { status: 'completed' })
    expect(ended?.status).toBe('completed')
    expect(ended?.home_score).toBe(3)
    expect(ended?.target_score).toBe(21)
  })

  it('a stat logged on a not-yet-started game does not start it (only the explicit Start button does)', async () => {
    const g = await createGameLocal({ created_by: 'u1', status: 'scheduled' })
    const p = await addGamePlayerLocal({ game_id: g.id, guest_name: 'Kemi' })
    await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: p.id, recorded_by: 'u1', event_type: 'fg2_made' })
    expect((await db.games.get(g.id))?.status).toBe('scheduled')
    expect((await db.games.get(g.id))?.clock_running).toBe(false)
    await voidLatestGameEventLocal(g.id)
    expect((await db.games.get(g.id))?.home_score).toBe(0)
  })
})

describe('offline-first feedback queueing', () => {
  beforeEach(async () => { await db.delete(); await db.open() })

  it('writes feedback locally and queues it; pushes in one batch with the signed-in user id', async () => {
    await saveFeedbackLocal({ user_id: null, device_id: 'dev-1', category: 'feature_request', message: '  Add shot chart  ', page_context: '/profile' })
    await saveFeedbackLocal({ user_id: null, device_id: 'dev-1', category: 'bug', message: 'Undo lagged' })
    expect(await db.feedback_entries.count()).toBe(2)
    expect((await db.feedback_entries.orderBy("created_at").toArray())[0].message).toBe('Add shot chart')
    expect(await db.sync_queue.where('table').equals('feedback').count()).toBe(2)

    const calls: { table: string; rows: Record<string, unknown>[] }[] = []
    const remote: Remote = {
      async upsert(table, rows) { calls.push({ table, rows }) },
      async rpc() {}, async remove() {}, async pull() { return [] },
    }
    const res = await pushQueue(remote, 200, false, 'user-123')
    expect(res.failed).toBe(0)
    expect(calls).toHaveLength(1)
    expect(calls[0].table).toBe('feedback')
    expect(calls[0].rows.every((r) => r.user_id === 'user-123' && !('_dirty' in r))).toBe(true)
    expect(await db.sync_queue.count()).toBe(0)
  })

  it('rejects empty feedback', async () => {
    await expect(saveFeedbackLocal({ user_id: null, device_id: null, category: 'experience', message: '   ' })).rejects.toThrow()
  })
})

describe('height cm <-> ft/in', () => {
  it('converts cm to ft/in with rollover', () => {
    expect(cmToFeetInches(185)).toEqual({ feet: 6, inches: 1 })
    expect(cmToFeetInches(183)).toEqual({ feet: 6, inches: 0 })
    expect(cmToFeetInches(182)).toEqual({ feet: 6, inches: 0 })
    expect(cmToFeetInches(170)).toEqual({ feet: 5, inches: 7 })
  })
  it('converts ft/in to cm and formats both units', () => {
    expect(feetInchesToCm(6, 1)).toBe(185)
    expect(feetInchesToCm(5, 7)).toBe(170)
    expect(formatHeight(185)).toBe('185 cm (' + "6'1\"" + ')')
    expect(formatHeight(null)).toBe('–')
  })
  it('round-trips typical heights within 1 cm', () => {
    for (let cm = 140; cm <= 220; cm++) {
      const { feet, inches } = cmToFeetInches(cm)
      expect(Math.abs(feetInchesToCm(feet, inches) - cm)).toBeLessThanOrEqual(1)
    }
  })
})

describe('avatar helpers', () => {
  it('measures data URL bytes and center-crops to a square', () => {
    expect(dataUrlBytes('data:image/png;base64,' + btoa('hello'))).toBe(5)
    expect(squareCrop(400, 200)).toEqual({ sx: 100, sy: 0, size: 200 })
  })
})
