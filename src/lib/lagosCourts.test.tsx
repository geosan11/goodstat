import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import App from '../App'
import { db } from '../db/dexie'
import { StandingsPage } from '../pages/StandingsPage'
import { CourtPickerSheet } from '../components/CourtPickerSheet'
import {
  LAGOS_COURTS, findLagosCourtByName, hasVerifiedPin, searchLagosCourts,
} from '../data/lagosCourts'
import { courtTargetId } from '../lib/followsAndAlerts'
import catalog from '../data/lagos-courts-catalog.json'
import { signInForTest } from '../test/signedIn'

beforeEach(async () => {
  cleanup()
  await db.delete()
  await db.open()
  localStorage.clear()
  localStorage.setItem('goodstat-onboarded', '1')
  window.history.pushState({}, '', '/')
  signInForTest()
})

describe('Lagos courts catalog', () => {
  it('contains the 37 verified courts with unique slugs and all required fields', () => {
    expect(LAGOS_COURTS).toHaveLength(37)
    expect(new Set(LAGOS_COURTS.map((c) => c.slug)).size).toBe(37)
    expect(new Set(LAGOS_COURTS.map((c) => c.name.toLowerCase())).size).toBe(37)
    for (const c of LAGOS_COURTS) {
      for (const k of ['slug', 'name', 'area', 'lga', 'state', 'address'] as const) {
        expect(typeof c[k], c.slug + '.' + k).toBe('string')
        expect(c[k].trim().length, c.slug + '.' + k).toBeGreaterThan(0)
      }
      expect(c.state).toBe('Lagos')
      expect(typeof c.indoor).toBe('boolean')
      expect(['public', 'private', 'unknown']).toContain(c.access)
      expect((c.lat == null) === (c.lng == null)).toBe(true)
    }
  })

  it('has 31 courts with verified coordinates, all inside Lagos', () => {
    const pinned = LAGOS_COURTS.filter(hasVerifiedPin)
    expect(pinned).toHaveLength(31)
    for (const c of pinned) {
      expect(c.lat!).toBeGreaterThan(6.3)
      expect(c.lat!).toBeLessThan(6.75)
      expect(c.lng!).toBeGreaterThan(3.0)
      expect(c.lng!).toBeLessThan(3.75)
    }
  })

  it('matches the researched catalog file field for field', () => {
    const src = catalog as Array<Record<string, unknown>>
    expect(src).toHaveLength(LAGOS_COURTS.length)
    for (const s of src) {
      const c = LAGOS_COURTS.find((x) => x.slug === s.slug)
      expect(c, String(s.slug)).toBeDefined()
      for (const k of ['name', 'area', 'lga', 'state', 'address', 'lat', 'lng', 'indoor', 'access'] as const) {
        expect(c![k], s.slug + '.' + k).toEqual(s[k])
      }
    }
  })

  it('searches by name, area, LGA and address, case-insensitively', () => {
    expect(searchLagosCourts('rowe').map((c) => c.slug)).toEqual(['rowe-park-sports-centre-yaba'])
    expect(searchLagosCourts('SURULERE').length).toBeGreaterThanOrEqual(3)
    expect(searchLagosCourts('lekki').every((c) => /lekki/i.test(c.name + c.area + c.lga + c.address))).toBe(true)
    expect(searchLagosCourts('eti-osa').length).toBeGreaterThan(0)
    expect(searchLagosCourts('herbert macaulay').map((c) => c.slug)).toEqual(['rowe-park-sports-centre-yaba'])
    expect(searchLagosCourts('   ')).toHaveLength(37)
    expect(searchLagosCourts('zzzz')).toHaveLength(0)
    expect(findLagosCourtByName('  rowe park sports centre, yaba ')?.slug).toBe('rowe-park-sports-centre-yaba')
  })
})

