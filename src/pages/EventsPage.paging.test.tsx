import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '../App'
import { createEventLocal, db, registerForEventLocal } from '../db/dexie'
import { signInForTest, TEST_USER_ID } from '../test/signedIn'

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

async function intersect(times = 1) {
  await act(async () => {
    for (const o of observers) if (o.nodes.length) for (let i = 0; i < times; i++) o.cb([{ isIntersecting: true }])
    await new Promise((r) => setTimeout(r, 80))
  })
}

async function seedEvents(n: number, opts: { host?: string; status?: 'open' | 'closed'; prefix?: string; sameDate?: boolean } = {}) {
  const ids: string[] = []
  for (let i = 0; i < n; i++) {
    const ev = await createEventLocal({
      host_user_id: opts.host ?? 'other-host',
      title: (opts.prefix ?? 'Event') + ' ' + String(i).padStart(2, '0'),
      court_name: 'Rowe Park',
      event_date: new Date(Date.UTC(2027, 0, opts.sameDate ? 1 : 1, 0, opts.sameDate ? 0 : i)).toISOString(),
      registration_fee_ngn: 30000,
      max_players: 24,
    })
    if (opts.status === 'closed') await db.events.update(ev.id, { status: 'closed' })
    ids.push(ev.id)
  }
  return ids
}

const cards = () => screen.queryAllByTestId(/^event-card-/).filter((c) => !c.getAttribute('data-testid')?.startsWith('event-card-banner'))


async function openEvents() {
  window.history.pushState({}, '', '/events')
  render(<App />)
  await screen.findByRole('tablist', { name: 'Filter events' })
}

beforeEach(async () => {
  await db.delete()
  await db.open()
  localStorage.clear()
  sessionStorage.clear()
  observers.length = 0
  vi.stubGlobal('IntersectionObserver', FakeIO)
  signInForTest()
})

describe('Events list batch loading', () => {
  it('renders the first 10 events from local data and loads the next 10 on sentinel intersection', async () => {
    await seedEvents(25)
    await openEvents()
    await waitFor(() => expect(cards()).toHaveLength(10))
    expect(cards()[0]).toHaveTextContent('Event 00')
    await screen.findByTestId('events-load-more')
    await intersect()
    await waitFor(() => expect(cards()).toHaveLength(20))
    await intersect()
    await waitFor(() => expect(cards()).toHaveLength(25))
    await waitFor(() => expect(screen.queryByTestId('events-load-more')).not.toBeInTheDocument())
    const ids = cards().map((c) => c.getAttribute('data-testid'))
    expect(new Set(ids).size).toBe(25)
  })

  it('does not load twice while a page is loading', async () => {
    await seedEvents(30)
    await openEvents()
    await waitFor(() => expect(cards()).toHaveLength(10))
    await intersect(3)
    await waitFor(() => expect(cards()).toHaveLength(20))
    await new Promise((r) => setTimeout(r, 80))
    expect(cards()).toHaveLength(20)
  })

  it('stops after an exact multiple of 10', async () => {
    await seedEvents(20)
    await openEvents()
    await waitFor(() => expect(cards()).toHaveLength(10))
    await intersect()
    await waitFor(() => expect(cards()).toHaveLength(20))
    await waitFor(() => expect(screen.queryByTestId('events-load-more')).not.toBeInTheDocument())
  })

  it('pages equal event dates without duplicates', async () => {
    await seedEvents(14, { sameDate: true })
    await openEvents()
    await waitFor(() => expect(cards()).toHaveLength(10))
    await intersect()
    await waitFor(() => expect(cards()).toHaveLength(14))
    expect(new Set(cards().map((c) => c.getAttribute('data-testid'))).size).toBe(14)
  })

  it('applies filters within the paged set and resets to the first page when the filter changes', async () => {
    await seedEvents(12, { status: 'closed', prefix: 'Closed' })
    await seedEvents(13, { prefix: 'Open' })
    await openEvents()
    await waitFor(() => expect(cards()).toHaveLength(10))
    await intersect()
    await waitFor(() => expect(cards()).toHaveLength(20))
    await userEvent.click(screen.getByRole('tab', { name: 'Open' }))
    await waitFor(() => expect(cards()).toHaveLength(10))
    for (const c of cards()) expect(c).toHaveTextContent('Open')
    await intersect()
    await waitFor(() => expect(cards()).toHaveLength(13))
  })

  it('filters Hosting and Registered and shows a newly created event without reload', async () => {
    await seedEvents(11)
    const mine = await seedEvents(2, { host: TEST_USER_ID, prefix: 'Mine' })
    await registerForEventLocal({ event_id: mine[0], user_id: TEST_USER_ID, player_name: 'Me', jersey_size: 'L', preferred_position: 1 })
    await openEvents()
    await waitFor(() => expect(cards()).toHaveLength(10))
    await userEvent.click(screen.getByRole('tab', { name: 'Hosting' }))
    await waitFor(() => expect(cards()).toHaveLength(2))
    await userEvent.click(screen.getByRole('tab', { name: 'Registered' }))
    await waitFor(() => expect(cards()).toHaveLength(1))
    await userEvent.click(screen.getByRole('tab', { name: 'All' }))
    await waitFor(() => expect(cards()).toHaveLength(10))
    await act(async () => {
      await createEventLocal({
        host_user_id: 'other-host', title: 'Earliest New', court_name: 'Rowe Park',
        event_date: new Date(Date.UTC(2026, 0, 1)).toISOString(), registration_fee_ngn: 0, max_players: 10,
      })
    })
    await waitFor(() => expect(cards()[0]).toHaveTextContent('Earliest New'))
    expect(cards()).toHaveLength(10)
  })
})
