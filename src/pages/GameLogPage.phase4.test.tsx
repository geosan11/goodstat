import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { GameLogPage } from './GameLogPage'
import { addGamePlayerLocal, createGameLocal, db } from '../db/dexie'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('Quick-Log court-side feedback', () => {
  it('confirms the last tap and names what Undo will revert', async () => {
    const game = await createGameLocal({ created_by: 'u1', title: 'Feedback Run' })
    await addGamePlayerLocal({ game_id: game.id, guest_name: 'Tunde', side: 'home' })
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/games/' + game.id]}>
          <Routes><Route path="/games/:gameId" element={<GameLogPage />} /></Routes>
        </MemoryRouter>
      </AuthProvider>,
    )
    expect(await screen.findByTestId('last-tap')).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: /^Tunde, / }))
    await userEvent.click(await screen.findByRole('button', { name: '+2' }))
    await waitFor(() => expect(screen.getByTestId('last-tap')).toHaveTextContent('✓ Logged +2 · Tunde'))
    expect(screen.getByRole('button', { name: 'Undo (+2 · Tunde)' })).toBeEnabled()
    // The mini court lineup sits inside the Quick-Log card
    const keypad = screen.getByLabelText('Quick-Log controls')
    expect(keypad.querySelector('[data-testid="mini-court-lineup"]')).not.toBeNull()
  })
})
