import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { GameLogPage } from './GameLogPage'
import { addRosterLocal, createGameLocal, db } from '../db/dexie'
import { buildRoster } from '../lib/roster'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

async function setup(home = 'Tunde, Chidi, Femi, Bola, Seyi, Dapo', away = 'Kunle, Emeka, Yusuf, Ade, Uche') {
  const g = await createGameLocal({ created_by: 'u1', title: 'Court Night', home_label: 'Younger Guys', away_label: 'Veterans' })
  await addRosterLocal(g.id, buildRoster(home, away))
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/games/' + g.id]}>
        <Routes><Route path="/games/:gameId" element={<GameLogPage />} /></Routes>
      </MemoryRouter>
    </AuthProvider>,
  )
  await screen.findByTestId('mini-court-lineup')
  return g
}

describe('Quick-Log mini court + slide-up player sheet', () => {
  it('shows 5v5 on the court and no stat buttons until a player is tapped', async () => {
    await setup()
    expect(screen.getAllByTestId('court-player')).toHaveLength(10)
    expect(screen.queryByRole('button', { name: '+2' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('player-sheet')).not.toBeInTheDocument()
  })

  it('tapping a court player opens their sheet; stats log to that player and the points badge updates', async () => {
    const g = await setup()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^Kunle, / }))
    const sheet = await screen.findByTestId('player-sheet')
    expect(within(sheet).getByTestId('sheet-player-name')).toHaveTextContent('Kunle')
    expect(within(sheet).getByText('Veterans')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Kunle, / })).toHaveAttribute('aria-pressed', 'true')

    await user.click(within(sheet).getByRole('button', { name: '+3' }))
    await user.click(within(sheet).getByRole('button', { name: '+2' }))
    await user.click(within(sheet).getByRole('button', { name: 'Offensive rebound' }))
    await user.click(within(sheet).getByRole('button', { name: 'Defensive rebound' }))
    await waitFor(() => expect(within(sheet).getByTestId('sheet-pts')).toHaveTextContent('5'))
    await waitFor(() => expect(within(sheet).getByTestId('sheet-reb')).toHaveTextContent('2'))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Kunle, 5 pts' })).toBeInTheDocument())
    await waitFor(() => expect(screen.getByTestId('away-score')).toHaveTextContent('5'))

    const kunle = (await db.game_players.where('game_id').equals(g.id).toArray()).find((p) => p.guest_name === 'Kunle')!
    const evs = (await db.game_events.where('game_id').equals(g.id).toArray()).filter((e) => !e.voided)
    expect(evs).toHaveLength(4)
    expect(evs.every((e) => e.game_player_id === kunle.id)).toBe(true)
  })

  it('closes on Done, backdrop tap and Escape', async () => {
    await setup()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^Tunde, / }))
    await user.click(within(await screen.findByTestId('player-sheet')).getByRole('button', { name: 'Close player sheet' }))
    await waitFor(() => expect(screen.queryByTestId('player-sheet')).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: /^Tunde, / }))
    await user.click(await screen.findByTestId('player-sheet-backdrop'))
    await waitFor(() => expect(screen.queryByTestId('player-sheet')).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: /^Tunde, / }))
    await screen.findByTestId('player-sheet')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByTestId('player-sheet')).not.toBeInTheDocument())
  })

  it('Undo from the sheet reverts the last stat', async () => {
    await setup()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^Femi, / }))
    const sheet = await screen.findByTestId('player-sheet')
    await user.click(within(sheet).getByRole('button', { name: '+2' }))
    await waitFor(() => expect(within(sheet).getByTestId('sheet-pts')).toHaveTextContent('2'))
    await user.click(within(sheet).getByRole('button', { name: /^Undo/ }))
    await waitFor(() => expect(within(sheet).getByTestId('sheet-pts')).toHaveTextContent('0'))
  })

  it('Minus correction from the sheet removes a stat and writes the audit trail', async () => {
    await setup()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^Bola, / }))
    const sheet = await screen.findByTestId('player-sheet')
    await user.click(within(sheet).getByRole('button', { name: '+2' }))
    await user.click(within(sheet).getByRole('button', { name: 'AST' }))
    await waitFor(() => expect(within(sheet).getByTestId('sheet-pts')).toHaveTextContent('2'))
    await user.click(within(sheet).getByTestId('correct-toggle'))
    await user.click(within(sheet).getByRole('button', { name: 'Remove one 2PT from Bola' }))
    await waitFor(() => expect(within(sheet).getByTestId('sheet-pts')).toHaveTextContent('0'))
    expect(within(sheet).getByTestId('sheet-ast')).toHaveTextContent('1')
    // Corrections audit trail lives under the collapsed "More game details" section
    expect(screen.queryByTestId('audit-trail')).not.toBeInTheDocument()
    await user.click(screen.getByTestId('more-game-details-toggle'))
    expect(await screen.findByTestId('audit-trail')).toHaveTextContent('−2PT · Bola')
  })

  it('Sub out from the sheet swaps in a bench player and keeps the sheet on the new player', async () => {
    await setup()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /^Seyi, / }))
    const sheet = await screen.findByTestId('player-sheet')
    expect(screen.queryByTestId('sub-dropdown')).not.toBeInTheDocument()
    await user.click(within(sheet).getByTestId('sheet-more-toggle'))
    await user.click(within(sheet).getByRole('button', { name: 'Substitute Seyi' }))
    const dropdown = await screen.findByTestId('sub-dropdown')
    await user.click(within(dropdown).getByRole('button', { name: /Dapo/ }))
    await waitFor(() => expect(screen.getByTestId('sheet-player-name')).toHaveTextContent('Dapo'))
    expect(screen.getByRole('button', { name: /^Dapo, / })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: /^Seyi, / })).not.toBeInTheDocument()
    await user.click(within(screen.getByTestId('player-sheet')).getByRole('button', { name: '+1 FT' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Dapo, 1 pts' })).toBeInTheDocument())
  })
})
