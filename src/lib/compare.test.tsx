import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { GameLogPage } from '../pages/GameLogPage'
import { TeamsPage } from '../pages/TeamsPage'
import { StatCompareBars, barWidths, rowLeader } from '../components/StatCompareBars'
import { addRosterLocal, createGameLocal, db, recordEventAndUpdateScoreLocal } from '../db/dexie'
import { buildRoster } from './roster'
import {
  aggregateLine, gameCompareSections, missesTracked, pct, seasonCompareSections, seasonPlayers, emptyLine,
} from './compare'
import type { EventType, GameEvent, GamePlayer } from './types'
import { chooseCustomOption } from '../test/customSelect'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

async function log(gameId: string, playerId: string, types: EventType[]) {
  for (const t of types) await recordEventAndUpdateScoreLocal({ game_id: gameId, game_player_id: playerId, recorded_by: 'u1', event_type: t })
}

async function seedGame(title = 'Compare Night') {
  const g = await createGameLocal({ created_by: 'u1', title, home_label: 'Younger Guys', away_label: 'Veterans' })
  const ps = await addRosterLocal(g.id, buildRoster('Tunde, Chidi', 'Kunle, Emeka'))
  const by = (n: string) => ps.find((p) => p.guest_name === n)!
  return { g, tunde: by('Tunde'), chidi: by('Chidi'), kunle: by('Kunle'), emeka: by('Emeka') }
}

function renderGame(id: string) {
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/games/' + id]}>
        <Routes><Route path="/games/:gameId" element={<GameLogPage />} /></Routes>
      </MemoryRouter>
    </AuthProvider>,
  )
}

const rowText = (root: HTMLElement, key: string) => {
  const r = root.querySelector('[data-stat-row="' + key + '"]') as HTMLElement
  return {
    left: within(r).getByTestId('compare-left-value').textContent,
    right: within(r).getByTestId('compare-right-value').textContent,
    leader: r.getAttribute('data-leader'),
    lw: within(r).getByTestId('compare-left-bar').getAttribute('data-width'),
    rw: within(r).getByTestId('compare-right-bar').getAttribute('data-width'),
  }
}

describe('StatCompareBars helpers', () => {
  it('scales bars to the larger value and handles 0-0, negatives and non-finite values', () => {
    expect(barWidths(5, 10)).toEqual({ left: 50, right: 100 })
    expect(barWidths(0, 0)).toEqual({ left: 0, right: 0 })
    expect(barWidths(null, null)).toEqual({ left: 0, right: 0 })
    expect(barWidths(-3, 4)).toEqual({ left: 0, right: 100 })
    expect(barWidths(NaN, Infinity)).toEqual({ left: 0, right: 0 })
  })

  it('bolds the higher value normally and the lower value for lower-is-better stats', () => {
    const v = (n: number | null) => ({ value: n, text: String(n) })
    expect(rowLeader({ left: v(10), right: v(4) })).toBe('left')
    expect(rowLeader({ left: v(1), right: v(4), lowerIsBetter: true })).toBe('left')
    expect(rowLeader({ left: v(5), right: v(2), lowerIsBetter: true })).toBe('right')
    expect(rowLeader({ left: v(2), right: v(2) })).toBe('tie')
    expect(rowLeader({ left: v(null), right: v(2) })).toBeNull()
  })

  it('renders header, sections and pill row with the active pill marked', async () => {
    const user = userEvent.setup()
    let active = 'match'
    const periods = [{ key: 'match', label: 'Match', period: null }, { key: 'p1', label: 'Q1', period: 1 }]
    const { rerender } = render(
      <StatCompareBars
        left={{ name: 'Younger Guys', headline: 12 }}
        right={{ name: 'Veterans', headline: 9 }}
        sections={[{ title: 'Scoring', rows: [{ key: 'tov', label: 'Turnovers', left: { value: 3, text: '3' }, right: { value: 1, text: '1' }, lowerIsBetter: true }] }]}
        periods={periods}
        activePeriod={active}
        onPeriodChange={(k) => { active = k }}
      />,
    )
    expect(screen.getByTestId('compare-left-name')).toHaveTextContent('Younger Guys')
    expect(screen.getByTestId('compare-right-headline')).toHaveTextContent('9')
    expect(screen.getByRole('button', { name: 'Match' })).toHaveAttribute('aria-pressed', 'true')
    expect(rowText(screen.getByTestId('stat-compare-bars'), 'tov').leader).toBe('right')
    await user.click(screen.getByRole('button', { name: 'Q1' }))
    expect(active).toBe('p1')
    rerender(
      <StatCompareBars left={{ name: 'A', headline: 0 }} right={{ name: 'B', headline: 0 }} sections={[]} periods={periods} activePeriod="p1" onPeriodChange={() => {}} />,
    )
    expect(screen.getByRole('button', { name: 'Q1' })).toHaveAttribute('aria-pressed', 'true')
  })
})

