import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import type { User } from '@supabase/supabase-js'
import type { ContextType } from 'react'
import { AuthContext } from '../auth/AuthProvider'
import { RequireAuth } from './RequireAuth'
import { signInForTest, signOutForTest } from '../test/signedIn'
import { db } from '../db/dexie'
import App from '../App'

type AuthValue = NonNullable<ContextType<typeof AuthContext>>

const fakeUser = { id: 'user-1', email: 'p@example.com' } as unknown as User

function authValue(over: Partial<AuthValue>): AuthValue {
  return {
    configured: true,
    loading: false,
    session: null,
    user: null,
    signInWithPassword: async () => null,
    signUpWithPassword: async () => null,
    sendMagicLink: async () => null,
    signInWithGoogle: async () => null,
    signOut: async () => {},
    ...over,
  }
}

function LocationProbe() {
  const loc = useLocation()
  return <div data-testid="loc" data-from={JSON.stringify((loc.state as { from?: unknown } | null)?.from ?? null)}>{loc.pathname + loc.search}</div>
}

function renderGate(auth: AuthValue, entry: string) {
  return render(
    <AuthContext.Provider value={auth}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route element={<RequireAuth />}>
            <Route path="/" element={<div>Home content</div>} />
            <Route path="/events" element={<div>Events content</div>} />
          </Route>
          <Route path="/auth" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </AuthContext.Provider>,
  )
}

describe('RequireAuth gate', () => {
  it('shows a full-screen loader while the session is loading, without leaking content', () => {
    renderGate(authValue({ loading: true }), '/')
    expect(screen.getByTestId('auth-loading')).toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument()
    expect(screen.queryByText('Home content')).not.toBeInTheDocument()
  })

  it('redirects a signed-out visitor from / to /auth, remembering /', () => {
    renderGate(authValue({}), '/')
    const loc = screen.getByTestId('loc')
    expect(loc).toHaveTextContent('/auth')
    expect(loc).toHaveAttribute('data-from', '"/"')
    expect(screen.queryByText('Home content')).not.toBeInTheDocument()
  })

  it('redirects a signed-out visitor from a deep link to /auth, remembering the deep link', () => {
    renderGate(authValue({}), '/events?tab=mine')
    const loc = screen.getByTestId('loc')
    expect(loc).toHaveTextContent('/auth')
    expect(loc).toHaveAttribute('data-from', '"/events?tab=mine"')
    expect(screen.queryByText('Events content')).not.toBeInTheDocument()
  })

  it('renders protected content for a signed-in user', () => {
    renderGate(authValue({ user: fakeUser }), '/events')
    expect(screen.getByText('Events content')).toBeInTheDocument()
    expect(screen.queryByTestId('auth-loading')).not.toBeInTheDocument()
  })
})

describe('App auth gate (signed out)', () => {
  beforeEach(async () => {
    await db.delete()
    await db.open()
    signOutForTest()
    sessionStorage.clear()
  })

  it('lands unauthenticated visitors on /auth from / and deep links, with no guest or skip bypass', async () => {
    for (const path of ['/', '/events', '/standings', '/profile']) {
      window.history.pushState({}, '', path)
      const { unmount } = render(<App />)
      expect(await screen.findByRole('heading', { name: 'Your pickup stats' })).toBeInTheDocument()
      await waitFor(() => expect(window.location.pathname).toBe('/auth'))
      for (const label of [/guest/i, /skip/i, /without account/i, /try the app/i, /local profile/i]) {
        expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument()
        expect(screen.queryByRole('link', { name: label })).not.toBeInTheDocument()
      }
      expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('href', '/privacy')
      unmount()
    }
  })

  it('keeps /privacy reachable without signing in', async () => {
    window.history.pushState({}, '', '/privacy')
    render(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/privacy')
  })
})

describe('after sign-in redirect', () => {
  beforeEach(async () => {
    await db.delete()
    await db.open()
    signInForTest()
    sessionStorage.clear()
  })

  it('sends an already signed-in user from /auth back to the intended deep link', async () => {
    window.history.pushState({ usr: { from: '/events' }, key: 'k', idx: 0 }, '', '/auth')
    render(<App />)
    await waitFor(() => expect(window.location.pathname).toBe('/events'))
  })

  it('sends an already signed-in user from /auth to / when there is no deep link', async () => {
    window.history.pushState({}, '', '/auth')
    render(<App />)
    await waitFor(() => expect(window.location.pathname).toBe('/'))
  })

  it('ignores an unsafe stored deep link and goes to /', async () => {
    window.history.pushState({ usr: { from: '//evil.example' }, key: 'k', idx: 0 }, '', '/auth')
    render(<App />)
    await waitFor(() => expect(window.location.pathname).toBe('/'))
  })
})
