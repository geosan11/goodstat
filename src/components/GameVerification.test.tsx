import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { GameLogPage } from '../pages/GameLogPage'
import { createGameLocal, db } from '../db/dexie'
import {
  GameVerificationById,
  GameVerificationLabel,
  GameVerificationPanel,
  VerificationSummary,
} from './GameVerification'
import { PlayerMatchLogRow } from './PlayerMatchLogRow'
import type { PlayerMatchLogEntry } from '../lib/playerProfileStats'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('verification label rendering', () => {
  it('renders each status and falls back to Self-logged for legacy games', () => {
    const { rerender } = render(<GameVerificationLabel game={{}} />)
    expect(screen.getByTestId('game-verification-label')).toHaveTextContent('Self-logged')
    rerender(<GameVerificationLabel game={{ verification_status: 'coach_confirmed' }} />)
    expect(screen.getByTestId('game-verification-label')).toHaveTextContent('Coach confirmed')
    expect(screen.getByTestId('game-verification-label')).toHaveAttribute('data-verification', 'coach_confirmed')
    rerender(<GameVerificationLabel game={{ verification_status: 'official' }} />)
    expect(screen.getByTestId('game-verification-label')).toHaveTextContent('Official')
  })

  it('renders the live label for a game referenced by id', async () => {
    const game = await createGameLocal({ created_by: 'creator' })
    await db.games.update(game.id, { verification_status: 'official' })
    render(<GameVerificationById gameId={game.id} />)
    await waitFor(() => expect(screen.getByTestId('game-verification-label')).toHaveTextContent('Official'))
  })

  it('shows the verification mix on rolled-up stat lines', () => {
    render(<VerificationSummary games={[{ verification_status: 'coach_confirmed' }, {}]} />)
    expect(screen.getByTestId('game-verification-summary')).toHaveTextContent('Game verification: 1 Coach confirmed · 1 Self-logged')
  })

  it('shows the label on a player match log row', () => {
    const match = {
      gameId: 'g1', verification_status: 'coach_confirmed', playedAt: '2026-12-01T10:00:00.000Z', dateLabel: '01.12.',
      courtName: 'Yaba', playerSideLabel: 'Home', opponentSideLabel: 'Lions', playerSideScore: 21, opponentSideScore: 18, result: 'W',
      elapsedLabel: null, stats: { pts: 8, reb: 2, ast: 1, stl: 0, blk: 0 }, rating: null,
    } as unknown as PlayerMatchLogEntry
    render(<MemoryRouter><PlayerMatchLogRow match={match} /></MemoryRouter>)
    expect(screen.getByTestId('game-verification-label')).toHaveTextContent('Coach confirmed')
  })

  it('shows the label on the game detail page and the verification panel', async () => {
    const game = await createGameLocal({ created_by: 'creator', title: 'Verified Run' })
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/games/' + game.id]}>
          <Routes>
            <Route path="/games/:gameId" element={<GameLogPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )
    expect(await screen.findByText('Verified Run')).toBeInTheDocument()
    const panel = await screen.findByTestId('game-verification-panel')
    expect(within(panel).getByTestId('game-verification-label')).toHaveTextContent('Self-logged')
    expect(screen.getAllByTestId('game-verification-label').length).toBeGreaterThanOrEqual(2)
  })
})

describe('verification panel changes', () => {
  it('requires confirmation and then shows who set the status', async () => {
    const game = await createGameLocal({ created_by: 'creator' })
    await db.profiles.put({ id: 'creator', display_name: 'Coach Ada', handle: null } as never)
    const { rerender } = render(<GameVerificationPanel game={game} userId="creator" />)

    const mark = await screen.findByRole('button', { name: 'Mark coach confirmed' })
    await userEvent.click(mark)
    // Nothing changes until the explicit confirmation.
    expect((await db.games.get(game.id))?.verification_status).toBe('self_logged')
    const confirm = screen.getByTestId('game-verification-confirm')
    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByTestId('game-verification-confirm')).not.toBeInTheDocument()
    expect((await db.games.get(game.id))?.verification_status).toBe('self_logged')

    await userEvent.click(screen.getByRole('button', { name: 'Mark coach confirmed' }))
    await userEvent.click(screen.getByRole('button', { name: 'Confirm Coach confirmed' }))
    await waitFor(async () => expect((await db.games.get(game.id))?.verification_status).toBe('coach_confirmed'))

    const saved = (await db.games.get(game.id))!
    rerender(<GameVerificationPanel game={saved} userId="creator" />)
    expect(await screen.findByTestId('game-verification-audit')).toHaveTextContent('Set by Coach Ada')
    expect(screen.queryByRole('button', { name: 'Mark coach confirmed' })).not.toBeInTheDocument()
  })

  it('hides upgrade controls from outsiders', async () => {
    const game = await createGameLocal({ created_by: 'creator' })
    render(<GameVerificationPanel game={game} userId="outsider" />)
    await screen.findByText(/Official is available only/)
    expect(screen.queryByRole('button', { name: /Mark/ })).not.toBeInTheDocument()
  })

  it('shows who marked a game official', async () => {
    const game = await createGameLocal({ created_by: 'creator' })
    await db.games.update(game.id, {
      verification_status: 'official', verification_set_by: 'host', verification_set_by_name: 'Host Tunde',
      verification_set_at: '2026-12-01T10:00:00.000Z',
    })
    const stored = (await db.games.get(game.id))!
    render(<GameVerificationPanel game={stored} userId="outsider" />)
    expect(await screen.findByTestId('game-verification-audit')).toHaveTextContent('Set by Host Tunde')
    expect(screen.getByTestId('game-verification-label')).toHaveTextContent('Official')
  })
})
