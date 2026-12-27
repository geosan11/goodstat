import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../App'
import { AuthProvider } from '../auth/AuthProvider'
import { addRosterLocal, createGameLocal, db } from '../db/dexie'
import { GameSetupModal, type GameSetupResult } from '../components/GameSetupModal'
import { pickCourt } from '../test/courtPicker'
import { signInForTest } from '../test/signedIn'

beforeEach(async () => {
  await db.delete()
  await db.open()
  window.history.pushState({}, '', '/')
  signInForTest()
})

function renderApp() {
  return render(<AuthProvider><App /></AuthProvider>)
}

describe('2-step Game Setup modal', () => {
  it('opens from the Start a game card, picks a format, adds guests, assigns sides and creates an unstarted game', async () => {
    const user = userEvent.setup()
    renderApp()
    // Card itself stays clean: no format or roster sections inline
    await user.click(await screen.findByTestId('start-game-toggle'))
    await screen.findByLabelText('Game title')
    expect(screen.queryByTestId('game-format-options')).not.toBeInTheDocument()
    expect(screen.queryByTestId('manual-roster')).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('Game title'), 'Setup run')
    await pickCourt(user)
    await user.click(screen.getByRole('button', { name: 'Create game & open Quick-Log' }))

    const modal = await screen.findByTestId('game-setup-modal')
    expect(modal).toHaveAttribute('data-step', '1')
    expect(await db.games.count()).toBe(0)

    await user.click(within(modal).getByRole('radio', { name: 'Halves' }))
    await user.click(within(modal).getByRole('radio', { name: 'By time' }))
    await user.click(within(modal).getByRole('radio', { name: '12' }))
    await user.click(within(within(modal).getByRole('radiogroup', { name: 'Target score' })).getByRole('radio', { name: 'Custom' }))
    await user.type(within(modal).getByLabelText('Custom target score'), '120')

    for (const n of ['Tunde', 'Chidi', 'Femi']) {
      await user.type(within(modal).getByLabelText('Add player name'), n)
      if (n === 'Chidi') await user.keyboard('{Enter}')
      else await user.click(within(modal).getByRole('button', { name: '+ Add' }))
    }
    await user.type(within(modal).getByLabelText('Add player name'), 'Bola')
    await user.click(within(modal).getByRole('button', { name: 'Next: Assign sides' }))

    expect(modal).toHaveAttribute('data-step', '2')
    await user.click(within(modal).getByRole('button', { name: 'White / Black' }))
    expect(within(modal).getByLabelText('Side 1 name')).toHaveValue('White')
    expect(within(modal).getByLabelText('Side 2 name')).toHaveValue('Black')
    await user.click(within(modal).getByRole('button', { name: 'Team A / Team B' }))
    const rows = within(modal).getAllByTestId('assign-row')
    // Signed in (mandatory auth gate): the account ("tester") is pre-added as "you", so 5 rows.
    expect(rows).toHaveLength(5) // Bola typed but not added: carried over on Next
    expect(rows[0]).toHaveTextContent(/tester \(you\)/)
    expect(within(modal).getByTestId('side-counts')).toHaveTextContent(/Team A \(3\)\s*·\s*Team B \(2\)/)

    // Move Tunde (default Team B) to Team A
    await user.click(within(within(modal).getByRole('group', { name: 'Side for Tunde' })).getByRole('button', { name: 'Team A' }))
    expect(within(modal).getByTestId('side-counts')).toHaveTextContent(/Team A \(4\)\s*·\s*Team B \(1\)/)

    await user.click(within(modal).getByRole('button', { name: 'Open Quick-Log' }))
    expect(await screen.findByRole('heading', { name: 'Setup run' })).toBeInTheDocument()

    const [g] = await db.games.toArray()
    expect(g.status).toBe('scheduled')
    expect(g.clock_running).toBe(false)
    expect(g.clock_anchor_at).toBeNull()
    expect(g.period_format).toBe('halves')
    expect(g.period_mode).toBe('time')
    expect(g.period_duration_seconds).toBe(720)
    expect(g.target_score).toBe(120)
    expect(g.home_label).toBe('Team A')
    expect(g.away_label).toBe('Team B')
    const ps = await db.game_players.where('game_id').equals(g.id).toArray()
    expect(ps.filter((p) => p.side === 'home').map((p) => p.guest_name).sort()).toEqual(['Bola', 'Chidi', 'Tunde', 'tester'])
    expect(ps.filter((p) => p.side === 'away').map((p) => p.guest_name)).toEqual(['Femi'])
    expect(screen.getByTestId('game-start')).toBeInTheDocument()
    expect(screen.getByTestId('period-elapsed')).toHaveTextContent('0m 00s')
  })

  it('allows continuing with 0 players', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(await screen.findByTestId('start-game-toggle'))
    await pickCourt(user)
    await user.click(await screen.findByRole('button', { name: 'Create game & open Quick-Log' }))
    await user.click(await screen.findByRole('button', { name: 'Next: Assign sides' }))
    // Signed in (mandatory auth gate): with no guests added, only the signed-in account ("you") is on the roster.
    expect(screen.queryByText(/No players yet/)).not.toBeInTheDocument()
    const rows = screen.getAllByTestId('assign-row')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveTextContent(/tester \(you\)/)
    await user.click(screen.getByRole('button', { name: 'Open Quick-Log' }))
    await waitFor(async () => expect(await db.games.count()).toBe(1))
    expect((await db.game_players.toArray()).map((p) => p.guest_name)).toEqual(['tester'])
  })

  it('custom side names (e.g. Younger Guys / Veterans) are saved', async () => {
    const user = userEvent.setup()
    renderApp()
    await user.click(await screen.findByTestId('start-game-toggle'))
    await pickCourt(user)
    await user.click(await screen.findByRole('button', { name: 'Create game & open Quick-Log' }))
    await user.click(await screen.findByRole('button', { name: 'Next: Assign sides' }))
    const s1 = screen.getByLabelText('Side 1 name')
    await user.clear(s1)
    await user.type(s1, 'Younger Guys')
    const s2 = screen.getByLabelText('Side 2 name')
    await user.clear(s2)
    await user.type(s2, 'Veterans')
    await user.click(screen.getByRole('button', { name: 'Open Quick-Log' }))
    await waitFor(async () => expect(await db.games.count()).toBe(1))
    const [g] = await db.games.toArray()
    expect([g.home_label, g.away_label]).toEqual(['Younger Guys', 'Veterans'])
  })

  it('signed-in account is auto-included, and recent players are offered as chips', async () => {
    const user = userEvent.setup()
    const prev = await createGameLocal({ created_by: 'u1' })
    await addRosterLocal(prev.id, [{ guest_name: 'Kunle', side: 'away', on_court: true }])
    let result: GameSetupResult | null = null
    render(
      <GameSetupModal open teamId={null} teamName={null} signedInUserId="acct-1" accountName="George"
        onCancel={() => {}} onCreate={async (r) => { result = r }} />,
    )
    expect(screen.getByRole('button', { name: /George \(you\)/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText(/added from your account/)).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: '+ Kunle' }))
    await user.click(screen.getByRole('button', { name: 'Next: Assign sides' }))
    await user.click(screen.getByRole('button', { name: 'White / Black' }))
    await user.click(screen.getByRole('button', { name: 'Open Quick-Log' }))
    await waitFor(() => expect(result).not.toBeNull())
    expect(result!.players).toEqual([
      { name: 'George', user_id: 'acct-1', side: 'home' },
      { name: 'Kunle', user_id: null, side: 'away' },
    ])
    expect(result!.home_label).toBe('White')
    expect(result!.away_label).toBe('Black')
  })
})
