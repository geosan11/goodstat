import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

const signInWithOAuth = vi.fn()
vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: true,
  getSupabase: () => ({
    auth: {
      signInWithOAuth,
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    rpc: async () => ({ error: null }),
  }),
}))

import App from '../App'
import { db } from '../db/dexie'
import { googleProfileHints, readOAuthCallbackError, seedProfileFromIdentity } from '../lib/oauth'
import type { User } from '@supabase/supabase-js'

beforeEach(async () => {
  await db.delete()
  await db.open()
  signInWithOAuth.mockReset()
  signInWithOAuth.mockResolvedValue({ data: { provider: 'google', url: 'https://accounts.google.com' }, error: null })
  sessionStorage.clear()
  window.history.pushState({}, '', '/auth')
})

describe('Continue with Google', () => {
  for (const tab of ['Sign in', 'Sign up']) {
    it(`renders on the ${tab} view`, async () => {
      render(<App />)
      await screen.findAllByRole('button', { name: tab }); await userEvent.click(screen.getAllByRole('button', { name: tab })[0])
      expect(screen.getByRole('button', { name: /Continue with Google/ })).toBeEnabled()
      expect(screen.getByText('or')).toBeInTheDocument()
    })
  }

  it('starts Google OAuth with the app origin and account chooser', async () => {
    render(<App />)
    const btn = await screen.findByRole('button', { name: /Continue with Google/ })
    await userEvent.click(btn)
    await waitFor(() => expect(signInWithOAuth).toHaveBeenCalledTimes(1))
    expect(signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: { redirectTo: window.location.origin, queryParams: { prompt: 'select_account' } },
    })
    expect(await screen.findByRole('button', { name: /Redirecting to Google/ })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: /Redirecting to Google/ }))
    expect(signInWithOAuth).toHaveBeenCalledTimes(1)
  })

  it('shows a friendly message when the Google provider is not enabled', async () => {
    signInWithOAuth.mockResolvedValue({ data: {}, error: { message: 'Unsupported provider: provider is not enabled' } })
    render(<App />)
    await userEvent.click(await screen.findByRole('button', { name: /Continue with Google/ }))
    expect(await screen.findByRole('alert')).toHaveTextContent(/Google sign-in is not switched on/)
    expect(screen.getByRole('button', { name: /Continue with Google/ })).toBeEnabled()
  })

  it('handles an OAuth error returned in the URL query and cleans it', async () => {
    window.history.pushState({}, '', '/auth?error=access_denied&error_description=User+cancelled')
    render(<App />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/cancelled/)
    await waitFor(() => expect(window.location.search).toBe(''))
  })

  it('handles an OAuth error returned to the home route in the hash', async () => {
    window.history.pushState({}, '', '/#error=server_error&error_description=Unsupported+provider:+provider+is+not+enabled')
    render(<App />)
    expect(await screen.findByRole('alert')).toHaveTextContent(/not switched on/)
    await waitFor(() => expect(window.location.pathname).toBe('/auth'))
    expect(window.location.hash).toBe('')
  })
})

describe('OAuth helpers', () => {
  it('reads errors from query or hash only', () => {
    expect(readOAuthCallbackError('https://x.test/?code=abc')).toBeNull()
    expect(readOAuthCallbackError('https://x.test/#access_token=abc')).toBeNull()
    expect(readOAuthCallbackError('https://x.test/#error=access_denied')?.error).toBe('access_denied')
  })

  it('extracts Google name and avatar', () => {
    expect(googleProfileHints({ user_metadata: { full_name: 'Ada Baller', avatar_url: 'https://lh3.googleusercontent.com/a' } }))
      .toEqual({ display_name: 'Ada Baller', avatar_url: 'https://lh3.googleusercontent.com/a' })
  })

  it('seeds empty profile fields but never overwrites existing ones', async () => {
    const u = { id: 'g1', user_metadata: { full_name: 'Ada Baller', picture: 'https://lh3.googleusercontent.com/a' } } as unknown as User
    expect(await seedProfileFromIdentity(u)).toBe(true)
    expect((await db.profiles.get('g1'))?.display_name).toBe('Ada Baller')
    await db.profiles.update('g1', { display_name: 'My Name', _dirty: 0 })
    await seedProfileFromIdentity({ ...u, user_metadata: { full_name: 'Other' } } as User)
    expect((await db.profiles.get('g1'))?.display_name).toBe('My Name')
  })
})
