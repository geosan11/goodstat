import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { GameLogPage } from '../pages/GameLogPage'
import { addGamePlayerLocal, createGameLocal, db, recordEventAndUpdateScoreLocal, voidLatestGameEventLocal } from '../db/dexie'
import { computeGameFlow } from './periods'
import type { EventType } from './types'

let t = 0
function ev(id: string, player: string, type: EventType, voided = false) {
  t++
  return { id, game_player_id: player, event_type: type, voided, occurred_at: new Date(1_700_000_000_000 + t * 1000).toISOString() }
}
const players = [
  { id: 'h1', side: 'home' as const }, { id: 'h2', side: 'home' as const },
  { id: 'a1', side: 'away' as const }, { id: 'a2', side: 'away' as const },
]

describe('per-period team rollup for all core stats', () => {
  it('rolls every player tap up to the side for the active period across Q1–Q4', () => {
    const events = [
      // Q1 (leading <= 25)
      ev('1', 'h1', 'ft_made'), ev('2', 'h2', 'fg2_made'), ev('3', 'h1', 'fg3_made'),
      ev('4', 'h1', 'reb_def'), ev('5', 'h2', 'reb_off'), ev('6', 'h1', 'ast'), ev('7', 'h2', 'stl'),
      ev('8', 'h1', 'blk'), ev('9', 'h2', 'tov'), ev('10', 'h1', 'pf'),
      ev('11', 'a1', 'fg3_made'), ev('12', 'a2', 'reb_def'), ev('13', 'a1', 'ast'), ev('14', 'a2', 'pf'),
      // push home to 27 -> Q2
      ...Array.from({ length: 7 }, (_, i) => ev('q' + i, 'h1', 'fg3_made')), // home 6 + 21 = 27
      // Q2 events
      ev('15', 'a1', 'fg2_made'), ev('16', 'a2', 'stl'), ev('17', 'h2', 'blk'),
    ]
    const f = computeGameFlow(events, players, { targetScore: 100, periodFormat: 'quarters' })
    expect(f.currentPeriod).toBe(2)
    expect(f.teamStats[0].home).toMatchObject({ pts: 27, ft: 1, fg2: 1, fg3: 8, reb: 2, reb_off: 1, reb_def: 1, ast: 1, stl: 1, blk: 1, tov: 1, pf: 1 })
    expect(f.teamStats[0].away).toMatchObject({ pts: 3, fg3: 1, reb: 1, ast: 1, pf: 1 })
    expect(f.teamStats[1].away).toMatchObject({ pts: 2, fg2: 1, stl: 1 })
    expect(f.teamStats[1].home).toMatchObject({ blk: 1, pts: 0 })
    expect(f.currentTeamStats.away).toMatchObject({ pts: 2, stl: 1 })
    expect(f.teamTotals.home.pts).toBe(27)
    expect(f.teamTotals.away.pts).toBe(5)
    // history preserved after advancing
    expect(f.teamStats[0].home.reb).toBe(2)
    expect(f.fouls[0]).toMatchObject({ home: 1, away: 1 })
  })

  it('keeps Q2/Q3/Q4 history and flags bonus per period', () => {
    const events = [
      ...Array.from({ length: 9 }, (_, i) => ev('a' + i, 'h1', 'fg3_made')), // 27 -> Q2 next
      ...Array.from({ length: 5 }, (_, i) => ev('f' + i, 'a1', 'pf')), // Q2 away 5 fouls bonus
      ...Array.from({ length: 8 }, (_, i) => ev('b' + i, 'h1', 'fg3_made')), // 51 -> Q3 next
      ev('c1', 'a2', 'reb_def'),
      ...Array.from({ length: 9 }, (_, i) => ev('d' + i, 'a1', 'fg3_made')), // away 29... leading is home 51 -> Q3
      ...Array.from({ length: 9 }, (_, i) => ev('e' + i, 'h2', 'fg3_made')), // home 78 -> Q4 next
      ev('g1', 'h1', 'ast'),
    ]
    const f = computeGameFlow(events, players, { targetScore: 100, periodFormat: 'quarters' })
    expect(f.teamStats.map((p) => p.label)).toEqual(['Q1', 'Q2', 'Q3', 'Q4'])
    expect(f.teamStats[0].home.pts).toBe(27)
    expect(f.teamStats[1].away).toMatchObject({ pf: 5 })
    expect(f.fouls[1].awayBonus).toBe(true)
    expect(f.teamStats[1].home.pts).toBe(24)
    expect(f.teamStats[2].away).toMatchObject({ reb: 1, pts: 27 })
    expect(f.currentPeriod).toBe(4)
    expect(f.teamStats[2].home.pts).toBe(27)
    expect(f.teamStats[3].home).toMatchObject({ pts: 0, ast: 1 })
    expect(f.teamTotals.home.pts).toBe(78)
    expect(f.currentBonus).toEqual({ home: false, away: false })
  })

  it('supports halves and recalculates history accurately when Undoing across a boundary', () => {
    const base = Array.from({ length: 24 }, (_, i) => ev('p' + i, 'h1', 'fg2_made')) // 48
    const cross = ev('cross', 'h1', 'fg3_made') // 51, logged while leading 48 -> H1
    const after = [ev('r', 'a1', 'reb_def'), ev('s', 'a1', 'fg2_made')] // H2
    let f = computeGameFlow([...base, cross, ...after], players, { targetScore: 100, periodFormat: 'halves' })
    expect(f.teamStats.map((p) => p.label)).toEqual(['H1', 'H2'])
    expect(f.teamStats[0].home.pts).toBe(51)
    expect(f.teamStats[1].away).toMatchObject({ reb: 1, pts: 2 })
    expect(f.currentPeriod).toBe(2)
    f = computeGameFlow([...base, { ...cross, voided: true }, ...after], players, { targetScore: 100, periodFormat: 'halves' })
    expect(f.currentPeriod).toBe(1)
    expect(f.teamStats[0].home.pts).toBe(48)
    expect(f.teamStats[0].away).toMatchObject({ reb: 1, pts: 2 })
    expect(f.teamStats[1].away).toMatchObject({ reb: 0, pts: 0 })
    expect(f.teamTotals.away.pts).toBe(2)
  })

  it('ignores missed shots for counted stats', () => {
    const f = computeGameFlow([ev('m1', 'h1', 'fg2_miss'), ev('m2', 'h1', 'ft_miss')], players, {})
    expect(f.teamTotals.home).toMatchObject({ pts: 0, fg2: 0, ft: 0 })
  })
})

