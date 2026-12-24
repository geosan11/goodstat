import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { isSupabaseConfigured } from './lib/supabase'
import { createGameLocal, createTeamLocal, db } from './db/dexie'

beforeEach(async () => {
  await db.delete()
  await db.open()
  window.history.pushState({}, '', '/')
})

describe('app shell & Phase 2 flows (local preview)', () => {
  it('shows the local preview banner and navigation', async () => {
    render(<App />)
    // Only shown when this build has no Supabase env (a local .env may configure it).
    if (!isSupabaseConfigured) expect(await screen.findByText(/Local preview/)).toBeInTheDocument()
    else expect(screen.queryByText(/Local preview/)).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Games' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Teams' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Profile' })).toBeInTheDocument()
  })

  it('does not offer a demo bypass when unconfigured', async () => {
    render(<App />)
    await userEvent.click(screen.getByRole('link', { name: 'Profile' }))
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

  it('creates a pickup game (team_id = null) or team game via optional team selector', async () => {
    const team = await createTeamLocal({ owner_id: 'u1', name: 'Lagos Hoopers' })
    render(<App />)
    await userEvent.type(await screen.findByLabelText('Game title'), 'Evening run')
    await userEvent.click(screen.getByRole('button', { name: /Create game/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Next: Assign sides' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Open Quick-Log' }))
    expect(await screen.findByRole('heading', { name: 'Evening run' })).toBeInTheDocument()
    let games = await db.games.toArray()
    expect(games[0].team_id).toBeNull()

    // Go back and create a team game
    await userEvent.click(await screen.findByRole('link', { name: '← Games' }))
    await userEvent.selectOptions(await screen.findByLabelText('Select team'), team.id)
    await userEvent.type(screen.getByLabelText('Game title'), 'Team scrimmage')
    await userEvent.click(screen.getByRole('button', { name: /Create game/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Next: Assign sides' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Open Quick-Log' }))
    expect(await screen.findByRole('heading', { name: 'Team scrimmage' })).toBeInTheDocument()
    games = await db.games.toArray()
    expect(games.some((g) => g.team_id === team.id)).toBe(true)
  })

  it('enforces the Free-tier 2-game limit and shows Upgrade to Pro card', async () => {
    await createGameLocal({ created_by: 'u1', title: 'Test Game 1' })
    await createGameLocal({ created_by: 'u1', title: 'Test Game 2' })
    render(<App />)
    expect(await screen.findByText('Free test game limit reached')).toBeInTheDocument()
    expect(screen.getByTestId('upgrade-card')).toBeInTheDocument()
  })
})
