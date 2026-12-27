import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AuthProvider } from '../auth/AuthProvider'
import App from '../App'
import { db } from '../db/dexie'
import { pickCourt } from '../test/courtPicker'
import { signInForTest } from '../test/signedIn'

beforeEach(async () => {
  await db.delete()
  await db.open()
  window.history.pushState({}, '', '/')
  signInForTest()
})

async function createFromForm(title: string) {
  const user = userEvent.setup()
  render(
    <AuthProvider>
      <App />
    </AuthProvider>,
  )
  await user.click(await screen.findByTestId('start-game-toggle'))
  await user.type(await screen.findByLabelText('Game title'), title)
  await pickCourt(user)
  await user.click(screen.getByRole('button', { name: 'Create game & open Quick-Log' }))
  await user.click(await screen.findByRole('button', { name: 'Next: Assign sides' }))
  await user.click(await screen.findByRole('button', { name: 'Open Quick-Log' }))
  await screen.findByRole('heading', { name: title })
  return user
}

const controls = () => within(screen.getByTestId('game-controls'))

describe('Explicit Start → Pause/Resume + End game controls', () => {
  it('creating a game opens Quick-Log not started: 0m 00s, Start only, no Pause or End', async () => {
    await createFromForm('Ready run')
    const [g] = await db.games.toArray()
    expect(g.status).toBe('scheduled')
    expect(g.clock_running).toBe(false)
    expect(g.clock_anchor_at).toBeNull()
    expect(await screen.findByTestId('game-start')).toHaveTextContent('Start')
    expect(controls().queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument()
    expect(controls().queryByRole('button', { name: 'End' })).not.toBeInTheDocument()
    expect(screen.getByTestId('scheduled-banner')).toHaveTextContent('Not started · tap Start to begin')
    expect(screen.getByTestId('period-elapsed')).toHaveTextContent('0m 00s')
  })

  it('logging a stat before Start keeps the game not started', async () => {
    const user = await createFromForm('Lineup first')
    const { addRosterLocal } = await import('../db/dexie')
    const [created] = await db.games.toArray()
    await addRosterLocal(created.id, [{ guest_name: 'Tunde', side: 'home', on_court: true }])
    await user.click(await screen.findByRole('button', { name: /^Tunde, / }))
    await user.click(await screen.findByRole('button', { name: '+2' }))
    await waitFor(async () => expect((await db.games.toArray())[0].home_score).toBe(2))
    const [g] = await db.games.toArray()
    expect(g.status).toBe('scheduled')
    expect(g.clock_running).toBe(false)
    expect(screen.getByTestId('game-start')).toBeInTheDocument()
  })

  it('Start → Pause → Resume → End drives the clock and finalizes the game', async () => {
    const user = await createFromForm('Control run')

    // Start: clock runs, Start becomes End, Pause appears beside it
    await user.click(screen.getByTestId('game-start'))
    await screen.findByTestId('game-more-menu-toggle')
    // Signed in, Start also writes the competition alert before the UI settles; wait for Start to go.
    await waitFor(() => expect(controls().queryByTestId('game-start')).not.toBeInTheDocument())
    expect(controls().getByRole('button', { name: 'Pause' })).toBeInTheDocument()
    expect(controls().getByTestId('game-more-menu-toggle')).toBeInTheDocument()
    await waitFor(async () => {
      const [g] = await db.games.toArray()
      expect(g.status).toBe('live')
      expect(g.clock_running).toBe(true)
      expect(g.clock_anchor_at).not.toBeNull()
    })

    // Pause: clock stops and keeps elapsed seconds, Pause becomes Resume, End stays
    await new Promise((r) => setTimeout(r, 1100))
    await user.click(screen.getByTestId('game-pause'))
    await screen.findByTestId('game-resume')
    expect(controls().queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument()
    expect(controls().getByTestId('game-more-menu-toggle')).toBeInTheDocument()
    await waitFor(async () => expect((await db.games.toArray())[0].clock_running).toBe(false))
    let [g] = await db.games.toArray()
    expect(g.status).toBe('live')
    expect(g.clock_anchor_at).toBeNull()
    expect(g.period_elapsed_seconds![0]).toBeGreaterThanOrEqual(1)
    const pausedAt = g.period_elapsed_seconds![0]

    // Resume: clock runs again, Resume becomes Pause
    await user.click(screen.getByTestId('game-resume'))
    await screen.findByTestId('game-pause')
    await waitFor(async () => expect((await db.games.toArray())[0].clock_running).toBe(true))
    g = (await db.games.toArray())[0]
    expect(g.period_elapsed_seconds![0]).toBeGreaterThanOrEqual(pausedAt)

    // End while running finalizes
    await user.click(screen.getByTestId('game-more-menu-toggle'))
    await user.click(screen.getByTestId('game-end'))
    expect(await screen.findByRole('button', { name: 'Final · Resume' })).toBeInTheDocument()
    await waitFor(async () => expect((await db.games.toArray())[0].status).toBe('completed'))
    g = (await db.games.toArray())[0]
    expect(g.clock_running).toBe(false)
    expect(controls().queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument()
    expect(controls().queryByRole('button', { name: 'End' })).not.toBeInTheDocument()
  })

  it('End also finalizes the game while the clock is paused', async () => {
    const user = await createFromForm('Paused end')
    await user.click(screen.getByTestId('game-start'))
    await user.click(await screen.findByTestId('game-pause'))
    await screen.findByTestId('game-resume')
    await user.click(screen.getByTestId('game-more-menu-toggle'))
    await user.click(screen.getByTestId('game-end'))
    expect(await screen.findByRole('button', { name: 'Final · Resume' })).toBeInTheDocument()
    await waitFor(async () => expect((await db.games.toArray())[0].status).toBe('completed'))
  })
})
