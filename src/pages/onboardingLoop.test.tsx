import { StrictMode, type ContextType, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { User } from '@supabase/supabase-js'

vi.mock('../lib/sync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/sync')>()
  return { ...actual, syncNow: vi.fn(actual.syncNow) }
})

import { AuthContext } from '../auth/AuthProvider'
import { db, type LocalProfile } from '../db/dexie'
import { syncNow } from '../lib/sync'
import { markFreshSignIn, peekFreshSignIn } from '../lib/onboarding'
import { OnboardingFlow } from '../components/OnboardingFlow'
import { AuthPage } from './AuthPage'
import { HomePage } from './HomePage'

type AuthValue = NonNullable<ContextType<typeof AuthContext>>
const UID = 'onboarding-user'
const sync = vi.mocked(syncNow)

function authValue(id = UID): AuthValue {
  return {
    configured: true,
    loading: false,
    session: null,
    user: { id, email: 'p@example.com' } as unknown as User,
    signInWithPassword: async () => null,
    signUpWithPassword: async () => null,
    sendMagicLink: async () => null,
    signInWithGoogle: async () => null,
    signOut: async () => {},
  }
}

function profile(over: Partial<LocalProfile> = {}): LocalProfile {
  return {
    id: UID,
    handle: 'lagos_hoops',
    display_name: 'Ada Hoops',
    position: 'PG',
    height_cm: 188,
    jersey_number: 23,
    bio: 'Plays on Sundays',
    avatar_url: null,
    plan_tier: 'free',
    subscription_status: 'free',
    paystack_customer_code: null,
    paystack_subscription_code: null,
    subscription_updated_at: null,
    home_court: 'Rowe Park',
    goals: ['Track my stats'],
    created_at: '2026-12-01T10:00:00.000Z',
    updated_at: '2026-12-01T10:00:00.000Z',
    _dirty: 0,
    ...over,
  }
}

function completedRemote(): LocalProfile {
  return profile({
    handle: null, display_name: null, home_court: null,
    onboarding_completed_at: '2026-12-02T10:00:00.000Z',
  })
}

function emptyProfile(): LocalProfile {
  return profile({ handle: null, display_name: null, home_court: null })
}

beforeEach(async () => {
  await db.delete()
  await db.open()
  localStorage.removeItem('goodstat-onboarded')
  sessionStorage.clear()
  sync.mockReset()
  sync.mockResolvedValue(null)
})

afterEach(() => {
  vi.useRealTimers()
})

function wrap(node: ReactNode, auth = authValue()) {
  return <AuthContext.Provider value={auth}>{node}</AuthContext.Provider>
}

