import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import type { Session } from '@supabase/supabase-js'

type Listener = (event: string, session: Session | null) => void

const fake = vi.hoisted(() => ({
  configured: true,
  cached: null as unknown,
  getUser: null as null | (() => Promise<unknown>),
  listeners: [] as ((event: string, session: unknown) => void)[],
  signOut: vi.fn(async () => ({ error: null })),
  getSessionCalls: 0,
  getUserCalls: 0,
}))

vi.mock('../lib/supabase', () => ({
  get isSupabaseConfigured() { return fake.configured },
  getSupabase: () => fake.configured ? ({
    auth: {
      getSession: async () => { fake.getSessionCalls++; return { data: { session: fake.cached }, error: null } },
      getUser: async () => { fake.getUserCalls++; return fake.getUser ? fake.getUser() : { data: { user: null }, error: null } },
      onAuthStateChange: (cb: Listener) => {
        fake.listeners.push(cb as never)
        return { data: { subscription: { unsubscribe() {} } } }
      },
      signOut: fake.signOut,
    },
  }) : null,
}))

import { AuthProvider, useAuth } from './AuthProvider'
import { db } from '../db/dexie'

const USER = { id: 'user-1', email: 'p@example.com', user_metadata: {} }
const CACHED = { access_token: 'cached', refresh_token: 'r', user: USER } as unknown as Session

function Probe() {
  const { user, loading } = useAuth()
  renders.push(loading)
  return <div data-testid="probe" data-loading={String(loading)} data-user={user?.id ?? 'none'} />
}

const renders: boolean[] = []
function renderProvider() {
  renders.length = 0
  return render(<AuthProvider><Probe /></AuthProvider>)
}

const probe = () => screen.getByTestId('probe')
const emit = (event: string, session: unknown) => act(() => { for (const l of fake.listeners) l(event, session) })

beforeEach(async () => {
  await db.delete()
  await db.open()
  fake.configured = true
  fake.cached = null
  fake.getUser = null
  fake.listeners = []
  fake.signOut.mockClear()
  fake.getSessionCalls = 0
  fake.getUserCalls = 0
})