describe('compare aggregation', () => {
  const ev = (pid: string, t: EventType, voided = false) => ({ game_player_id: pid, event_type: t, voided })

  it('counts only recorded, non-voided events and never produces NaN percentages', () => {
    const line = aggregateLine([ev('a', 'fg2_made'), ev('a', 'fg3_made'), ev('a', 'ft_made'), ev('a', 'reb_off'), ev('a', 'tov'), ev('a', 'ast', true), ev('b', 'blk')], new Set(['a']))
    expect(line).toMatchObject({ pts: 6, fg2: 1, fg3: 1, ft: 1, reb: 1, reb_off: 1, tov: 1, ast: 0, blk: 0 })
    expect(pct(0, 0)).toBeNull()
    expect(pct(3, 4)).toBe(75)
    expect(missesTracked([line])).toBe(false)
    const sections = gameCompareSections(line, emptyLine(), { teamShare: true })
    const all = sections.flatMap((s) => s.rows)
    expect(all.some((r) => r.key.endsWith('_pct'))).toBe(false)
    const shareRow = all.find((r) => r.key === 'pts_share')!
    expect(shareRow.left.text).toBe('100.0%')
    const zero = gameCompareSections(emptyLine(), emptyLine(), { teamShare: true }).flatMap((s) => s.rows)
    expect(zero.find((r) => r.key === 'pts_share')!.left).toEqual({ value: null, text: '–' })
    expect(JSON.stringify(zero)).not.toMatch(/NaN|Infinity/)
  })

  it('shows shooting percentages only when missed shots were actually recorded', () => {
    const l = aggregateLine([ev('a', 'fg2_made'), ev('a', 'fg2_miss'), ev('a', 'fg3_miss')], new Set(['a']))
    const rows = gameCompareSections(l, emptyLine()).flatMap((s) => s.rows)
    expect(rows.find((r) => r.key === 'fg_pct')!.left.text).toBe('33.3% (1/3)')
    expect(rows.find((r) => r.key === 'fg3_pct')!.left.text).toBe('0.0% (0/1)')
    expect(rows.find((r) => r.key === 'ft_pct')!.left).toEqual({ value: null, text: '–' })
  })

  it('groups season players by name across games and computes averages and totals', () => {
    const now = ''
    const p = (id: string, game: string, name: string): GamePlayer => ({ id, game_id: game, user_id: null, guest_name: name, side: 'home', jersey_number: null, created_at: now, updated_at: now })
    const e = (id: string, game: string, pid: string, t: EventType): GameEvent => ({ id, client_id: id, game_id: game, game_player_id: pid, recorded_by: 'u', event_type: t, period: null, occurred_at: now, voided: false, created_at: now, updated_at: now })
    const players = [p('a1', 'g1', 'Tunde'), p('b1', 'g1', 'Kunle'), p('a2', 'g2', 'tunde '), p('b2', 'g2', 'Kunle')]
    const events = [e('1', 'g1', 'a1', 'fg3_made'), e('2', 'g1', 'a1', 'fg2_made'), e('3', 'g2', 'a2', 'ft_made'), e('4', 'g2', 'b2', 'reb_def'), e('5', 'g1', 'b1', 'tov')]
    const season = seasonPlayers(players, events)
    const tunde = season.find((s) => s.key === 'n:tunde')!
    const kunle = season.find((s) => s.key === 'n:kunle')!
    expect(tunde.games).toBe(2)
    expect(tunde.total.pts).toBe(6)
    const avg = seasonCompareSections(tunde, kunle, 'averages')
    expect(avg.flatMap((s) => s.rows).find((r) => r.key === 'pts')!.left.text).toBe('3')
    const tot = seasonCompareSections(tunde, kunle, 'totals')
    expect(tot.flatMap((s) => s.rows).find((r) => r.key === 'pts')!.left.text).toBe('6')
    expect(tot.flatMap((s) => s.rows).find((r) => r.key === 'gp')!.right.text).toBe('2')
    expect(tot.flatMap((s) => s.rows).find((r) => r.key === 'tov')!.lowerIsBetter).toBe(true)
  })

  it('does not double-count missed shots in season player comparison', () => {
    const now = ''
    const p = (id: string, game: string, name: string): GamePlayer => ({ id, game_id: game, user_id: null, guest_name: name, side: 'home', jersey_number: null, created_at: now, updated_at: now })
    const e = (id: string, game: string, pid: string, t: EventType): GameEvent => ({ id, client_id: id, game_id: game, game_player_id: pid, recorded_by: 'u', event_type: t, period: null, occurred_at: now, voided: false, created_at: now, updated_at: now })
    const players = [p('a1', 'g1', 'Tunde')]
    const events = [
      e('1', 'g1', 'a1', 'fg2_made'),
      e('2', 'g1', 'a1', 'fg2_made'),
      e('3', 'g1', 'a1', 'fg2_miss'),
    ]
    const tunde = seasonPlayers(players, events).find((s) => s.key === 'n:tunde')!
    expect(tunde.total.fg2).toBe(2)
    expect(tunde.total.fg2_miss).toBe(1)
    const fga = tunde.total.fg2 + tunde.total.fg3 + tunde.total.fg2_miss + tunde.total.fg3_miss
    expect(fga).toBe(3)
    const rows = seasonCompareSections(tunde, tunde, 'totals').flatMap((s) => s.rows)
    expect(rows.find((r) => r.key === 'fg_pct')!.left.text).toBe('66.7% (2/3)')
  })
})

