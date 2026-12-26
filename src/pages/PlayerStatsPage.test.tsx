import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { PlayerStatsPage } from './PlayerStatsPage'
import { db, getLocalUserId } from '../db/dexie'
import type { EventType, GameStatus, Side } from '../lib/types'

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  localStorage.clear()
})
afterEach(() => cleanup())

const ts = (d: number) => new Date(2026, 11, d, 12).toISOString()
let k = 0

async function addGame(id: string, court: string | null, d: number, labels?: [string, string], status: GameStatus = 'completed', extra: Record<string, unknown> = {}) {
  await db.games.add({
    id, created_by: 'me', team_id: null, title: null, court_name: court, played_at: ts(d), status,
    home_score: 0, away_score: 0, home_label: labels?.[0] ?? null, away_label: labels?.[1] ?? null,
    created_at: ts(d), updated_at: ts(d), ...extra,
  })
}
async function addPlayer(game_id: string, name: string, side: Side, user_id: string | null = null) {
  await db.game_players.add({ id: game_id + '-' + name, game_id, user_id, guest_name: name, side, jersey_number: null, created_at: ts(1), updated_at: ts(1) })
}
async function addEvents(game_id: string, name: string, type: EventType, count = 1, voided = false) {
  for (let i = 0; i < count; i++) {
    k++
    await db.game_events.add({ id: 'e' + k, client_id: 'c' + k, game_id, game_player_id: game_id + '-' + name, recorded_by: 'me', event_type: type, period: 1, voided, occurred_at: ts(1), created_at: ts(1), updated_at: ts(1) })
  }
}

async function seed() {
  await addGame('g1', 'Rowe Park', 10, ['Younger Guys', 'Veterans'], 'completed', { period_elapsed_seconds: [600, 640, 638, 0] })
  await addPlayer('g1', 'Ann', 'home'); await addPlayer('g1', 'Cy', 'away')
  await addEvents('g1', 'Ann', 'fg2_made', 4); await addEvents('g1', 'Ann', 'fg3_made'); await addEvents('g1', 'Ann', 'ft_made', 3)
  await addEvents('g1', 'Ann', 'reb_def', 5); await addEvents('g1', 'Ann', 'ast', 3)
  await addEvents('g1', 'Ann', 'ft_made', 4, true) // undone free throws must not count
  await addEvents('g1', 'Cy', 'fg2_made', 2)

  await addGame('g2', 'Lekki Court', 12, ['Veterans', 'Younger Guys'])
  await addPlayer('g2', 'Cy', 'home'); await addPlayer('g2', 'Ann', 'away')
  await addEvents('g2', 'Ann', 'ft_made', 2); await addEvents('g2', 'Ann', 'fg2_made', 2)
  await addEvents('g2', 'Cy', 'fg2_made', 5)
}

const renderAt = (path: string) => render(
  <AuthProvider>
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/players/:playerId" element={<PlayerStatsPage />} />
        <Route path="/me" element={<PlayerStatsPage />} />
        <Route path="/games/:gameId" element={<p>game detail</p>} />
      </Routes>
    </MemoryRouter>
  </AuthProvider>,
)

