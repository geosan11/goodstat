import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { GameLogPage } from './GameLogPage'
import { createGameLocal, db } from '../db/dexie'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('Quick-Log Court Interface & Live Box Score', () => {
  it('logs +1/+2/+3 makes & misses, split OR/DF rebounds, AST, STL, BLK, FOUL, TOV to Dexie and supports instant Undo', async () => {
    const game = await createGameLocal({ created_by: 'u1', title: 'Court 1 Run', court_name: 'Lekki' })

    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/games/' + game.id]}>
          <Routes>
            <Route path="/games/:gameId" element={<GameLogPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )

    expect(await screen.findByText('Court 1 Run')).toBeInTheDocument()

    // Quick-add a local pickup player via the single + Add player entry point
    expect(screen.queryByLabelText('Quick-add player name')).not.toBeInTheDocument()
    await userEvent.click(await screen.findByTestId('add-latecomer'))
    const addSheet = await screen.findByTestId('latecomer-sheet')
    await userEvent.type(within(addSheet).getByLabelText('Late player name'), 'George')
    await userEvent.click(within(addSheet).getByRole('button', { name: /^Add to / }))
    expect(await screen.findByRole('button', { name: /^George/ })).toBeInTheDocument()

    // Stat buttons live in the slide-up player sheet: tap the player on the court first
    expect(screen.queryByRole('button', { name: '+2' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /^George/ }))
    expect(await screen.findByTestId('player-sheet')).toBeInTheDocument()

    // Tap every Quick-Log court action including Make/Miss splits and OR/DF rebound splits
    for (const label of [
      '+1 FT', 'Free throw miss',
      '+2', '2-point miss',
      '+3', '3-point miss',
      'Offensive rebound', 'Defensive rebound',
      'AST', 'STL', 'BLK', 'FOUL', 'TOV',
    ]) {
      await userEvent.click(screen.getByRole('button', { name: label }))
    }

    // Verify Dexie events have client UUIDs and scoreboard shows 6 points (1+2+3; misses add 0)
    await waitFor(async () => {
      const events = await db.game_events.where('game_id').equals(game.id).toArray()
      expect(events).toHaveLength(13)
    })
    const events = await db.game_events.where('game_id').equals(game.id).toArray()
    for (const e of events) {
      expect(e.client_id).toMatch(/^[0-9a-f-]{36}$/i)
      expect(e.voided).toBe(false)
    }
    await waitFor(() => expect(screen.getByTestId('home-score')).toHaveTextContent('6'))

    // Verify Live Box Score displays OR, DF, total REB (1+1=2), and real FG%/3P%/FT% splits (50% each)
    await userEvent.click(screen.getByTestId('team-stats-toggle'))
    const box = screen.getByTestId('live-box-score')
    const totalRow = within(box).getByText('TOTAL').closest('tr')!
    const cells = within(totalRow).getAllByRole('cell').map((c) => c.textContent)
    // Columns: Player, PTS, FG, FG%, 3PT, 3P%, FT, FT%, OR, DF, REB, AST, STL, BLK, PF, TOV
    expect(cells.slice(0, 16)).toEqual([
      'TOTAL', '6', '2/4', '50.0%', '1/2', '50.0%', '1/2', '50.0%', '1', '1', '2', '1', '1', '1', '1', '1',
    ])

    // Tap Undo (reverts TOV), then tap 2-point miss and Undo (2PT Miss), then tap +3 and Undo (+3)
    await userEvent.click(await screen.findByRole('button', { name: /^Undo \(TOV/ }))
    await userEvent.click(screen.getByRole('button', { name: '2-point miss' }))
    await waitFor(() => expect(screen.getByTestId('last-tap')).toHaveTextContent('✓ Logged 2PT Miss · George'))
    expect(screen.getByTestId('home-score')).toHaveTextContent('6')
    await userEvent.click(await screen.findByRole('button', { name: /^Undo \(2PT Miss/ }))

    await userEvent.click(screen.getByRole('button', { name: '+3' }))
    await waitFor(() => expect(screen.getByTestId('home-score')).toHaveTextContent('9'))

    await userEvent.click(await screen.findByRole('button', { name: /^Undo \(\+3/ }))
    await waitFor(() => expect(screen.getByTestId('home-score')).toHaveTextContent('6'))

    const voided = (await db.game_events.where('game_id').equals(game.id).toArray()).filter((e) => e.voided)
    expect(voided).toHaveLength(3)
  })
})
