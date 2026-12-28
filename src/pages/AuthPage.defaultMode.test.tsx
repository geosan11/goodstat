import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: true,
  getSupabase: () => ({
    auth: {
      getSession: async () => ({ data: { session: null } }),
      getUser: async () => ({ data: { user: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    rpc: async () => ({ error: null }),
  }),
}))

import App from '../App'
import { db } from '../db/dexie'

beforeEach(async () => {
  await db.delete()
  await db.open()
  sessionStorage.clear()
  window.history.pushState({}, '', '/auth')
})

describe('/auth default mode', () => {
  it('opens on Create account (sign up) by default for new visitors', async () => {
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Create account' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Sign in' })).toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'new-password')
  })

  it('lets returning users switch to Sign in', async () => {
    render(<App />)
    await screen.findByRole('button', { name: 'Create account' })
    const signInTabs = screen.getAllByRole('button', { name: 'Sign in' })
    await userEvent.click(signInTabs[0])
    expect(document.querySelector('button[type="submit"]')).toHaveTextContent(/^Sign in$/)
    expect(screen.queryByRole('button', { name: 'Create account' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toHaveAttribute('autocomplete', 'current-password')
  })

  it('still offers the magic link option', async () => {
    render(<App />)
    await screen.findByRole('button', { name: 'Create account' })
    await userEvent.click(screen.getByRole('button', { name: 'Magic link' }))
    expect(screen.getByRole('button', { name: 'Send magic link' })).toBeInTheDocument()
  })
})