describe('Game stats tabs: Team vs Team and Player vs Player', () => {
  it('keeps the box score as default and compares teams with period filtering', async () => {
    const { g, tunde, chidi, kunle } = await seedGame()
    // Q1 of a game to 100 ends when the leading score passes 25.
    await log(g.id, tunde.id, ['fg3_made', 'fg3_made', 'fg2_made', 'reb_def', 'ast'])
    await log(g.id, kunle.id, ['fg2_made', 'fg2_made', 'tov', 'tov', 'pf'])
    await log(g.id, chidi.id, Array(10).fill('fg2_made') as EventType[]) // home reaches 28 -> Q2
    await log(g.id, kunle.id, ['fg3_made', 'stl'])
    renderGame(g.id)
    const user = userEvent.setup()
    await user.click(await screen.findByTestId('team-stats-toggle'))
    expect(await screen.findByTestId('live-box-score')).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Team Stats' }))
    const team = await screen.findByTestId('team-compare')
    expect(screen.queryByTestId('live-box-score')).not.toBeInTheDocument()
    expect(screen.getByTestId('compare-left-name')).toHaveTextContent('Younger Guys')
    expect(screen.getByTestId('compare-right-name')).toHaveTextContent('Veterans')
    expect(rowText(team, 'pts')).toMatchObject({ left: '28', right: '7', leader: 'left' })
    expect(rowText(team, 'tov')).toMatchObject({ left: '0', right: '2', leader: 'left' })
    expect(rowText(team, 'pts_share').left).toBe('80.0%')

    const pills = within(team).getByTestId('compare-period-pills')
    await user.click(within(pills).getByRole('button', { name: 'Q1' }))
    expect(within(pills).getByRole('button', { name: 'Q1' })).toHaveAttribute('aria-pressed', 'true')
    expect(rowText(team, 'pts')).toMatchObject({ left: '26', right: '4' })
    expect(rowText(team, 'reb')).toMatchObject({ left: '1', right: '0' })
    await user.click(within(pills).getByRole('button', { name: 'Q2' }))
    expect(rowText(team, 'pts')).toMatchObject({ left: '2', right: '3' })
    expect(rowText(team, 'stl')).toMatchObject({ left: '0', right: '1' })
    await user.click(within(pills).getByRole('button', { name: 'Match' }))
    expect(rowText(team, 'pts')).toMatchObject({ left: '28', right: '7' })

    await user.click(screen.getByRole('tab', { name: 'Box Score' }))
    expect(await screen.findByTestId('live-box-score')).toBeInTheDocument()
    expect(screen.getByTestId('team-stats-history')).toBeInTheDocument()
  })

  it('defaults player comparison to each side top scorer and updates when players change', async () => {
    const { g, tunde, chidi, kunle, emeka } = await seedGame()
    await log(g.id, tunde.id, ['fg2_made', 'ast'])
    await log(g.id, chidi.id, ['fg3_made', 'fg3_made', 'reb_def'])
    await log(g.id, kunle.id, ['fg3_made', 'stl'])
    await log(g.id, emeka.id, ['ft_made', 'tov'])
    renderGame(g.id)
    const user = userEvent.setup()
    await user.click(await screen.findByTestId('team-stats-toggle'))
    await user.click(await screen.findByRole('tab', { name: 'Compare Players' }))
    const pc = await screen.findByTestId('player-compare')
    expect(screen.getByLabelText('Compare player 1')).toHaveAttribute('data-value', chidi.id)
    expect(screen.getByLabelText('Compare player 2')).toHaveAttribute('data-value', kunle.id)
    expect(rowText(pc, 'pts')).toMatchObject({ left: '6', right: '3', leader: 'left' })

    await chooseCustomOption(screen.getByLabelText('Compare player 1'), { value: tunde.id }, user)
    await waitFor(() => expect(rowText(pc, 'pts')).toMatchObject({ left: '2', right: '3', leader: 'right' }))
    expect(rowText(pc, 'ast')).toMatchObject({ left: '1', right: '0' })
    await chooseCustomOption(screen.getByLabelText('Compare player 2'), { value: emeka.id }, user)
    await waitFor(() => expect(rowText(pc, 'pts')).toMatchObject({ left: '2', right: '1' }))
    expect(rowText(pc, 'tov')).toMatchObject({ left: '0', right: '1', leader: 'left' })
    expect(pc.textContent).not.toMatch(/NaN|Infinity/)
  })

  it('shows clean zeros for a game with no stats', async () => {
    const { g } = await seedGame()
    renderGame(g.id)
    const user = userEvent.setup()
    await user.click(await screen.findByTestId('team-stats-toggle'))
    await user.click(await screen.findByRole('tab', { name: 'Team Stats' }))
    const team = await screen.findByTestId('team-compare')
    expect(rowText(team, 'pts')).toMatchObject({ left: '0', right: '0', leader: 'tie', lw: '0', rw: '0' })
    expect(rowText(team, 'pts_share').left).toBe('–')
    expect(team.textContent).not.toMatch(/NaN|Infinity/)
  })
})

