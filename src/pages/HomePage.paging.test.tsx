import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { GamesPage } from './GamesPage'
import { AuthProvider } from '../auth/AuthProvider'
import { createGameLocal, db } from '../db/dexie'
import { loadHomeGamesPage } from '../lib/gamesPaging'

type Cb = (entries: { isIntersecting: boolean }[]) => void
const observers: { cb: Cb; nodes: Element[] }[] = []
class FakeIO {
  cb: Cb
  nodes: Element[] = []
  constructor(cb: Cb) { this.cb = cb; observers.push(this) }
  observe(n: Element) { this.nodes.push(n) }
  disconnect() { this.nodes = [] }
  unobserve() {}
  takeRecords() { return [] }
}

async function intersect() {
  await act(async () => {
    for (const o of observers) if (o.nodes.length) o.cb([{ isIntersecting: true }])
    await new Promise((r) => setTimeout(r, 30))
  })
}

async function seed(n: number, status: 'completed' | 'live' = 'completed', prefix = 'Game') {
  for (let i = 0; i < n; i++) {
    const g = await createGameLocal({ created_by: 'u1', title: prefix + ' ' + String(i).padStart(2, '0'), status })
    // Distinct, increasing played_at so ordering is deterministic.
    await db.games.update(g.id, { played_at: new Date(Date.UTC(2026, 0, 1, 0, i + (status === 'live' ? 0 : 0))).toISOString() })
  }
}

function renderHome() {
  return render(<AuthProvider><MemoryRouter initialEntries={['/games']}><GamesPage /></MemoryRouter></AuthProvider>)
}

function titles() {
  const list = screen.queryByRole('list')
  if (!list) return []
  return within(list).getAllByRole('link').map((a) => a.querySelector('p.text-\\[15px\\]')?.textContent ?? a.textContent ?? '')
}

beforeEach(async () => {
  await db.delete()
  await db.open()
  observers.length = 0
  vi.stubGlobal('IntersectionObserver', FakeIO)
})

describe('Home games batch loading', () => {
  it('renders the first 10 games from local data, newest first', async () => {
    await seed(25)
    renderHome()
    await waitFor(() => expect(titles()).toHaveLength(10))
    expect(titles()[0]).toContain('Game 24')
    expect(titles()[9]).toContain('Game 15')
  })

  it('loads the next 10 when the sentinel intersects and stops after a short last page', async () => {
    await seed(25)
    renderHome()
    await waitFor(() => expect(titles()).toHaveLength(10))
    await screen.findByTestId('games-load-more')
    await intersect()
    await waitFor(() => expect(titles()).toHaveLength(20))
    expect(titles()[19]).toContain('Game 05')
    await intersect()
    await waitFor(() => expect(titles()).toHaveLength(25))
    expect(titles()[24]).toContain('Game 00')
    await waitFor(() => expect(screen.queryByTestId('games-load-more')).not.toBeInTheDocument())
  })

  it('stops when the total is an exact multiple of 10 after the empty next page', async () => {
    await seed(20)
    renderHome()
    await waitFor(() => expect(titles()).toHaveLength(10))
    await intersect()
    await waitFor(() => expect(titles()).toHaveLength(20))
    await waitFor(() => expect(screen.queryByTestId('games-load-more')).not.toBeInTheDocument())
  })

  it('does not fetch twice while a page is loading', async () => {
    await seed(30)
    renderHome()
    await waitFor(() => expect(titles()).toHaveLength(10))
    await act(async () => {
      for (const o of observers) if (o.nodes.length) { o.cb([{ isIntersecting: true }]); o.cb([{ isIntersecting: true }]) }
      await new Promise((r) => setTimeout(r, 60))
    })
    await waitFor(() => expect(titles()).toHaveLength(20))
    await new Promise((r) => setTimeout(r, 60))
    expect(titles()).toHaveLength(20)
  })

  it('keeps live games first across pages and shows a newly created game without reload', async () => {
    await seed(12)
    const live = await createGameLocal({ created_by: 'u1', title: 'Live One', status: 'live' })
    await db.games.update(live.id, { played_at: new Date(Date.UTC(2025, 0, 1)).toISOString() })
    renderHome()
    await waitFor(() => expect(titles()).toHaveLength(10))
    expect(titles()[0]).toContain('Live One')
    await intersect()
    await waitFor(() => expect(titles()).toHaveLength(13))
    expect(titles().filter((t) => t.includes('Live One'))).toHaveLength(1)
    await act(async () => { await createGameLocal({ created_by: 'u1', title: 'Brand New', status: 'scheduled' }) })
    await waitFor(() => expect(titles()).toHaveLength(14))
    expect(titles()[1]).toContain('Brand New')
  })

  it('pages through equal timestamps without skipping or duplicating (id tie-breaker)', async () => {
    for (let i = 0; i < 23; i++) {
      const g = await createGameLocal({ created_by: 'u1', title: 'Tie ' + i, status: 'completed' })
      await db.games.update(g.id, { played_at: '2026-02-01T00:00:00.000Z' })
    }
    const seen: string[] = []
    let cursor = null as Awaited<ReturnType<typeof loadHomeGamesPage>>['cursor']
    for (let p = 0; p < 5; p++) {
      const page = await loadHomeGamesPage(cursor)
      seen.push(...page.items.map((g) => g.id))
      cursor = page.cursor
      if (page.done) break
    }
    expect(seen).toHaveLength(23)
    expect(new Set(seen).size).toBe(23)
  })
})