describe('CourtPickerSheet', () => {
  it('lists all 37 courts with indoor/outdoor tags and verified pin badges, and filters live', async () => {
    const user = userEvent.setup()
    render(<CourtPickerSheet open onSelect={() => {}} onClose={() => {}} />)
    const sheet = screen.getByTestId('court-picker-sheet')
    expect(within(sheet).getAllByTestId('court-picker-option')).toHaveLength(37)
    expect(within(sheet).getAllByTestId('court-verified-pin')).toHaveLength(31)
    expect(within(sheet).getAllByText('Indoor')).toHaveLength(2)

    const search = within(sheet).getByLabelText('Search basketball courts')
    await user.type(search, 'Rowe')
    expect(within(sheet).getAllByTestId('court-picker-option')).toHaveLength(1)
    expect(within(sheet).getByTestId('court-picker-option')).toHaveTextContent('Rowe Park Sports Centre, Yaba')

    await user.clear(search)
    await user.type(search, 'surulere')
    const surulere = within(sheet).getAllByTestId('court-picker-option')
    expect(surulere.length).toBe(searchLagosCourts('surulere').length)
    expect(surulere.length).toBeGreaterThanOrEqual(3)

    await user.clear(search)
    await user.type(search, 'LEKKI')
    expect(within(sheet).getAllByTestId('court-picker-option').length).toBe(searchLagosCourts('lekki').length)
  })

  it('calls onSelect with the chosen court (including verified coordinates) and closes', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    const onClose = vi.fn()
    render(<CourtPickerSheet open onSelect={onSelect} onClose={onClose} />)
    await user.type(screen.getByLabelText('Search basketball courts'), 'rowe')
    await user.click(screen.getByTestId('court-picker-option'))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Rowe Park Sports Centre, Yaba', slug: 'rowe-park-sports-centre-yaba', area: 'Yaba',
      lat: 6.496938, lng: 3.381016, custom: false,
    }))
    expect(onClose).toHaveBeenCalled()
  })

  it('lets a player add a court that is not listed', async () => {
    const user = userEvent.setup()
    const onSelect = vi.fn()
    render(<CourtPickerSheet open onSelect={onSelect} onClose={() => {}} />)
    await user.type(screen.getByLabelText('Search basketball courts'), 'Magodo estate')
    expect(screen.getByTestId('court-picker-empty')).toBeInTheDocument()
    await user.click(screen.getByTestId('court-picker-add-unlisted'))
    const input = screen.getByLabelText('Custom court name')
    expect(input).toHaveValue('Magodo estate')
    await user.clear(input)
    await user.type(input, '  Magodo   Phase 2 Court ')
    await user.click(screen.getByTestId('court-picker-custom-confirm'))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ name: 'Magodo Phase 2 Court', custom: true, lat: null }))
  })

  it('renders nothing when closed', () => {
    render(<CourtPickerSheet open={false} onSelect={() => {}} onClose={() => {}} />)
    expect(screen.queryByTestId('court-picker-sheet')).not.toBeInTheDocument()
  })
})