describe('PlayerStatsPage', () => {
  it('renders the header, KPIs and the match log newest first with FT labels', async () => {
    await seed()
    renderAt('/players/' + encodeURIComponent('n:ann'))
    const header = await screen.findByTestId('player-stats-header')
    expect(within(header).getByRole('heading', { level: 1 })).toHaveTextContent('Ann')
    expect(within(header).getByTestId('player-avatar-fallback')).toHaveTextContent('A')
    expect(within(header).getByTestId('player-team-strip')).toHaveTextContent('Younger Guys')
    const kpis = within(header).getByTestId('player-kpis')
    expect(kpis).toHaveTextContent('GP')
    expect(kpis).toHaveTextContent('1-1')
    expect(kpis).toHaveTextContent('10.0') // PPG (14 + 6) / 2

    await userEvent.click(screen.getByTestId('profile-more-stats-btn'))
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Matches', 'Career', 'Courts'])
    expect(screen.getByRole('tab', { name: 'Matches' })).toHaveAttribute('aria-selected', 'true')

    const rows = screen.getAllByTestId('player-match-row')
    expect(rows).toHaveLength(2)

    const g1 = rows[1]!
    expect(g1).toHaveTextContent('10.12.')
    expect(g1).toHaveTextContent('31:18')
    const stats = within(g1).getByTestId('player-match-stats')
    expect(stats).toHaveTextContent('14PTS')
    expect(stats).not.toHaveTextContent('1PT')
    await userEvent.click(within(g1).getByRole('button'))
    const expanded = within(g1).getByTestId('player-match-expanded')
    expect(expanded).toHaveTextContent('5/5')
    expect(expanded).toHaveTextContent('REB5')
    expect(expanded).toHaveTextContent('AST3')
    expect(within(expanded).getByRole('link', { name: /Open game/i })).toHaveAttribute('href', '/games/g1')
    expect(within(g1).getByTestId('player-match-rating')).toHaveTextContent('7.0')
    expect(within(g1).getByTestId('player-match-result')).toHaveTextContent('W')
    expect(within(rows[0]!).getByTestId('player-match-result')).toHaveTextContent('L')
  })

  it('switches to Career and Courts tabs', async () => {
    await seed()
    renderAt('/players/' + encodeURIComponent('n:ann'))
    await screen.findByTestId('player-stats-header')
    await userEvent.click(screen.getByTestId('profile-pane-stats'))

    await userEvent.click(screen.getByRole('tab', { name: 'Career' }))
    expect(screen.queryByTestId('player-match-row')).toBeNull()
    const scoring = screen.getByTestId('career-scoring')
    expect(scoring).toHaveTextContent('FT (Free Throws)')
    expect(scoring).toHaveTextContent('Career High PTS')
    expect(scoring).toHaveTextContent('20') // total PTS
    expect(screen.getByTestId('career-playmaking')).toHaveTextContent('Career High REB')
    const record = screen.getByTestId('career-record')
    expect(record).toHaveTextContent('Win %')
    expect(record).toHaveTextContent('50.0%')
    expect(screen.getByTestId('career-shooting-splits')).toHaveTextContent('FG%')
    expect(screen.getByTestId('career-rebound-splits')).toHaveTextContent('OR/G')
    expect(screen.getByTestId('career-rebound-splits')).toHaveTextContent('DF/G')

    await userEvent.click(screen.getByRole('tab', { name: 'Courts' }))
    const courts = screen.getAllByTestId('player-court-row')
    expect(courts.map((r) => within(r).getAllByRole('cell')[0]!.textContent).sort()).toEqual(['Lekki Court', 'Rowe Park'])
    const teams = screen.getAllByTestId('player-team-row')
    expect(teams).toHaveLength(1)
    expect(teams[0]).toHaveTextContent('Younger Guys')
  })

  it('shows an empty state when the player has no completed games', async () => {
    await addGame('g5', 'Rowe Park', 3, undefined, 'live')
    await addPlayer('g5', 'Ann', 'home')
    renderAt('/players/' + encodeURIComponent('n:ann'))
    expect(await screen.findByTestId('player-matches-empty')).toHaveTextContent('No completed games yet')
  })

  it('falls back to the current local user when no player is given', async () => {
    const uid = await getLocalUserId(null)
    await addGame('g1', 'Rowe Park', 10)
    await addPlayer('g1', 'George', 'home', uid); await addPlayer('g1', 'Cy', 'away')
    await addEvents('g1', 'George', 'fg3_made', 2)
    renderAt('/me')
    const header = await screen.findByTestId('player-stats-header')
    expect(within(header).getByRole('heading', { level: 1 })).toHaveTextContent('George')
    expect(screen.getAllByTestId('player-match-row')).toHaveLength(1)
  })

  it('accepts an explicit playerKey prop', async () => {
    await seed()
    render(<AuthProvider><MemoryRouter><PlayerStatsPage playerKey="n:cy" /></MemoryRouter></AuthProvider>)
    const header = await screen.findByTestId('player-stats-header')
    expect(within(header).getByRole('heading', { level: 1 })).toHaveTextContent('Cy')
  })

  it('displays real shooting percentages (FG%, 2P%, 3P%, FT%) and OR/DF averages in Career tab', async () => {
    await addGame('g-splits', 'Rowe Park', 5)
    await addPlayer('g-splits', 'Tunde', 'home')
    await addPlayer('g-splits', 'Chidi', 'away')
    // 2PT: 3/5 (60.0%), 3PT: 1/2 (50.0%), FT: 3/4 (75.0%) -> FG: 4/7 (57.1%), PTS: 12
    await addEvents('g-splits', 'Tunde', 'fg2_made', 3)
    await addEvents('g-splits', 'Tunde', 'fg2_miss', 2)
    await addEvents('g-splits', 'Tunde', 'fg3_made', 1)
    await addEvents('g-splits', 'Tunde', 'fg3_miss', 1)
    await addEvents('g-splits', 'Tunde', 'ft_made', 3)
    await addEvents('g-splits', 'Tunde', 'ft_miss', 1)
    // Rebounds: 2 OR + 4 DF = 6 REB
    await addEvents('g-splits', 'Tunde', 'reb_off', 2)
    await addEvents('g-splits', 'Tunde', 'reb_def', 4)

    renderAt('/players/' + encodeURIComponent('n:tunde'))
    await screen.findByTestId('player-stats-header')
    await userEvent.click(screen.getByTestId('profile-pane-stats'))
    await userEvent.click(screen.getByRole('tab', { name: 'Career' }))

    const splits = screen.getByTestId('career-shooting-splits')
    expect(splits).toHaveTextContent('57.1%')
    expect(splits).toHaveTextContent('4/7')
    expect(splits).toHaveTextContent('60.0%')
    expect(splits).toHaveTextContent('3/5')
    expect(splits).toHaveTextContent('50.0%')
    expect(splits).toHaveTextContent('1/2')
    expect(splits).toHaveTextContent('75.0%')
    expect(splits).toHaveTextContent('3/4')

    const rebSplits = screen.getByTestId('career-rebound-splits')
    expect(rebSplits).toHaveTextContent('2.0')
    expect(rebSplits).toHaveTextContent('2 OR')
    expect(rebSplits).toHaveTextContent('4.0')
    expect(rebSplits).toHaveTextContent('4 DF')
  })
  it('renders the Hero PPG/RPG/APG strip, FG%/3P%/FT% efficiency bar, Playstyle Tag, and Last-5 trend arrows', async () => {
    // 6 games so Last-5 trends differ cleanly from career averages
    await addGame('t1', 'Rowe Park', 1)
    await addPlayer('t1', 'Sanni', 'home'); await addPlayer('t1', 'Opp', 'away')
    await addEvents('t1', 'Sanni', 'fg2_miss', 5)
    await addEvents('t1', 'Sanni', 'fg3_miss', 4)
    await addEvents('t1', 'Sanni', 'ft_made', 4)

    for (let d = 2; d <= 6; d++) {
      await addGame('t' + d, 'Rowe Park', d)
      await addPlayer('t' + d, 'Sanni', 'home'); await addPlayer('t' + d, 'Opp', 'away')
      await addEvents('t' + d, 'Sanni', 'fg2_made', 3)
      await addEvents('t' + d, 'Sanni', 'fg2_miss', 1)
      await addEvents('t' + d, 'Sanni', 'fg3_made', 2)
      await addEvents('t' + d, 'Sanni', 'fg3_miss', 1)
      await addEvents('t' + d, 'Sanni', 'ft_made', 1)
      await addEvents('t' + d, 'Sanni', 'ft_miss', 3)
      await addEvents('t' + d, 'Sanni', 'reb_def', 4)
      await addEvents('t' + d, 'Sanni', 'ast', 3)
    }

    renderAt('/players/' + encodeURIComponent('n:sanni'))
    const header = await screen.findByTestId('player-stats-header')
    expect(within(header).getByTestId('player-playstyle-tag')).toHaveTextContent('Sniper')
    await userEvent.click(screen.getByTestId('profile-more-stats-btn'))
    expect(screen.getByTestId('player-trend-window')).toHaveTextContent('Last 5 vs career')

    const kpis = within(header).getByTestId('player-kpis')
    expect(kpis).toHaveTextContent('PPG')
    expect(kpis).toHaveTextContent('RPG')
    expect(kpis).toHaveTextContent('APG')
    expect(screen.getByTestId('trend-ppg')).toHaveAttribute('data-direction', 'up')

    const eff = screen.getByTestId('player-efficiency-bar')
    expect(eff).toHaveTextContent('FG%')
    expect(eff).toHaveTextContent('3P%')
    expect(eff).toHaveTextContent('FT%')
    expect(within(eff).getByTestId('trend-fg')).toHaveAttribute('data-direction', 'up')
    expect(within(eff).getByTestId('trend-3p')).toHaveAttribute('data-direction', 'up')
    expect(within(eff).getByTestId('trend-ft')).toHaveAttribute('data-direction', 'down')
  })
  it('lands on Overview with identity, headline stats, More, and posts, then slides to Full Stats and back', async () => {
    await seed()
    const uid = await getLocalUserId(null)
    await db.feed_posts.add({
      id: 'post-ann', author_id: uid, author_name: 'Ann', body: 'Rowe Park run tonight',
      category: 'run_alert', court_name: 'Rowe Park', game_id: null, game_title: null,
      game_home_score: null, game_away_score: null, game_status: null, deleted_at: null,
      created_at: ts(12), updated_at: ts(12),
    })

    renderAt('/players/' + encodeURIComponent('n:ann'))
    const overview = await screen.findByTestId('profile-overview-pane')
    expect(within(overview).getByRole('heading', { level: 1 })).toHaveTextContent('Ann')
    expect(within(overview).getByTestId('player-kpis')).toHaveTextContent('PPG')
    expect(within(overview).getByTestId('player-kpis')).toHaveTextContent('RPG')
    expect(within(overview).getByTestId('player-kpis')).toHaveTextContent('APG')
    expect(screen.getByTestId('profile-more-stats-btn')).toHaveAttribute('aria-label', 'View full stats')
    expect(screen.getByTestId('profile-swipe-viewport')).toHaveAttribute('data-pane', 'overview')
    expect(screen.getByTestId('profile-posts')).toHaveTextContent('Posts')
    // Guest Ann matches the post by author_name.
    expect(await screen.findByTestId('profile-post')).toHaveTextContent('Rowe Park run tonight')

    await userEvent.click(screen.getByTestId('profile-more-stats-btn'))
    expect(screen.getByTestId('profile-swipe-viewport')).toHaveAttribute('data-pane', 'stats')
    expect(screen.getByTestId('profile-swipe-track')).toHaveStyle({ transform: 'translateX(-50%)' })
    expect(screen.getByTestId('player-meter')).toBeInTheDocument()
    expect(screen.getByTestId('player-efficiency-bar')).toHaveTextContent('FG%')
    expect(screen.getByRole('tab', { name: 'Matches' })).toBeInTheDocument()

    await userEvent.click(screen.getByTestId('profile-pane-overview'))
    expect(screen.getByTestId('profile-swipe-viewport')).toHaveAttribute('data-pane', 'overview')
    expect(screen.getByTestId('profile-swipe-track')).toHaveStyle({ transform: 'translateX(0%)' })
  })

  it('swipes left to Full Stats and right back to Overview, ignoring vertical scrolls', async () => {
    await seed()
    renderAt('/players/' + encodeURIComponent('n:ann'))
    const viewport = await screen.findByTestId('profile-swipe-viewport')

    const swipe = (fromX: number, toX: number, fromY: number, toY: number) => {
      act(() => {
        fireEvent.touchStart(viewport, { touches: [{ clientX: fromX, clientY: fromY }] })
        fireEvent.touchEnd(viewport, { changedTouches: [{ clientX: toX, clientY: toY }] })
      })
    }

    swipe(220, 210, 100, 260) // mostly vertical: ignored
    expect(viewport).toHaveAttribute('data-pane', 'overview')

    swipe(240, 120, 180, 186) // left past 50px
    expect(viewport).toHaveAttribute('data-pane', 'stats')

    swipe(80, 200, 180, 184) // right past 50px
    expect(viewport).toHaveAttribute('data-pane', 'overview')
  })

  it('shows a clean empty posts state', async () => {
    await seed()
    renderAt('/players/' + encodeURIComponent('n:cy'))
    expect(await screen.findByTestId('profile-posts-empty')).toHaveTextContent('No posts yet')
  })
})
