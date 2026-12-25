import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { GameLogPage } from './GameLogPage'
import { addGamePlayerLocal, createGameLocal, db, recordEventAndUpdateScoreLocal } from '../db/dexie'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

function renderGame(id: string) {
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/games/' + id]}>
        <Routes><Route path="/games/:gameId" element={<GameLogPage />} /></Routes>
      </MemoryRouter>
    </AuthProvider>,
  )
}

async function competition(status: 'scheduled' | 'live' | 'completed') {
  const g = await createGameLocal({
    created_by: 'u1', title: 'Organizer Cup', court_name: 'Rowe Park', status,
    is_competition: true, venue_name: 'Rowe Park Courts', venue_lat: 6.45, venue_lng: 3.39,
    scheduled_start_at: new Date(Date.now() + 3600_000).toISOString(),
  })
  await addGamePlayerLocal({ game_id: g.id, guest_name: 'Tunde', side: 'home' })
  return g
}

describe('Organizer live screen: progressive disclosure', () => {
  it('keeps Court Map & ETA collapsed by default while scheduled so scoreboard & court stay above the fold, expandable in 1 tap', async () => {
    const g = await competition('scheduled')
    renderGame(g.id)
    const user = userEvent.setup()
    const panel = await screen.findByTestId('competition-map-panel')
    expect(panel).toHaveAttribute('data-collapsed', 'true')
    const bar = screen.getByTestId('map-summary-bar')
    expect(screen.queryByTestId('privacy-scope-badge')).not.toBeInTheDocument()
    await user.click(bar)
    await waitFor(() => expect(panel).toHaveAttribute('data-collapsed', 'false'))
    expect(screen.getByTestId('privacy-scope-badge')).toBeInTheDocument()
  })

  it.each(['live', 'completed'] as const)('collapses Court Map & ETA to a 1-row summary when %s, expandable with one tap', async (status) => {
    const g = await competition(status)
    renderGame(g.id)
    const user = userEvent.setup()
    const panel = await screen.findByTestId('competition-map-panel')
    await waitFor(() => expect(panel).toHaveAttribute('data-collapsed', 'true'))
    const bar = screen.getByTestId('map-summary-bar')
    expect(bar).toHaveTextContent('Rowe Park Courts')
    expect(bar).toHaveTextContent('0 arrived · 0 en route')
    expect(screen.queryByTestId('privacy-scope-badge')).not.toBeInTheDocument()
    // Summary sits above the scoreboard
    const score = screen.getByTestId('home-score')
    expect(bar.compareDocumentPosition(score) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    await user.click(bar)
    await waitFor(() => expect(panel).toHaveAttribute('data-collapsed', 'false'))
    expect(screen.getByTestId('privacy-scope-badge')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Hide Court Map & ETA' }))
    await waitFor(() => expect(panel).toHaveAttribute('data-collapsed', 'true'))
  })

  it('collapses an expanded map when the organizer taps Start', async () => {
    const g = await competition('scheduled')
    renderGame(g.id)
    const user = userEvent.setup()
    const panel = await screen.findByTestId('competition-map-panel')
    await user.click(screen.getByTestId('map-summary-bar'))
    await waitFor(() => expect(panel).toHaveAttribute('data-collapsed', 'false'))
    await user.click(screen.getByTestId('game-start'))
    await screen.findByTestId('game-pause')
    await waitFor(() => expect(panel).toHaveAttribute('data-collapsed', 'true'))
  })

  it('hides the inline quick-add card during live stat-keeping; + Add player is the single entry point', async () => {
    const g = await competition('live')
    renderGame(g.id)
    const user = userEvent.setup()
    await screen.findByTestId('mini-court-lineup')
    expect(screen.queryByTestId('quick-add-card')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Quick-add player name')).not.toBeInTheDocument()
    await user.click(await screen.findByTestId('add-latecomer'))
    expect(await screen.findByTestId('latecomer-sheet')).toBeInTheDocument()
    expect(screen.queryByTestId('quick-add-card')).not.toBeInTheDocument()
  })

  it('groups Time per period, corrections audit trail and Recent taps under a collapsed More game details toggle', async () => {
    const g = await competition('live')
    const tunde = (await db.game_players.where('game_id').equals(g.id).first())!
    await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: tunde.id, recorded_by: 'u1', event_type: 'fg2_made' })
    renderGame(g.id)
    const user = userEvent.setup()
    const toggle = await screen.findByTestId('more-game-details-toggle')
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveTextContent('More game details')
    expect(screen.queryByTestId('period-durations')).not.toBeInTheDocument()
    expect(screen.queryByText('Recent taps')).not.toBeInTheDocument()

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(await screen.findByTestId('period-durations')).toHaveTextContent('Time per period')
    expect(screen.getByText('Recent taps')).toBeInTheDocument()

    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('period-durations')).not.toBeInTheDocument()
  })
})