describe('Home quick onboarding card', () => {
  async function complete(action: 'finish' | 'skip') {
    const user = userEvent.setup()
    const onComplete = vi.fn()
    render(wrap(<OnboardingFlow onComplete={onComplete} />))
    await screen.findByTestId('onboarding-flow')
    if (action === 'skip') {
      await user.click(screen.getByRole('button', { name: 'Skip' }))
    } else {
      await user.click(screen.getByRole('button', { name: 'Set up my player card' }))
      await user.click(screen.getByRole('button', { name: 'Save & continue' }))
      const start = await screen.findByRole('button', { name: 'Start logging' })
      // The player card may be saved during the last step; completion must use the latest row.
      const latest = (await db.profiles.get(UID))!
      await db.profiles.put({
        ...latest,
        handle: 'lagos_hoops',
        display_name: 'Ada Hoops',
        position: 'PG',
        height_cm: 188,
        jersey_number: 23,
        bio: 'Plays on Sundays',
        home_court: 'Rowe Park',
        goals: ['Track my stats'],
      })
      await user.click(start)
    }
    await waitFor(() => expect(onComplete).toHaveBeenCalled())
  }

  for (const action of ['finish', 'skip'] as const) {
    it(`records completion on ${action} and preserves the existing profile`, async () => {
      if (action === 'skip') await db.profiles.put(profile({ display_name: null, handle: null }))
      await complete(action)
      const saved = await db.profiles.get(UID)
      expect(saved?.onboarding_completed_at).toBeTruthy()
      expect(Number.isNaN(Date.parse(saved!.onboarding_completed_at!))).toBe(false)
      expect(saved).toMatchObject({ bio: 'Plays on Sundays', home_court: 'Rowe Park', goals: ['Track my stats'], position: 'PG', height_cm: 188, jersey_number: 23, _dirty: 1 })
      expect(localStorage.getItem('goodstat-onboarded')).toBe('1')
      expect(screen.queryByTestId('onboarding-flow')).not.toBeInTheDocument()
    })

    it(`creates a profile for the user when they ${action} with no local profile`, async () => {
      const user = userEvent.setup()
      render(wrap(<OnboardingFlow />))
      await screen.findByTestId('onboarding-flow')
      if (action === 'skip') {
        await user.click(screen.getByRole('button', { name: 'Skip' }))
      } else {
        await user.click(screen.getByRole('button', { name: 'Set up my player card' }))
        await user.click(screen.getByRole('button', { name: 'Save & continue' }))
        const start = await screen.findByRole('button', { name: 'Start logging' })
        await db.profiles.delete(UID)
        await user.click(start)
      }
      await waitFor(async () => expect((await db.profiles.get(UID))?.onboarding_completed_at).toBeTruthy())
      expect(localStorage.getItem('goodstat-onboarded')).toBe('1')
    })
  }

  it('keeps a saved handle and name even when another local profile duplicates the handle', async () => {
    const user = userEvent.setup()
    render(wrap(<OnboardingFlow />))
    await screen.findByTestId('onboarding-flow')
    await user.click(screen.getByRole('button', { name: 'Set up my player card' }))
    await user.type(screen.getByLabelText('Onboarding display name'), 'Ada Hoops')
    await user.click(screen.getByRole('button', { name: 'Save & continue' }))
    const start = await screen.findByRole('button', { name: 'Start logging' })
    await db.profiles.update(UID, { handle: 'lagos_hoops' })
    const before = (await db.profiles.get(UID))!
    expect(before.onboarding_completed_at).toBeFalsy()
    await db.profiles.put(profile({ id: 'another-user' }))
    await user.click(start)
    await waitFor(async () => expect((await db.profiles.get(UID))?.onboarding_completed_at).toBeTruthy())
    const after = (await db.profiles.get(UID))!
    expect(after).toEqual({
      ...before,
      onboarding_completed_at: after.onboarding_completed_at,
      updated_at: after.updated_at,
      _dirty: 1,
    })
  })
})

function deferred() {
  let resolve!: () => void
  let reject!: (e: Error) => void
  const promise = new Promise<null>((res, rej) => {
    resolve = () => res(null)
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30))
  })
}

