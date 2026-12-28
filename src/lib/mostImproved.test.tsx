import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { StandingsPage } from '../pages/StandingsPage'
import { db } from '../db/dexie'
import { computeMostImproved, formatImprovement, improvementSplit } from './mostImproved'
import type { EventType, Game, GameEvent, GamePlayer, Side } from './types'

let n = 0
const day = (d: number) => '2026-11-' + String(d).padStart(2, '0') + 'T10:00:00.000Z'

function game(id: string, d: number, court = 'Court A', extra: Partial<Game> = {}): Game {
  return {
    id, created_by: 'me', team_id: null, title: null, court_name: court, played_at: day(d), status: 'completed',
    home_score: 0, away_score: 0, created_at: day(d), updated_at: day(d), ...extra,
  }
}
function player(game_id: string, name: string, side: Side = 'home'): GamePlayer {
  return { id: game_id + '-' + name, game_id, user_id: null, guest_name: name, side, jersey_number: null, created_at: day(1), updated_at: day(1) }
}
function baskets(game_id: string, name: string, count: number): GameEvent[] {
  return Array.from({ length: count }, () => {
    n++
    return {
      id: 'e' + n, client_id: 'c' + n, game_id, game_player_id: game_id + '-' + name, recorded_by: 'me',
      event_type: 'fg2_made' as EventType, period: 1, voided: false, occurred_at: day(1), created_at: day(1), updated_at: day(1),
    }
  })
}

/** Each entry: [day, court, players with made 2pt baskets, extra game fields]. */
function build(specs: { d: number; court?: string; extra?: Partial<Game>; rows: [string, number][] }[]) {
  const games: Game[] = []
  const players: GamePlayer[] = []
  const events: GameEvent[] = []
  specs.forEach((s, i) => {
    const id = 'g' + (i + 1)
    games.push(game(id, s.d, s.court ?? 'Court A', s.extra ?? {}))
    for (const [name, b] of s.rows) {
      players.push(player(id, name))
      events.push(...baskets(id, name, b))
    }
  })
  return { games, players, events }
}

describe('most improved calculation', () => {
  it('splits recent vs earlier windows by game count', () => {
    expect(improvementSplit(3)).toEqual({ recent: 2, earlier: 1 })
    expect(improvementSplit(4)).toEqual({ recent: 2, earlier: 2 })
    expect(improvementSplit(5)).toEqual({ recent: 3, earlier: 2 })
    expect(improvementSplit(6)).toEqual({ recent: 5, earlier: 1 })
    expect(improvementSplit(15)).toEqual({ recent: 5, earlier: 10 })
    expect(improvementSplit(16)).toEqual({ recent: 10, earlier: 6 })
  })

  it('uses chronological order and ranks the biggest PPG improver first', () => {
    // Riser: 2,2,2 then 8,8,8 pts. Climber: 4,4,4 then 6,6,6. Inserted out of date order.
    const specs = []
    for (let i = 0; i < 3; i++) specs.push({ d: 10 + i, rows: [['Riser', 4], ['Climber', 3]] as [string, number][] })
    for (let i = 0; i < 3; i++) specs.push({ d: 1 + i, rows: [['Riser', 1], ['Climber', 2]] as [string, number][] })
    const { games, players, events } = build(specs)
    const rows = computeMostImproved(games, players, events)
    expect(rows.map((r) => r.name)).toEqual(['Riser', 'Climber'])
    // 6 games: last 5 recent (2, 2, 8, 8, 8) vs 1 earlier (2).
    expect(rows[0]).toMatchObject({ recentGames: 5, earlierGames: 1, recentPpg: 5.6, earlierPpg: 2, delta: 3.6 })
    expect(rows[1]).toMatchObject({ recentGames: 5, earlierGames: 1, recentPpg: 5.2, earlierPpg: 4, delta: 1.2 })
    expect(formatImprovement(rows[0]!)).toBe('+3.6 PPG · 5.6 vs 2.0 earlier')
  })

  it('uses the last 5 games as recent when a player has 6-15 games', () => {
    const specs = []
    for (let i = 0; i < 3; i++) specs.push({ d: 1 + i, rows: [['P', 1]] as [string, number][] })
    for (let i = 0; i < 5; i++) specs.push({ d: 4 + i, rows: [['P', 3]] as [string, number][] })
    const { games, players, events } = build(specs)
    const [row] = computeMostImproved(games, players, events)
    expect(row).toMatchObject({ games: 8, recentGames: 5, earlierGames: 3, recentPpg: 6, earlierPpg: 2, delta: 4 })
  })

  it('excludes flat or declining players', () => {
    const specs = []
    for (let i = 0; i < 3; i++) specs.push({ d: 1 + i, rows: [['Flat', 2], ['Faller', 4]] as [string, number][] })
    for (let i = 0; i < 3; i++) specs.push({ d: 4 + i, rows: [['Flat', 2], ['Faller', 1]] as [string, number][] })
    const { games, players, events } = build(specs)
    expect(computeMostImproved(games, players, events)).toEqual([])
  })

  it('excludes players below the minimum games threshold and respects overrides', () => {
    const specs = [
      { d: 1, rows: [['Two', 1]] as [string, number][] },
      { d: 2, rows: [['Two', 4]] as [string, number][] },
      { d: 1, rows: [['Three', 1]] as [string, number][] },
      { d: 2, rows: [['Three', 3]] as [string, number][] },
      { d: 3, rows: [['Three', 5]] as [string, number][] },
    ]
    const { games, players, events } = build(specs)
    expect(computeMostImproved(games, players, events).map((r) => r.name)).toEqual(['Three'])
    expect(computeMostImproved(games, players, events, undefined, { minGames: 2 }).map((r) => r.name).sort()).toEqual(['Three', 'Two'])
    expect(computeMostImproved(games, players, events, undefined, { minGames: 5 })).toEqual([])
  })

  it('respects court filters', () => {
    const specs = []
    for (let i = 0; i < 3; i++) specs.push({ d: 1 + i, court: 'Lekki Court', rows: [['Lekki', 1], ['Both', 1]] as [string, number][] })
    for (let i = 0; i < 3; i++) specs.push({ d: 4 + i, court: 'Lekki Court', rows: [['Lekki', 4], ['Both', 1]] as [string, number][] })
    for (let i = 0; i < 3; i++) specs.push({ d: 7 + i, court: 'Rowe Park', rows: [['Both', 6]] as [string, number][] })
    const { games, players, events } = build(specs)
    expect(computeMostImproved(games, players, events, 'Lekki Court').map((r) => r.name)).toEqual(['Lekki'])
  })
})