describe('Quick-Log and Live Box Score team rollups', () => {
  beforeEach(async () => { await db.delete(); await db.open() })

  it('shows the active-period team rollup and historical team stats by period, updating on Undo', async () => {
    const user = userEvent.setup()
    const g = await createGameLocal({ created_by: 'u1', home_label: 'Younger Guys', away_label: 'Veterans' })
    const h = await addGamePlayerLocal({ game_id: g.id, guest_name: 'Tunde', side: 'home' })
    const a = await addGamePlayerLocal({ game_id: g.id, guest_name: 'Kunle', side: 'away' })
    for (const type of ['fg2_made', 'reb_def', 'ast', 'stl', 'blk', 'tov', 'pf'] as EventType[]) {
      await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: h.id, recorded_by: 'u1', event_type: type })
    }
    await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: a.id, recorded_by: 'u1', event_type: 'fg3_made' })

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/games/' + g.id]}>
          <Routes><Route path="/games/:gameId" element={<GameLogPage />} /></Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    const rollup = await screen.findByTestId('active-period-rollup')
    const homeRow = within(rollup).getByTestId('rollup-home')
    expect(homeRow).toHaveTextContent('Younger')
    const cell = (row: HTMLElement, stat: string) => row.querySelector('[data-stat="' + stat + '"]')!.textContent
    // Dexie live queries resolve asynchronously; wait for the logged stats to render.
    await waitFor(() => expect(cell(screen.getByTestId('rollup-home'), 'pts')).toBe('2'))
    expect(cell(homeRow, 'reb')).toBe('1')
    expect(cell(homeRow, 'ast')).toBe('1')
    expect(cell(homeRow, 'pf')).toBe('1')
    expect(cell(within(rollup).getByTestId('rollup-away'), 'pts')).toBe('3')

    await user.click(screen.getByTestId('team-stats-toggle'))
    const history = screen.getByTestId('team-stats-history')
    expect(history).toHaveTextContent('Team stats by period')
    const ptsRow = history.querySelector('[data-stat-row="pts"]')!
    expect(ptsRow.textContent).toContain('2')
    expect(ptsRow.textContent).toContain('3')

    // Move to Q2: 2 + 24 = 26
    for (let i = 0; i < 8; i++) await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: h.id, recorded_by: 'u1', event_type: 'fg3_made' }) // home 2 + 24 = 26
    await waitFor(() => expect(screen.getByTestId('period-badge')).toHaveTextContent('Q2 · 26–50'))
    // The +3 that reached 26 belongs to Q1 (logged while leading <= 25), so Q2 starts empty.
    expect(cell(screen.getByTestId('rollup-home'), 'pts')).toBe('0')
    expect(cell(screen.getByTestId('rollup-home'), 'reb')).toBe('0') // active period reset
    await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: h.id, recorded_by: 'u1', event_type: 'fg2_made' })
    await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: h.id, recorded_by: 'u1', event_type: 'ast' })
    await waitFor(() => expect(cell(screen.getByTestId('rollup-home'), 'pts')).toBe('2'))
    await waitFor(() => expect(cell(screen.getByTestId('rollup-home'), 'ast')).toBe('1'))
    const q1HomeReb = () => screen.getByTestId('team-stats-history').querySelector('[data-stat-row="reb"]')!.textContent
    expect(q1HomeReb()).toContain('1') // Q1 rebounds kept in history

    // Select Q1 via period selector
    await user.click(within(screen.getByTestId('team-stats-history')).getByRole('button', { name: /^Q1/ }))
    const q1pts = screen.getByTestId('team-stats-table').querySelector('[data-stat-row="pts"]')!.textContent!
    expect(q1pts).toContain('26') // Q1 history preserved
    expect(screen.getByTestId('team-stats-table').querySelector('[data-stat-row="reb"]')!.textContent).toContain('1')

    // Undo back across boundary -> Q1 active again
    for (let i = 0; i < 8; i++) await voidLatestGameEventLocal(g.id)
    await waitFor(() => expect(screen.getByTestId('period-badge')).toHaveTextContent('Q1 · 0–25'))
  })
})