describe('Pickup game court is compulsory', () => {
  it('shows "Select basketball court *" and blocks starting until a court is picked', async () => {
    const user = userEvent.setup()
    render(<AuthProvider><App /></AuthProvider>)
    await user.click(await screen.findByTestId('start-game-toggle'))
    const field = await screen.findByTestId('court-picker-field')
    expect(field).toHaveTextContent('Select basketball court *')
    expect(screen.queryByPlaceholderText('Court (optional)')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Create game & open Quick-Log' }))
    expect(await screen.findByTestId('court-required-hint')).toHaveTextContent('Select the basketball court')
    expect(screen.queryByTestId('game-setup-modal')).not.toBeInTheDocument()
    expect(await db.games.count()).toBe(0)

    await user.click(field)
    const sheet = await screen.findByTestId('court-picker-sheet')
    await user.type(within(sheet).getByLabelText('Search basketball courts'), 'rowe')
    await user.click(within(sheet).getByTestId('court-picker-option'))
    expect(screen.getByTestId('court-picker-field')).toHaveTextContent('Rowe Park Sports Centre, Yaba')
    expect(screen.getByTestId('court-picker-field')).toHaveTextContent('Yaba, Lagos')
    expect(screen.queryByTestId('court-required-hint')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Create game & open Quick-Log' }))
    await user.click(await screen.findByRole('button', { name: 'Next: Assign sides' }))
    await user.click(await screen.findByRole('button', { name: 'Open Quick-Log' }))
    await screen.findByTestId('game-start')

    const [g] = await db.games.toArray()
    expect(g.court_name).toBe('Rowe Park Sports Centre, Yaba')
    // Verified pin is copied onto the game so the Court Map & Leave-By Timer work.
    expect(g.venue_lat).toBe(6.496938)
    expect(g.venue_lng).toBe(3.381016)
    expect(g.venue_address).toBe('206 Herbert Macaulay Way, Yaba, Lagos')
    expect(g.is_competition ?? false).toBe(false)
  })

  it('accepts a custom unlisted court, without inventing coordinates', async () => {
    const user = userEvent.setup()
    render(<AuthProvider><App /></AuthProvider>)
    await user.click(await screen.findByTestId('start-game-toggle'))
    await user.click(await screen.findByTestId('court-picker-field'))
    await user.click(await screen.findByTestId('court-picker-add-unlisted'))
    await user.type(screen.getByLabelText('Custom court name'), 'Backyard Court')
    await user.click(screen.getByTestId('court-picker-custom-confirm'))
    expect(screen.getByTestId('court-picker-field')).toHaveTextContent('Backyard Court')

    await user.click(screen.getByRole('button', { name: 'Create game & open Quick-Log' }))
    await user.click(await screen.findByRole('button', { name: 'Next: Assign sides' }))
    await user.click(await screen.findByRole('button', { name: 'Open Quick-Log' }))
    await screen.findByTestId('game-start')
    const [g] = await db.games.toArray()
    expect(g.court_name).toBe('Backyard Court')
    expect(g.venue_lat ?? null).toBeNull()
  })

  it('does not pin a listed court that has no verified coordinates', async () => {
    const user = userEvent.setup()
    render(<AuthProvider><App /></AuthProvider>)
    await user.click(await screen.findByTestId('start-game-toggle'))
    await user.click(await screen.findByTestId('court-picker-field'))
    const sheet = await screen.findByTestId('court-picker-sheet')
    await user.type(within(sheet).getByLabelText('Search basketball courts'), 'YMCA')
    await user.click(within(sheet).getByTestId('court-picker-option'))
    await user.click(screen.getByRole('button', { name: 'Create game & open Quick-Log' }))
    await user.click(await screen.findByRole('button', { name: 'Next: Assign sides' }))
    await user.click(await screen.findByRole('button', { name: 'Open Quick-Log' }))
    await screen.findByTestId('game-start')
    const [g] = await db.games.toArray()
    expect(g.court_name).toBe('YMCA Basketball Court, Ikoyi')
    expect(g.venue_lat ?? null).toBeNull()
  })
})

describe('Pre-seeded courts directory follow', () => {
  it('lists all 37 Lagos courts with Follow buttons even before any game is completed', async () => {
    const user = userEvent.setup()
    render(<AuthProvider><MemoryRouter><StandingsPage /></MemoryRouter></AuthProvider>)
    await screen.findByTestId('standings-empty')
    await user.click(screen.getByRole('tab', { name: 'Courts' }))
    const dir = await screen.findByTestId('courts-directory')
    const rows = within(dir).getAllByTestId('courts-directory-row')
    expect(rows).toHaveLength(10)
    expect(within(dir).getAllByTestId('follow-court')).toHaveLength(10)
    expect(within(rows[0]).getByText(/Outdoor|Indoor/)).toBeInTheDocument()

    // All 37 courts remain reachable by scrolling, 10 at a time.
    let callback: IntersectionObserverCallback | null = null
    class IO {
      constructor(cb: IntersectionObserverCallback) { callback = cb }
      observe() {}
      disconnect() {}
      unobserve() {}
      takeRecords() { return [] }
    }
    vi.stubGlobal('IntersectionObserver', IO)
    try {
      // Remount so the sentinel attaches to the stubbed observer.
      cleanup()
      render(<AuthProvider><MemoryRouter><StandingsPage /></MemoryRouter></AuthProvider>)
      await user.click(await screen.findByRole('tab', { name: 'Courts' }))
      const remounted = await screen.findByTestId('courts-directory')
      for (let i = 0; i < 3; i++) {
        expect(within(remounted).getByTestId('courts-directory-load-more')).toBeInTheDocument()
        await act(async () => {
          callback?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver)
        })
      }
      const all = within(remounted).getAllByTestId('courts-directory-row')
      expect(all).toHaveLength(37)
      expect(new Set(all.map((r) => r.getAttribute('data-slug'))).size).toBe(37)
      expect(within(remounted).getAllByTestId('follow-court')).toHaveLength(37)
      expect(within(remounted).queryByTestId('courts-directory-load-more')).not.toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('searches the directory and follows / unfollows a court with target type court', async () => {
    const user = userEvent.setup()
    render(<AuthProvider><MemoryRouter><StandingsPage /></MemoryRouter></AuthProvider>)
    await user.click(await screen.findByRole('tab', { name: 'Courts' }))
    const dir = await screen.findByTestId('courts-directory')
    await user.type(within(dir).getByTestId('courts-directory-search'), 'rowe')
    const rows = within(dir).getAllByTestId('courts-directory-row')
    expect(rows).toHaveLength(1)

    const btn = within(rows[0]).getByTestId('follow-court')
    expect(btn).toHaveAttribute('data-following', 'false')
    await user.click(btn)
    expect(await within(rows[0]).findByText(/Following Court/)).toBeInTheDocument()

    const follows = await db.user_follows.toArray()
    expect(follows).toHaveLength(1)
    expect(follows[0].target_type).toBe('court')
    expect(follows[0].target_id).toBe(courtTargetId('Rowe Park Sports Centre, Yaba'))
    expect(follows[0].deleted_at).toBeNull()

    await user.click(within(rows[0]).getByTestId('follow-court'))
    await within(rows[0]).findByText(/Follow Court/)
    const after = await db.user_follows.toArray()
    expect(after[0].deleted_at).not.toBeNull()
  })

  it('filters the directory by area chip', async () => {
    const user = userEvent.setup()
    render(<AuthProvider><MemoryRouter><StandingsPage /></MemoryRouter></AuthProvider>)
    await user.click(await screen.findByRole('tab', { name: 'Courts' }))
    const dir = await screen.findByTestId('courts-directory')
    const group = within(dir).getByRole('group', { name: 'Filter courts by area' })
    await user.click(within(group).getByRole('button', { name: 'Surulere' }))
    const rows = within(dir).getAllByTestId('courts-directory-row')
    expect(rows).toHaveLength(LAGOS_COURTS.filter((c) => c.area === 'Surulere').length)
  })
})