describe('Most improved on StandingsPage', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()))
    localStorage.clear()
  })

  async function seed() {
    const specs = []
    for (let i = 0; i < 3; i++) specs.push({ d: 1 + i, court: 'Lekki Court', rows: [['Ada', 1], ['Bola', 3]] as [string, number][] })
    for (let i = 0; i < 3; i++) specs.push({ d: 4 + i, court: 'Lekki Court', rows: [['Ada', 4], ['Bola', 3]] as [string, number][] })
    for (let i = 0; i < 3; i++) specs.push({ d: 7 + i, court: 'Package B Court', extra: { state: 'Abuja (FCT)' } as Partial<Game>, rows: [['Amina', 1]] as [string, number][] })
    for (let i = 0; i < 3; i++) specs.push({ d: 10 + i, court: 'Package B Court', extra: { state: 'Abuja (FCT)' } as Partial<Game>, rows: [['Amina', 5]] as [string, number][] })
    const { games, players, events } = build(specs)
    await db.games.bulkAdd(games)
    await db.game_players.bulkAdd(players)
    await db.game_events.bulkAdd(events)
  }

  const renderPage = () => render(<AuthProvider><MemoryRouter><StandingsPage /></MemoryRouter></AuthProvider>)

  it('renders the form label, lists improvers, and respects state and min-games filters', async () => {
    await seed()
    renderPage()
    const card = await screen.findByTestId('most-improved')
    expect(within(card).getByTestId('most-improved-label')).toHaveTextContent('Form indicator · Not an official ranking')
    const names = () => within(screen.getByTestId('most-improved')).getAllByTestId('most-improved-row').map((r) => r.textContent)
    expect(names()).toHaveLength(2)
    expect(names()[0]).toContain('Amina')
    expect(names()[0]).toContain('+4.8 PPG')
    expect(names()[1]).toContain('Ada')
    expect(names().join(' ')).not.toContain('Bola')

    await userEvent.click(screen.getByTestId('standings-filters-toggle'))
    const stateGroup = screen.getByRole('group', { name: 'State' })
    await userEvent.click(within(stateGroup).getByRole('button', { name: 'Lagos' }))
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(names()).toHaveLength(1)
    expect(names()[0]).toContain('Ada')

    await userEvent.click(screen.getByTestId('standings-min-games-pill-10'))
    expect(screen.queryByTestId('most-improved')).not.toBeInTheDocument()
  })
})
