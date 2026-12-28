import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import App from './App'
import { db } from './db/dexie'
import { signInForTest, signOutForTest } from './test/signedIn'

/** Anything Layout renders: header, desktop nav, floating dock, main shell. */
function layoutMounted() {
  return Boolean(
    document.querySelector('.app-header') ||
    document.querySelector('[data-testid="app-main"]') ||
    document.querySelector('[data-testid="floating-dock"]') ||
    document.querySelector('[data-testid="desktop-nav"]') ||
    screen.queryByRole('link', { name: 'goodStat home' }),
  )
}

describe('auth-first routing: Layout never mounts before auth resolves or for signed-out visitors', () => {
  beforeEach(async () => {
    await db.delete()
    await db.open()
    sessionStorage.clear()
  })

  it('shows only the full-screen loader on first paint of /, with no Layout', () => {
    signOutForTest()
    window.history.pushState({}, '', '/')
    render(<App />)
    expect(screen.getByTestId('auth-loading')).toBeInTheDocument()
    expect(layoutMounted()).toBe(false)
  })

  it('shows only the full-screen loader on first paint even when a cached session exists', () => {
    signInForTest()
    window.history.pushState({}, '', '/')
    render(<App />)
    expect(screen.getByTestId('auth-loading')).toBeInTheDocument()
    expect(layoutMounted()).toBe(false)
  })

  it('lands a signed-out visitor on /auth without ever mounting Layout', async () => {
    signOutForTest()
    for (const path of ['/', '/events', '/onboarding', '/profile']) {
      window.history.pushState({}, '', path)
      const { unmount } = render(<App />)
      expect(layoutMounted()).toBe(false)
      expect(await screen.findByRole('heading', { name: 'Know your stats.' })).toBeInTheDocument()
      await waitFor(() => expect(window.location.pathname).toBe('/auth'))
      expect(layoutMounted()).toBe(false)
      unmount()
    }
  })

  it('renders /auth and /privacy outside Layout', async () => {
    signOutForTest()
    window.history.pushState({}, '', '/auth')
    const first = render(<App />)
    expect(await screen.findByRole('heading', { name: 'Know your stats.' })).toBeInTheDocument()
    expect(layoutMounted()).toBe(false)
    first.unmount()

    window.history.pushState({}, '', '/privacy')
    render(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeInTheDocument()
    expect(layoutMounted()).toBe(false)
  })

  it('mounts Layout for a server-confirmed signed-in user, with /onboarding inside the gate', async () => {
    signInForTest()
    window.history.pushState({}, '', '/onboarding')
    render(<App />)
    await waitFor(() => expect(layoutMounted()).toBe(true))
    expect(window.location.pathname).toBe('/onboarding')
    expect(await screen.findByTestId('onboarding-page')).toBeInTheDocument()
  })
})
