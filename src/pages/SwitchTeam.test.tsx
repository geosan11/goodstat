import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { GameLogPage } from './GameLogPage'
import {
  addRosterLocal, createGameLocal, db, recordEventAndUpdateScoreLocal,
  switchPlayerSideLocal, updateGameLocal,
} from '../db/dexie'
import type { RosterEntry } from '../lib/roster'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

async function makeGame(roster: RosterEntry[], status: 'scheduled' | 'live' = 'live') {
  const g = await createGameLocal({ created_by: 'u1', title: 'Switch Test', status, home_label: 'White', away_label: 'Black' })
  await addRosterLocal(g.id, roster)
  const ps = await db.game_players.where('game_id').equals(g.id).toArray()
  const byName = (n: string) => ps.find((p) => p.guest_name === n)!
  return { g, byName }
}

function renderGame(id: string) {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/games/' + id]}>
        <Routes><Route path="/games/:gameId" element={<GameLogPage />} /></Routes>
      </MemoryRouter>
    </AuthProvider>,
  )
}

const five = (side: 'home' | 'away', prefix: string): RosterEntry[] =>
  [1, 2, 3, 4, 5].map((i) => ({ guest_name: prefix + i, side, on_court: true }))

describe('Mid-game team switch (data)', () => {
  it('switches a player Home -> Away and back while the game is live, keeping stat events intact', async () => {
    const { g, byName } = await makeGame([
      { guest_name: 'Tunde', side: 'home', on_court: true },
      { guest_name: 'Sade', side: 'home', on_court: true },
      { guest_name: 'Kunle', side: 'away', on_court: true },
    ])
    const tunde = byName('Tunde')
    await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: tunde.id, recorded_by: 'u1', event_type: 'fg2_made' })
    await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: byName('Kunle').id, recorded_by: 'u1', event_type: 'fg3_made' })
    const eventsBefore = await db.game_events.where('game_id').equals(g.id).toArray()
    expect((await db.games.get(g.id))!.home_score).toBe(2)

    const r1 = await switchPlayerSideLocal(g.id, tunde.id)
    expect(r1).toMatchObject({ from: 'home', to: 'away', onCourt: true })
    let row = (await db.game_players.get(tunde.id))!
    expect(row.side).toBe('away')
    expect(row.on_court).toBe(true)
    // Stored score follows the player's current side; events untouched.
    const after = (await db.games.get(g.id))!
    expect(after.home_score).toBe(0)
    expect(after.away_score).toBe(5)
    expect(await db.game_events.where('game_id').equals(g.id).toArray()).toEqual(eventsBefore)
    const queued = await db.sync_queue.where('record_id').equals(tunde.id).toArray()
    expect(queued.at(-1)).toMatchObject({ table: 'game_players', op: 'upsert' })
    expect((queued.at(-1)!.payload as { side: string }).side).toBe('away')

    const r2 = await switchPlayerSideLocal(g.id, tunde.id)
    expect(r2).toMatchObject({ from: 'away', to: 'home' })
    row = (await db.game_players.get(tunde.id))!
    expect(row.side).toBe('home')
    expect((await db.games.get(g.id))!.home_score).toBe(2)
    expect(await db.game_events.where('game_id').equals(g.id).toArray()).toEqual(eventsBefore)
  })

  it('puts the player on court when the opposite side has an open slot, and on its bench when full', async () => {
    const { g, byName } = await makeGame([
      { guest_name: 'Mover', side: 'home', on_court: true },
      { guest_name: 'Bench Buddy', side: 'home', on_court: false },
      ...five('away', 'A'),
      { guest_name: 'A Bench', side: 'away', on_court: false },
    ])
    const r = await switchPlayerSideLocal(g.id, byName('Mover').id)
    expect(r).toMatchObject({ to: 'away', onCourt: false })
    expect((await db.game_players.get(byName('Mover').id))!.on_court).toBe(false)

    // A bench player moved to a side with room goes on court.
    const r2 = await switchPlayerSideLocal(g.id, byName('Bench Buddy').id)
    expect(r2).toMatchObject({ to: 'away', onCourt: false }) // away still full (A1-5 + Mover on bench)
    await switchPlayerSideLocal(g.id, byName('A1').id) // away now has 4 on court
    const r3 = await switchPlayerSideLocal(g.id, byName('Mover').id)
    expect(r3).toMatchObject({ from: 'away', to: 'home', onCourt: true })
  })

  it('works before the start (scheduled) and refuses once the game is Final', async () => {
    const { g, byName } = await makeGame([
      { guest_name: 'Tunde', side: 'home', on_court: true },
      { guest_name: 'Kunle', side: 'away', on_court: true },
    ], 'scheduled')
    expect(await switchPlayerSideLocal(g.id, byName('Tunde').id)).toMatchObject({ to: 'away' })
    expect((await db.games.get(g.id))!.status).toBe('scheduled')
    await updateGameLocal(g.id, { status: 'completed' })
    expect(await switchPlayerSideLocal(g.id, byName('Tunde').id)).toBeNull()
    expect((await db.game_players.get(byName('Tunde').id))!.side).toBe('away')
  })
})

describe('Mid-game team switch (UI)', () => {
  it('shows "Switch to <opposite team>" in the player sheet during a live game and moves the player', async () => {
    const user = userEvent.setup()
    const { g, byName } = await makeGame([
      { guest_name: 'Tunde', side: 'home', on_court: true },
      { guest_name: 'Kunle', side: 'away', on_court: true },
    ], 'scheduled')
    renderGame(g.id)
    await screen.findByTestId('mini-court-lineup')
    await user.click(screen.getByTestId('game-start'))
    await screen.findByTestId('game-pause')

    await user.click(screen.getByRole('button', { name: /^Tunde, / }))
    const sheet = await screen.findByTestId('player-sheet')
    await user.click(within(sheet).getByTestId('sheet-more-toggle'))
    const btn = within(sheet).getByTestId('switch-team')
    expect(btn).toHaveTextContent('Switch to Black')
    await user.click(btn)

    await waitFor(() => expect(screen.queryByTestId('player-sheet')).not.toBeInTheDocument())
    expect((await db.game_players.get(byName('Tunde').id))!.side).toBe('away')
    expect(await screen.findByTestId('sub-confirmation')).toHaveTextContent('Moved Tunde to Black · on court')
    const node = document.querySelector('[data-player-id="' + byName('Tunde').id + '"]')
    expect(node?.getAttribute('data-side')).toBe('away')
  })

  it('hides the switch button once the game is Final', async () => {
    const user = userEvent.setup()
    const { g } = await makeGame([
      { guest_name: 'Tunde', side: 'home', on_court: true },
      { guest_name: 'Kunle', side: 'away', on_court: true },
    ])
    await updateGameLocal(g.id, { status: 'completed' })
    renderGame(g.id)
    await screen.findByTestId('mini-court-lineup')
    await user.click(screen.getByRole('button', { name: /^Tunde, / }))
    await screen.findByTestId('player-sheet')
    expect(screen.queryByTestId('switch-team')).not.toBeInTheDocument()
  })
})