describe('Teams page season player comparison', () => {
  it('compares players across local games with averages and totals', async () => {
    const a = await seedGame('Game 1')
    await db.games.update(a.g.id, { status: 'completed' })
    await log(a.g.id, a.tunde.id, ['fg3_made', 'fg2_made'])
    await log(a.g.id, a.kunle.id, ['fg2_made', 'tov'])
    const b = await seedGame('Game 2')
    await db.games.update(b.g.id, { status: 'completed' })
    await log(b.g.id, b.tunde.id, ['ft_made', 'reb_def'])
    // Live game should be ignored by Season Player Compare
    const live = await seedGame('Live Run')
    await log(live.g.id, live.tunde.id, ['fg3_made', 'fg3_made', 'fg3_made'])
    render(<AuthProvider><MemoryRouter><TeamsPage /></MemoryRouter></AuthProvider>)
    await userEvent.setup().click(await screen.findByTestId('teams-tab-compare'))
    const card = await screen.findByTestId('season-player-compare')
    await waitFor(() => expect(within(card).getByLabelText('Season player 1')).toBeInTheDocument())
    await chooseCustomOption(within(card).getByLabelText('Season player 1'), { label: /^Tunde/ })
    await chooseCustomOption(within(card).getByLabelText('Season player 2'), { label: /^Kunle/ })
    await waitFor(() => expect(rowText(card, 'gp')).toMatchObject({ left: '2', right: '2' }))
    expect(rowText(card, 'pts')).toMatchObject({ left: '3', right: '1' })
    await userEvent.setup().click(within(card).getByRole('button', { name: 'Totals' }))
    await waitFor(() => expect(rowText(card, 'pts')).toMatchObject({ left: '6', right: '2' }))
    expect(rowText(card, 'tov')).toMatchObject({ left: '0', right: '1', leader: 'left' })
  })
})
