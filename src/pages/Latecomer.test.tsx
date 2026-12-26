import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { GameLogPage } from './GameLogPage'
import { addRosterLocal, createGameLocal, db } from '../db/dexie'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('Latecomer: + Add player after the game begins', () => {
  it('adds and assigns a latecomer to a side while the game is live without touching the clock', async () => {
    const user = userEvent.setup()
    const prev = await createGameLocal({ created_by: 'u1' })
    await addRosterLocal(prev.id, [{ guest_name: 'Recent Ray', side: 'home', on_court: true }])
    const g = await createGameLocal({
      created_by: 'u1', title: 'Late Night', status: 'scheduled', home_label: 'White', away_label: 'Black',
    })
    await addRosterLocal(g.id, [
      { guest_name: 'Tunde', side: 'home', on_court: true },
      { guest_name: 'Kunle', side: 'away', on_court: true },
    ])
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/games/' + g.id]}>
          <Routes><Route path="/games/:gameId" element={<GameLogPage />} /></Routes>
        </MemoryRouter>
      </AuthProvider>,
    )
    await screen.findByTestId('mini-court-lineup')
    expect(await screen.findByTestId('add-latecomer')).toBeInTheDocument() // ready
    await user.click(screen.getByTestId('game-start'))
    await screen.findByTestId('game-pause')
    const before = (await db.games.get(g.id))!

    await user.click(screen.getByTestId('add-latecomer'))
    const sheet = await screen.findByTestId('latecomer-sheet')
    // recent player chip offered
    await user.click(await within(sheet).findByRole('button', { name: 'Recent Ray' }))
    expect(within(sheet).getByLabelText('Late player name')).toHaveValue('Recent Ray')
    await user.clear(within(sheet).getByLabelText('Late player name'))
    await user.type(within(sheet).getByLabelText('Late player name'), 'Late Larry')
    const sides = within(sheet).getByRole('group', { name: 'Assign late player to side' })
    expect(within(sides).getByRole('button', { name: 'White' })).toBeInTheDocument()
    await user.click(within(sides).getByRole('button', { name: 'Black' }))
    expect(within(sheet).getByTestId('latecomer-placement')).toHaveTextContent('Starts on court')
    await user.click(within(sheet).getByRole('button', { name: 'Add to Black' }))

    await waitFor(async () => {
      const ps = await db.game_players.where('game_id').equals(g.id).toArray()
      expect(ps.find((p) => p.guest_name === 'Late Larry')).toBeTruthy()
    })
    const larry = (await db.game_players.where('game_id').equals(g.id).toArray()).find((p) => p.guest_name === 'Late Larry')!
    expect(larry.side).toBe('away')
    expect(larry.on_court).toBe(true)
    expect(await screen.findByRole('button', { name: /^Late Larry, / })).toBeInTheDocument()
    expect(await db.sync_queue.where('record_id').equals(larry.id).count()).toBeGreaterThan(0)

    const after = (await db.games.get(g.id))!
    expect(after.status).toBe('live')
    expect(after.clock_running).toBe(true)
    expect(after.clock_anchor_at).toBe(before.clock_anchor_at)
    expect(screen.getByTestId('game-pause')).toBeInTheDocument()
  })

  it('puts a latecomer on the bench when their side already has 5 on court, and hides + Add player once Final', async () => {
    const user = userEvent.setup()
    const g = await createGameLocal({ created_by: 'u1', status: 'scheduled' })
    await addRosterLocal(g.id, ['A', 'B', 'C', 'D', 'E'].map((n) => ({ guest_name: n, side: 'home' as const, on_court: true })))
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/games/' + g.id]}>
          <Routes><Route path="/games/:gameId" element={<GameLogPage />} /></Routes>
        </MemoryRouter>
      </AuthProvider>,
    )
    await screen.findByTestId('mini-court-lineup')
    await user.click(screen.getByTestId('game-start'))
    await user.click(await screen.findByTestId('game-pause'))
    await screen.findByTestId('game-resume')
    await user.click(screen.getByTestId('add-latecomer')) // paused: still available
    const sheet = await screen.findByTestId('latecomer-sheet')
    await user.type(within(sheet).getByLabelText('Late player name'), 'Bench Ben')
    expect(within(sheet).getByTestId('latecomer-placement')).toHaveTextContent('Starts on the bench')
    await user.click(within(sheet).getByRole('button', { name: 'Add to Home' }))
    await waitFor(async () => {
      const ben = (await db.game_players.where('game_id').equals(g.id).toArray()).find((p) => p.guest_name === 'Bench Ben')
      expect(ben?.on_court).toBe(false)
    })
    await user.click(screen.getByTestId('game-more-menu-toggle'))
    await user.click(screen.getByTestId('game-end'))
    await screen.findByRole('button', { name: 'Final · Resume' })
    expect(screen.queryByTestId('add-latecomer')).not.toBeInTheDocument()
    expect((await db.games.get(g.id))!.status).toBe('completed')
  })
})
