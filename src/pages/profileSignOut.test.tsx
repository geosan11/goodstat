import { useState, type ContextType } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import type { User } from '@supabase/supabase-js'
import { AuthContext } from '../auth/AuthProvider'
import { db } from '../db/dexie'
import { PlayerStatsPage } from './PlayerStatsPage'
import { ProfilePage } from './ProfilePage'

type AuthValue = NonNullable<ContextType<typeof AuthContext>>
const user = { id: 'me', email: 'player@example.com' } as unknown as User

beforeEach(async () => {
  await db.delete()
  await db.open()
  localStorage.clear()
  for (const [id, name] of [['me', 'Me Player'], ['other', 'Other Player']] as const) {
    await db.profiles.put({
      id, handle: null, display_name: name, position: null, height_cm: null, jersey_number: null,
      bio: null, avatar_url: null, plan_tier: 'free', subscription_status: 'free',
      paystack_customer_code: null, paystack_subscription_code: null, subscription_updated_at: null,
      created_at: '2026-12-01T10:00:00.000Z', updated_at: '2026-12-01T10:00:00.000Z', _dirty: 0,
    })
  }
})

function Location() {
  return <div data-testid="location">{useLocation().pathname}</div>
}

function open(path: string, signOut: () => Promise<void> = async () => {}, signedIn = true) {
  const spy = vi.fn(signOut)
  function Harness() {
    const [current, setCurrent] = useState<User | null>(signedIn ? user : null)
    const auth: AuthValue = {
      configured: true,
      loading: false,
      session: null,
      user: current,
      signInWithPassword: async () => null,
      signUpWithPassword: async () => null,
      sendMagicLink: async () => null,
      signInWithGoogle: async () => null,
      signOut: async () => {
        await spy()
        setCurrent(null)
      },
    }
    return (
      <AuthContext.Provider value={auth}>
        <MemoryRouter initialEntries={[path]}>
          <Location />
          <Routes>
            <Route path="/" element={<div>Signed out home</div>} />
            <Route path="/players" element={<PlayerStatsPage />} />
            <Route path="/players/:playerId" element={<PlayerStatsPage />} />
            <Route path="/profile" element={<ProfilePage />} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    )
  }
  render(<Harness />)
  return spy
}

describe('visible profile sign out', () => {
  for (const path of ['/players', '/players/' + encodeURIComponent('u:me')]) {
    it(`shows Sign out on the viewer's own profile at ${path} and returns home after signing out`, async () => {
      const spy = open(path)
      await screen.findByTestId('player-stats-page')
      const button = screen.getByRole('button', { name: 'Sign out' })
      expect(button.parentElement).toContainElement(screen.getByTestId('player-profile-action'))
      expect(button).toHaveClass('min-h-9')
      await userEvent.click(button)
      expect(await screen.findByText('Signed out home')).toBeInTheDocument()
      expect(spy).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('location')).toHaveTextContent('/')
      expect(screen.queryByTestId('player-stats-page')).not.toBeInTheDocument()
    })
  }

  it('does not show Sign out on someone else’s profile', async () => {
    open('/players/' + encodeURIComponent('u:other'))
    await screen.findByTestId('player-stats-page')
    expect(await screen.findByText('Standings')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
  })

  for (const path of ['/players', '/profile']) {
    it(`does not show Sign out when signed out at ${path}`, async () => {
      open(path, async () => {}, false)
      if (path === '/players') await screen.findByTestId('player-stats-page')
      else await screen.findByTestId('profile-header-actions')
      expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
    })
  }

  it('shows Sign out in the Edit Profile header and keeps the bottom Sign out with the email', async () => {
    const spy = open('/profile')
    const header = await screen.findByTestId('profile-header-actions')
    const top = within(header).getByRole('button', { name: 'Sign out' })
    expect(top).toHaveClass('min-h-9')
    const email = screen.getByText('player@example.com')
    expect(within(email.parentElement!).getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Sign out' })).toHaveLength(2)
    await userEvent.click(top)
    expect(await screen.findByText('Signed out home')).toBeInTheDocument()
    expect(spy).toHaveBeenCalledTimes(1)
  })

  for (const path of ['/players', '/profile']) {
    it(`disables Sign out while pending and prevents double clicks at ${path}`, async () => {
      let finish!: () => void
      const spy = open(path, () => new Promise<void>((resolve) => { finish = resolve }))
      if (path === '/players') await screen.findByTestId('player-stats-page')
      else await screen.findByTestId('profile-header-actions')
      const button = screen.getAllByRole('button', { name: 'Sign out' })[0]!
      fireEvent.click(button)
      fireEvent.click(button)
      expect(spy).toHaveBeenCalledTimes(1)
      expect(button).toBeDisabled()
      expect(screen.queryByText('Signed out home')).not.toBeInTheDocument()
      await act(async () => { finish() })
      expect(await screen.findByText('Signed out home')).toBeInTheDocument()
    })
  }
})
