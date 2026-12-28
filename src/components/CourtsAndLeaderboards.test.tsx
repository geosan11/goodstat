import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { StandingsPage } from '../pages/StandingsPage'
import { PlayerStatsPage } from '../pages/PlayerStatsPage'
import { db } from '../db/dexie'
import { boardSnapshotKey } from '../lib/leaderboardRanks'
import type { EventType, GameStatus, Side } from '../lib/types'

let seq = 0
const isoDaysAgo = (daysAgo: number) => new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000).toISOString()

async function addGame(id: string, court: string, daysAgo: number, status: GameStatus = 'completed') {
  const t = isoDaysAgo(daysAgo)
  await db.games.add({
    id, created_by: 'me', team_id: null, title: null, court_name: court, played_at: t, status,
    home_score: 0, away_score: 0, created_at: t, updated_at: t,
  })
}
async function addPlayer(game_id: string, name: string, side: Side, user_id: string | null = null) {
  const t = isoDaysAgo(1)
  await db.game_players.add({ id: game_id + '-' + name, game_id, user_id, guest_name: name, side, jersey_number: null, created_at: t, updated_at: t })
}
async function addEvents(game_id: string, name: string, type: EventType, count = 1) {
  const t = isoDaysAgo(1)
  for (let i = 0; i < count; i++) {
    seq += 1
    await db.game_events.add({ id: 'cl-' + seq, client_id: 'clc-' + seq, game_id, game_player_id: game_id + '-' + name, recorded_by: 'me', event_type: type, period: 1, voided: false, occurred_at: t, created_at: t, updated_at: t })
  }
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  localStorage.clear()
  seq = 0
})
afterEach(() => cleanup())

describe('Upgraded Leaderboards, Courts & Profile Achievements UI', () => {
  it('renders Top-3 podium, FG% metric, time-range filter, and rank-delta pills on StandingsPage', async () => {
    await addGame('g1', 'Rowe Park Sports Centre', 2)
    await addPlayer('g1', 'Ada', 'home'); await addPlayer('g1', 'Bola', 'home'); await addPlayer('g1', 'Chidi', 'away')
    await addEvents('g1', 'Ada', 'fg2_made', 4)
    await addEvents('g1', 'Bola', 'fg2_made', 2); await addEvents('g1', 'Bola', 'fg2_miss', 4)
    await addEvents('g1', 'Chidi', 'fg3_made', 1)

    // Pre-seed a previous rank snapshot where Ada was #3 and Chidi was #1 so rank-delta pills appear
    const snapKey = boardSnapshotKey('players', 'All Courts:all', 'overall')
    localStorage.setItem(snapKey, JSON.stringify({ 'n:chidi': 1, 'n:bola': 2, 'n:ada': 3 }))

    render(<AuthProvider><MemoryRouter><StandingsPage /></MemoryRouter></AuthProvider>)
    await userEvent.click(await screen.findByTestId('standings-min-games-pill-1'))
    await screen.findAllByTestId('standings-row')

    expect(screen.getByTestId('standings-podium')).toBeInTheDocument()
    expect(screen.getByTestId('rank-delta-up')).toHaveTextContent('▲ +2')
    expect(screen.getByTestId('rank-delta-down')).toHaveTextContent('▼ -2')

    // Switch to FG% metric
    await userEvent.click(screen.getByRole('button', { name: 'FG%' }))
    expect(screen.getByRole('columnheader', { name: 'FG%' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'FGM/A' })).toBeInTheDocument()
  })

  it('shows real King of the Court, Active filter, and Court Detail Sheet on Courts tab', async () => {
    await addGame('g1', 'Rowe Park Sports Centre', 1)
    await addPlayer('g1', 'Ada', 'home'); await addPlayer('g1', 'Chidi', 'away')
    await addEvents('g1', 'Ada', 'fg2_made', 6)
    await addEvents('g1', 'Chidi', 'fg2_made', 2)
    // King of the Court is a ranked list, so players need the default 3 completed games.
    for (const id of ['g2', 'g3']) {
      await addGame(id, 'Rowe Park Sports Centre', 1)
      await addPlayer(id, 'Ada', 'home'); await addPlayer(id, 'Chidi', 'away')
      await addEvents(id, 'Ada', 'fg2_made', 3)
      await addEvents(id, 'Chidi', 'fg2_made', 1)
    }

    render(<AuthProvider><MemoryRouter><StandingsPage /></MemoryRouter></AuthProvider>)
    await userEvent.click(await screen.findByTestId('standings-min-games-pill-1'))
    await screen.findAllByTestId('standings-row')
    await userEvent.click(screen.getByRole('tab', { name: 'Courts' }))

    // Filter to Active courts
    await userEvent.click(screen.getByRole('button', { name: /Active/i }))
    const dirRows = screen.getAllByTestId('courts-directory-row')
    expect(dirRows).toHaveLength(1)
    expect(within(dirRows[0]!).getByTestId('court-king-badge')).toHaveTextContent('Ada')
    expect(within(dirRows[0]!).getByTestId('court-log-game-btn')).toHaveTextContent('Log game')

    // Tap court title to open Court Detail Sheet
    await userEvent.click(within(dirRows[0]!).getByText('Rowe Park Sports Centre'))
    const sheet = await screen.findByTestId('court-detail-sheet')
    expect(sheet).toHaveTextContent('Top Performers Here')
    expect(sheet).toHaveTextContent('Ada')
    expect(sheet).toHaveTextContent('Log a game at Rowe Park Sports Centre')
  })

  it('surfaces compact Achievements summary on Overview and full filterable grid on Full Stats', async () => {
    await addGame('g1', 'Rowe Park Sports Centre', 1)
    await addPlayer('g1', 'Ada', 'home'); await addPlayer('g1', 'Chidi', 'away')
    await addEvents('g1', 'Ada', 'fg2_made', 6)
    await addEvents('g1', 'Chidi', 'fg2_made', 2)

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/players/' + encodeURIComponent('n:ada')]}>
          <Routes>
            <Route path="/players/:playerId" element={<PlayerStatsPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    const summary = await screen.findByTestId('profile-achievements-summary')
    expect(summary).toHaveTextContent('Achievements')
    expect(summary).toHaveTextContent('unlocked')

    await userEvent.click(screen.getByTestId('achievements-view-all-btn'))
    const grid = await screen.findByTestId('profile-achievements-grid')
    expect(within(grid).getAllByTestId('achievement-card').length).toBeGreaterThanOrEqual(20)

    // Filter to Unlocked only
    await userEvent.click(within(grid).getByRole('button', { name: 'unlocked' }))
    const unlockedCards = within(grid).getAllByTestId('achievement-card')
    expect(unlockedCards.length).toBeGreaterThan(0)
    for (const c of unlockedCards) {
      expect(c).toHaveAttribute('data-unlocked', 'true')
    }
  })
})
