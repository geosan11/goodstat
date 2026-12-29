import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { StandingsPage } from './StandingsPage'
import { db } from '../db/dexie'
import { LAGOS_COURTS } from '../data/lagosCourts'

const observers: FakeIO[] = []
class FakeIO {
  cb: (entries: { isIntersecting: boolean }[]) => void
  nodes: Element[] = []
  constructor(cb: FakeIO['cb']) { this.cb = cb; observers.push(this) }
  observe(n: Element) { this.nodes.push(n) }
  disconnect() { this.nodes = [] }
  unobserve() {}
  takeRecords() { return [] }
}

async function intersect(testId: string, times = 1) {
  const target = await screen.findByTestId(testId)
  await act(async () => {
    for (const o of observers) {
      if (o.nodes.includes(target)) for (let i = 0; i < times; i++) o.cb([{ isIntersecting: true }])
    }
  })
}

const ts = new Date().toISOString()
const pad = (i: number) => String(i).padStart(2, '0')

async function seed(count = 25) {
  await db.games.add({
    id: 'g0', created_by: 'me', team_id: null, title: null, court_name: 'Custom Court 00', played_at: ts, status: 'completed',
    home_score: 10, away_score: 8, home_label: 'Team 00', away_label: 'Team 01',
    created_at: ts, updated_at: ts,
  })
  for (let i = 0; i < count; i++) {
    await db.game_players.add({
      id: 'p' + i, game_id: 'g0', user_id: null, guest_name: (i < 12 ? 'Alpha ' : 'Beta ') + pad(i),
      side: i % 2 ? 'away' : 'home', jersey_number: null, created_at: ts, updated_at: ts,
    })
  }
  for (let i = 1; i < count; i++) {
    await db.games.add({
      id: 'g' + i, created_by: 'me', team_id: null, title: null, court_name: 'Custom Court ' + pad(i), played_at: ts, status: 'completed',
      home_score: 10, away_score: 8, home_label: 'Team ' + pad(i * 2), away_label: 'Team ' + pad(i * 2 + 1),
      created_at: ts, updated_at: ts,
    })
  }
}

const rows = () => screen.queryAllByTestId('standings-row')
const ranks = () => rows().map((r) => Number(r.getAttribute('data-rank')))

async function openPlayers(count = 25) {
  await seed(count)
  render(<AuthProvider><MemoryRouter><StandingsPage /></MemoryRouter></AuthProvider>)
  await userEvent.click(await screen.findByTestId('standings-min-games-pill-1'))
  await waitFor(() => expect(rows()).toHaveLength(Math.min(10, count)))
}

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()))
  localStorage.clear()
  observers.length = 0
  vi.stubGlobal('IntersectionObserver', FakeIO)
})
afterEach(() => vi.unstubAllGlobals())

describe('Standings batch rendering', () => {
  it('renders 10 rows at a time, keeps full ranks, and stops at the end', async () => {
    await openPlayers()
    expect(ranks()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
    expect(screen.getByTestId('standings-table')).toHaveTextContent('25 entries')

    await intersect('standings-players-load-more')
    expect(rows()).toHaveLength(20)
    expect(rows()[10]).toHaveAttribute('data-rank', '11')
    expect(within(rows()[10]!).getAllByRole('cell')[0]).toHaveTextContent('11')

    await intersect('standings-players-load-more')
    expect(rows()).toHaveLength(25)
    expect(ranks()).toEqual(Array.from({ length: 25 }, (_, i) => i + 1))
    expect(screen.queryByTestId('standings-players-load-more')).not.toBeInTheDocument()
  })

  it('loads only one batch when the sentinel fires repeatedly before rerendering', async () => {
    await openPlayers()
    await intersect('standings-players-load-more', 3)
    expect(rows()).toHaveLength(20)
  })

  it('stops after an exact multiple of 10', async () => {
    await openPlayers(20)
    await intersect('standings-players-load-more')
    expect(rows()).toHaveLength(20)
    expect(screen.queryByTestId('standings-players-load-more')).not.toBeInTheDocument()
  })

  it('resets to the first 10 when a filter changes', async () => {
    await openPlayers()
    await intersect('standings-players-load-more')
    expect(rows()).toHaveLength(20)

    await userEvent.click(screen.getByRole('button', { name: /^ast$/i }))
    expect(rows()).toHaveLength(10)

    await intersect('standings-players-load-more')
    expect(rows()).toHaveLength(20)
    await userEvent.click(screen.getByTestId('standings-filters-toggle'))
    const search = screen.getAllByRole('searchbox')[0]!
    await userEvent.type(search, 'Alpha')
    await userEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(rows()).toHaveLength(10)
    for (const r of rows()) expect(r).toHaveTextContent('Alpha')
    expect(screen.getByTestId('standings-table')).toHaveTextContent('12 entries')

    await intersect('standings-players-load-more')
    expect(rows()).toHaveLength(12)
    expect(screen.queryByTestId('standings-players-load-more')).not.toBeInTheDocument()
  })

  it('batches courts, teams, follow lists and the courts directory', async () => {
    await openPlayers()
    await userEvent.click(screen.getByRole('tab', { name: 'Courts' }))
    expect(rows()).toHaveLength(10)
    const directory = () => screen.queryAllByTestId('courts-directory-row')
    expect(directory()).toHaveLength(10)
    await intersect('courts-directory-load-more', 2)
    expect(directory()).toHaveLength(20)
    await userEvent.type(screen.getByTestId('courts-directory-search'), 'Custom Court')
    expect(directory()).toHaveLength(10)
    expect(LAGOS_COURTS.length).toBeGreaterThan(10)

    await intersect('standings-courts-load-more')
    expect(rows()).toHaveLength(20)
    expect(rows()[10]).toHaveAttribute('data-rank', '11')

    const followCourts = screen.getByTestId('standings-follow-courts')
    await userEvent.click(within(followCourts).getByText('Follow courts for live start alerts'))
    expect(followCourts.querySelectorAll('li')).toHaveLength(10)
    await intersect('standings-follow-courts-load-more')
    expect(followCourts.querySelectorAll('li')).toHaveLength(20)

    await userEvent.click(screen.getByRole('tab', { name: 'Teams' }))
    expect(rows()).toHaveLength(10)
    await intersect('standings-teams-load-more', 2)
    expect(rows()).toHaveLength(20)
    expect(rows()[10]).toHaveAttribute('data-rank', '11')
    const followTeams = screen.getByTestId('standings-follow-teams')
    expect(followTeams.querySelectorAll('li')).toHaveLength(10)
    await userEvent.click(screen.getByRole('button', { name: /^form$/i }))
    expect(rows()).toHaveLength(10)
  })
})
