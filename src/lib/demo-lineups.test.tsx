import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { GameLogPage } from '../pages/GameLogPage'
import {
  addRosterLocal, createGameLocal, db, recordEventAndUpdateScoreLocal, substitutePlayerLocal,
} from '../db/dexie'
import { buildRoster, initials, isOnCourt, parsePlayerNames } from './roster'
import { boxScores } from './stats'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('manual no-signup rosters', () => {
  it('parses comma, newline and semicolon separated names and de-duplicates', () => {
    expect(parsePlayerNames('Tunde, Chidi\nFemi; Bola,,  ')).toEqual(['Tunde', 'Chidi', 'Femi', 'Bola'])
    expect(parsePlayerNames('tunde, TUNDE, Tunde ')).toEqual(['tunde'])
  })

  it('marks the first 5 per side as starters and the rest as bench', () => {
    const r = buildRoster('Tunde, Chidi, Femi, Bola, Seyi, Dapo', 'Kunle\nEmeka')
    const home = r.filter((x) => x.side === 'home')
    expect(home.map((x) => x.on_court)).toEqual([true, true, true, true, true, false])
    expect(home[5].guest_name).toBe('Dapo')
    expect(r.filter((x) => x.side === 'away').every((x) => x.on_court)).toBe(true)
  })

  it('saves the roster to Dexie with client UUIDs and queues each player for sync', async () => {
    const g = await createGameLocal({ created_by: 'u1', home_label: 'Younger Guys', away_label: 'Veterans' })
    expect(g.home_label).toBe('Younger Guys')
    const saved = await addRosterLocal(g.id, buildRoster('A1, A2, A3, A4, A5, A6', 'B1'))
    expect(saved).toHaveLength(7)
    expect(saved.every((p) => /^[0-9a-f-]{36}$/.test(p.id))).toBe(true)
    expect(saved.filter((p) => p.side === 'home' && !isOnCourt(p)).map((p) => p.guest_name)).toEqual(['A6'])
    expect(await db.sync_queue.where('table').equals('game_players').count()).toBe(7)
  })
})

describe('atomic substitution', () => {
  it('swaps on_court flags, queues sync, and keeps both players stats in the box score', async () => {
    const g = await createGameLocal({ created_by: 'u1' })
    const roster = await addRosterLocal(g.id, buildRoster('Tunde, Chidi, Femi, Bola, Seyi, Dapo', ''))
    const tunde = roster[0]
    const dapo = roster[5]
    await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: tunde.id, recorded_by: 'u1', event_type: 'fg2_made' })
    const before = await db.sync_queue.where('table').equals('game_players').count()

    expect(await substitutePlayerLocal(g.id, tunde.id, dapo.id)).toBe(true)
    expect(isOnCourt((await db.game_players.get(tunde.id))!)).toBe(false)
    expect(isOnCourt((await db.game_players.get(dapo.id))!)).toBe(true)
    expect(await db.sync_queue.where('table').equals('game_players').count()).toBe(before + 2)

    await recordEventAndUpdateScoreLocal({ game_id: g.id, game_player_id: dapo.id, recorded_by: 'u1', event_type: 'fg3_made' })
    const events = await db.game_events.where('game_id').equals(g.id).toArray()
    const boxes = boxScores(events, roster.map((p) => p.id))
    expect(boxes.get(tunde.id)!.pts).toBe(2)
    expect(boxes.get(dapo.id)!.pts).toBe(3)
    expect((await db.games.get(g.id))!.home_score).toBe(5)
  })

  it('rejects substitutions across games or with the same player', async () => {
    const g1 = await createGameLocal({ created_by: 'u1' })
    const g2 = await createGameLocal({ created_by: 'u1' })
    const [a] = await addRosterLocal(g1.id, buildRoster('A', ''))
    const [b] = await addRosterLocal(g2.id, buildRoster('B', ''))
    expect(await substitutePlayerLocal(g1.id, a.id, b.id)).toBe(false)
    expect(await substitutePlayerLocal(g1.id, a.id, a.id)).toBe(false)
  })

  it('builds initials placeholders', () => {
    expect(initials('Dapo')).toBe('DA')
    expect(initials('Tunde Bakare')).toBe('TB')
    expect(initials(null)).toBe('?')
  })
})

describe('progressive disclosure substitution UI', () => {
  it('hides the bench until a starter avatar is tapped, then swaps and closes', async () => {
    const user = userEvent.setup()
    const g = await createGameLocal({ created_by: 'u1', home_label: 'Younger Guys' })
    await addRosterLocal(g.id, buildRoster('Tunde, Chidi, Femi, Bola, Seyi, Dapo', 'Kunle'))
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/games/' + g.id]}>
          <Routes>
            <Route path="/games/:gameId" element={<GameLogPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )
    expect(await screen.findByRole('button', { name: /^Tunde/ })).toBeInTheDocument()
    expect(screen.queryByTestId('sub-dropdown')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Dapo/ })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /^Tunde, / }))
    await user.click(await screen.findByTestId('sheet-more-toggle'))
    await user.click(await screen.findByRole('button', { name: 'Substitute Tunde' }))
    const dropdown = await screen.findByTestId('sub-dropdown')
    expect(within(dropdown).getByText('Sub out Tunde')).toBeInTheDocument()
    const dapoRow = within(dropdown).getByRole('button', { name: /Dapo/ })
    expect(within(dropdown).queryByRole('button', { name: /Kunle/ })).not.toBeInTheDocument()

    await user.click(dapoRow)
    await waitFor(() => expect(screen.queryByTestId('sub-dropdown')).not.toBeInTheDocument())
    expect(await screen.findByTestId('sub-confirmation')).toHaveTextContent('⇄ Subbed in Dapo for Tunde')
    expect(screen.getByRole('button', { name: /^Dapo/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: /^Tunde/ })).not.toBeInTheDocument()
  })

  it('closes the dropdown on Escape', async () => {
    const user = userEvent.setup()
    const g = await createGameLocal({ created_by: 'u1' })
    await addRosterLocal(g.id, buildRoster('Tunde, Dapo', ''))
    // make Dapo bench explicitly
    const players = await db.game_players.where('game_id').equals(g.id).toArray()
    await db.game_players.update(players.find((p) => p.guest_name === 'Dapo')!.id, { on_court: false })
    render(
      <AuthProvider>
        <MemoryRouter initialEntries={['/games/' + g.id]}>
          <Routes>
            <Route path="/games/:gameId" element={<GameLogPage />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>,
    )
    await user.click(await screen.findByRole('button', { name: /^Tunde, / }))
    await user.click(await screen.findByTestId('sheet-more-toggle'))
    await user.click(await screen.findByRole('button', { name: 'Substitute Tunde' }))
    expect(await screen.findByTestId('sub-dropdown')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByTestId('sub-dropdown')).not.toBeInTheDocument())
  })
})