describe.each([
  { name: 'AuthPage', entry: '/auth' },
  { name: 'HomePage (Google and email-link return)', entry: '/' },
])('$name fresh sign-in', ({ entry }) => {
  function routes() {
    return (
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/" element={entry === '/' ? <HomePage /> : <div>Normal destination</div>} />
          <Route path="/onboarding" element={<div>Onboarding destination</div>} />
          <Route path="/events" element={<div>Events destination</div>} />
        </Routes>
      </MemoryRouter>
    )
  }

  async function expectNormal() {
    if (entry === '/auth') expect(await screen.findByText('Normal destination')).toBeInTheDocument()
    else expect(await screen.findByRole('heading', { name: 'Games' })).toBeInTheDocument()
    expect(screen.queryByText('Onboarding destination')).not.toBeInTheDocument()
    expect(peekFreshSignIn()).toBe(false)
  }

  it('waits for the pulled profile when Dexie is empty and skips onboarding for a completed user', async () => {
    markFreshSignIn()
    const pull = deferred()
    sync.mockImplementation(async () => {
      await pull.promise
      await db.profiles.put(completedRemote())
      return null
    })
    render(<StrictMode>{wrap(routes())}</StrictMode>)
    await waitFor(() => expect(sync).toHaveBeenCalled())
    expect(screen.getByTestId('auth-loading')).toBeInTheDocument()
    expect(screen.queryByText('Onboarding destination')).not.toBeInTheDocument()
    await act(async () => { pull.resolve() })
    await expectNormal()
    expect(sync).toHaveBeenCalledTimes(1)
    expect(sync).toHaveBeenCalledWith(undefined, { userId: UID })
    expect(localStorage.getItem('goodstat-onboarded')).toBe('1')
  })

  it('treats a pulled name as an existing player', async () => {
    markFreshSignIn()
    sync.mockImplementation(async () => {
      await db.profiles.put(profile())
      return null
    })
    render(wrap(routes()))
    await expectNormal()
    expect(localStorage.getItem('goodstat-onboarded')).toBe('1')
  })

  it('sends a brand-new account with no profile to onboarding', async () => {
    markFreshSignIn()
    render(wrap(routes()))
    expect(await screen.findByText('Onboarding destination')).toBeInTheDocument()
    expect(sync).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem('goodstat-onboarded')).toBeNull()
  })

  it('falls back to the local profile when the pull fails', async () => {
    markFreshSignIn()
    await db.profiles.put(completedRemote())
    sync.mockRejectedValue(new Error('offline'))
    render(wrap(routes()))
    await expectNormal()
  })

  it('sends a user with no local profile to onboarding when the pull fails', async () => {
    markFreshSignIn()
    sync.mockRejectedValue(new Error('offline'))
    render(wrap(routes()))
    expect(await screen.findByText('Onboarding destination')).toBeInTheDocument()
  })

  for (const hasLocal of [true, false]) {
    it(`falls back after 4 seconds when the pull times out (local completed profile: ${hasLocal})`, async () => {
      markFreshSignIn()
      await db.profiles.put(hasLocal ? completedRemote() : emptyProfile())
      sync.mockReturnValue(new Promise(() => {}))
      vi.useFakeTimers({ shouldAdvanceTime: true })
      render(wrap(routes()))
      await act(async () => { await vi.advanceTimersByTimeAsync(100) })
      expect(sync).toHaveBeenCalledTimes(1)
      await act(async () => { await vi.advanceTimersByTimeAsync(3_000) })
      expect(screen.getByTestId('auth-loading')).toBeInTheDocument()
      await act(async () => { await vi.advanceTimersByTimeAsync(1_000) })
      vi.useRealTimers()
      if (hasLocal) await expectNormal()
      else expect(await screen.findByText('Onboarding destination')).toBeInTheDocument()
    })
  }

  it('does not pull or redirect to onboarding when this is not a fresh sign-in', async () => {
    render(wrap(routes()))
    await expectNormal()
    expect(sync).not.toHaveBeenCalled()
  })

  it('does not consume the fresh sign-in flag if unmounted during the pull', async () => {
    markFreshSignIn()
    const pull = deferred()
    sync.mockImplementation(async () => {
      await pull.promise
      await db.profiles.put(completedRemote())
      return null
    })
    const view = render(wrap(routes()))
    await waitFor(() => expect(sync).toHaveBeenCalled())
    view.unmount()
    await act(async () => { pull.resolve() })
    await flush()
    expect(peekFreshSignIn()).toBe(true)
    expect(localStorage.getItem('goodstat-onboarded')).toBeNull()
  })
})

describe('AuthPage rerenders', () => {
  it('reuses the pending pull when the signed-in user object changes', async () => {
    markFreshSignIn()
    const pull = deferred()
    sync.mockImplementation(async () => {
      await pull.promise
      await db.profiles.put(profile())
      return null
    })
    const ui = (auth: AuthValue) => wrap(
      <MemoryRouter initialEntries={['/auth']}>
        <Routes>
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/" element={<div>Normal destination</div>} />
          <Route path="/onboarding" element={<div>Onboarding destination</div>} />
        </Routes>
      </MemoryRouter>,
      auth,
    )
    const view = render(ui(authValue()))
    await waitFor(() => expect(sync).toHaveBeenCalledTimes(1))
    view.rerender(ui(authValue()))
    await act(async () => { pull.resolve() })
    expect(await screen.findByText('Normal destination')).toBeInTheDocument()
    view.rerender(ui(authValue()))
    await flush()
    expect(sync).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Onboarding destination')).not.toBeInTheDocument()
  })

  it('keeps returning to a requested deep link', async () => {
    markFreshSignIn()
    render(wrap(
      <MemoryRouter initialEntries={[{ pathname: '/auth', state: { from: '/events' } }]}>
        <Routes>
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/events" element={<div>Events destination</div>} />
        </Routes>
      </MemoryRouter>,
    ))
    expect(await screen.findByText('Events destination')).toBeInTheDocument()
    expect(sync).not.toHaveBeenCalled()
  })
})