describe('AuthProvider initial session check', () => {
  it('starts loading=true on first render, before any session check resolves', () => {
    fake.cached = CACHED
    fake.getUser = () => new Promise(() => {})
    renderProvider()
    expect(probe()).toHaveAttribute('data-loading', 'true')
    expect(probe()).toHaveAttribute('data-user', 'none')
  })

  it('starts loading=true even when Supabase is not configured, then resolves signed out', async () => {
    fake.configured = false
    renderProvider()
    // Effects flush inside render()'s act(), so check the very first render instead.
    expect(renders[0]).toBe(true)
    await waitFor(() => expect(probe()).toHaveAttribute('data-loading', 'false'))
    expect(probe()).toHaveAttribute('data-user', 'none')
  })

  it('rejects a cached session when the server returns an error (stale/expired token)', async () => {
    fake.cached = CACHED
    fake.getUser = async () => ({ data: { user: null }, error: { message: 'invalid JWT', status: 401 } })
    renderProvider()
    await waitFor(() => expect(probe()).toHaveAttribute('data-loading', 'false'))
    expect(fake.getUserCalls).toBe(1)
    expect(probe()).toHaveAttribute('data-user', 'none')
    expect(fake.signOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it('rejects a cached session when the server returns no user', async () => {
    fake.cached = CACHED
    fake.getUser = async () => ({ data: { user: null }, error: null })
    renderProvider()
    await waitFor(() => expect(probe()).toHaveAttribute('data-loading', 'false'))
    expect(probe()).toHaveAttribute('data-user', 'none')
    expect(fake.signOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it('rejects a cached session when the server check throws', async () => {
    fake.cached = CACHED
    fake.getUser = async () => { throw new Error('network down') }
    renderProvider()
    await waitFor(() => expect(probe()).toHaveAttribute('data-loading', 'false'))
    expect(probe()).toHaveAttribute('data-user', 'none')
    expect(fake.signOut).toHaveBeenCalledWith({ scope: 'local' })
  })

  it('signs in only after the server confirms the cached session', async () => {
    fake.cached = CACHED
    let confirm: (v: unknown) => void = () => {}
    fake.getUser = () => new Promise((resolve) => { confirm = resolve })
    renderProvider()
    emit('INITIAL_SESSION', CACHED)
    await waitFor(() => expect(fake.getUserCalls).toBe(1))
    // Still loading and signed out while the server check is pending, even though INITIAL_SESSION echoed the cache.
    expect(probe()).toHaveAttribute('data-loading', 'true')
    expect(probe()).toHaveAttribute('data-user', 'none')
    await act(async () => { confirm({ data: { user: USER }, error: null }) })
    await waitFor(() => expect(probe()).toHaveAttribute('data-loading', 'false'))
    expect(probe()).toHaveAttribute('data-user', 'user-1')
    expect(fake.signOut).not.toHaveBeenCalled()
  })

  it('does not let an INITIAL_SESSION event with a stale cached session bypass the server check', async () => {
    fake.cached = CACHED
    let confirm: (v: unknown) => void = () => {}
    fake.getUser = () => new Promise((resolve) => { confirm = resolve })
    renderProvider()
    emit('INITIAL_SESSION', CACHED)
    await waitFor(() => expect(fake.getUserCalls).toBe(1))
    expect(probe()).toHaveAttribute('data-user', 'none')
    await act(async () => { confirm({ data: { user: null }, error: { message: 'invalid JWT', status: 401 } }) })
    await waitFor(() => expect(probe()).toHaveAttribute('data-loading', 'false'))
    emit('INITIAL_SESSION', CACHED)
    expect(probe()).toHaveAttribute('data-user', 'none')
  })

  it('resolves signed out without calling the server when there is no cached session', async () => {
    renderProvider()
    await waitFor(() => expect(probe()).toHaveAttribute('data-loading', 'false'))
    expect(fake.getUserCalls).toBe(0)
    expect(probe()).toHaveAttribute('data-user', 'none')
  })

  it('still applies live SIGNED_IN and SIGNED_OUT events after the initial check', async () => {
    renderProvider()
    await waitFor(() => expect(probe()).toHaveAttribute('data-loading', 'false'))
    emit('SIGNED_IN', CACHED)
    await waitFor(() => expect(probe()).toHaveAttribute('data-user', 'user-1'))
    emit('TOKEN_REFRESHED', CACHED)
    expect(probe()).toHaveAttribute('data-user', 'user-1')
    emit('SIGNED_OUT', null)
    await waitFor(() => expect(probe()).toHaveAttribute('data-user', 'none'))
  })
  describe('offline / network failures keep the cached session', () => {
    const cases: [string, () => Promise<unknown>][] = [
      ['returns AuthRetryableFetchError', async () => ({ data: { user: null }, error: { name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 } })],
      ['returns a status 0 fetch error', async () => ({ data: { user: null }, error: { name: 'AuthUnknownError', message: 'fetch failed', status: 0 } })],
      ['returns a network TypeError', async () => ({ data: { user: null }, error: new TypeError('Failed to fetch') })],
      ['throws AuthRetryableFetchError', async () => { throw Object.assign(new Error('Service unavailable'), { name: 'AuthRetryableFetchError', status: 503 }) }],
      ['throws a network TypeError', async () => { throw new TypeError('Failed to fetch') }],
    ]
    for (const [label, impl] of cases) {
      it(`keeps the cached session and does not sign out when getUser() ${label}`, async () => {
        fake.cached = CACHED
        fake.getUser = impl
        renderProvider()
        await waitFor(() => expect(probe()).toHaveAttribute('data-loading', 'false'))
        expect(probe()).toHaveAttribute('data-user', 'user-1')
        expect(fake.signOut).not.toHaveBeenCalled()
      })
    }
  })

  describe('server rejections still clear the cached session', () => {
    for (const status of [401, 403]) {
      it(`rejects a cached session on a ${status} AuthApiError and signs out locally`, async () => {
        fake.cached = CACHED
        fake.getUser = async () => ({ data: { user: null }, error: { name: 'AuthApiError', message: 'invalid JWT', status } })
        renderProvider()
        await waitFor(() => expect(probe()).toHaveAttribute('data-loading', 'false'))
        expect(probe()).toHaveAttribute('data-user', 'none')
        expect(fake.signOut).toHaveBeenCalledWith({ scope: 'local' })
      })
    }

    it('rejects a cached session when getUser() throws a server AuthApiError', async () => {
      fake.cached = CACHED
      fake.getUser = async () => { throw Object.assign(new Error('invalid JWT'), { name: 'AuthApiError', status: 401 }) }
      renderProvider()
      await waitFor(() => expect(probe()).toHaveAttribute('data-loading', 'false'))
      expect(probe()).toHaveAttribute('data-user', 'none')
      expect(fake.signOut).toHaveBeenCalledWith({ scope: 'local' })
    })
  })
})
