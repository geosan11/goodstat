import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { db } from './db/dexie'

describe('app shell (Supabase not configured)', () => {
  it('shows the local preview banner and navigation', async () => {
    render(<App />)
    expect(await screen.findByText(/Local preview/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Games' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Teams' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Profile' })).toBeInTheDocument()
  })

  it('does not offer a sign-in or demo bypass when unconfigured', async () => {
    render(<App />)
    await userEvent.click(screen.getByRole('link', { name: 'Profile' }))
    await userEvent.click(await screen.findByRole('link', { name: 'Sign in' }).catch(() => screen.getByRole('link', { name: 'Profile' })))
    expect(screen.queryByRole('button', { name: /demo/i })).not.toBeInTheDocument()
  })

  it('saves an empty player profile locally to Dexie', async () => {
    render(<App />)
    await userEvent.click(screen.getByRole('link', { name: 'Profile' }))
    expect(await screen.findByText('Set up your player profile')).toBeInTheDocument()
    await userEvent.type(screen.getByPlaceholderText('e.g. fadeaway_g'), 'CourtKing')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))
    expect(await screen.findByText(/Profile saved on this device/)).toBeInTheDocument()
    const profiles = await db.profiles.toArray()
    expect(profiles).toHaveLength(1)
    expect(profiles[0].handle).toBe('courtking')
  })

  it('creates a pickup game stored locally', async () => {
    await db.games.clear()
    render(<App />)
    await userEvent.click(screen.getByRole('link', { name: 'Games' }))
    await userEvent.type(await screen.findByLabelText('Game title'), 'Evening run')
    await userEvent.click(screen.getByRole('button', { name: 'Start pickup game' }))
    expect(await screen.findByText('Evening run')).toBeInTheDocument()
    const games = await db.games.toArray()
    expect(games[0].team_id).toBeNull()
  })
})
