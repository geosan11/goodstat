import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from './App'
import { isSupabaseConfigured } from './lib/supabase'
import { createGameLocal, createTeamLocal, db } from './db/dexie'
import { chooseCustomOption } from './test/customSelect'
import { pickCourt } from './test/courtPicker'
import { signInForTest } from './test/signedIn'

beforeEach(async () => {
  await db.delete()
  await db.open()
  window.history.pushState({}, '', '/')
  localStorage.setItem('goodstat-onboarded', '1')
  signInForTest()
})

describe('app shell & Phase 2 flows (local preview)', () => {
  it('shows the local preview banner and navigation', async () => {
    render(<App />)
    // Only shown when this build has no Supabase env (a local .env may configure it).
    if (!isSupabaseConfigured) expect(await screen.findByText(/Local preview/)).toBeInTheDocument()
    else expect(screen.queryByText(/Local preview/)).not.toBeInTheDocument()
    // The auth gate confirms the cached session with the server before the app shell mounts.
    expect(await screen.findByRole('link', { name: 'Games' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Players' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Profile' })).toBeInTheDocument()
  })

  it('does not offer a demo bypass when unconfigured', async () => {
    render(<App />)
    await userEvent.click(await screen.findByRole('link', { name: 'Profile' }))
    expect(screen.queryByRole('button', { name: /demo/i })).not.toBeInTheDocument()
  })

  it('saves an empty player profile locally to Dexie', async () => {
    render(<App />)
    await userEvent.click(await screen.findByRole('link', { name: 'Profile' }))
    // ProfilePage shows the edit form when the profile is incomplete; type directly into it.
    await userEvent.type(screen.getByPlaceholderText('e.g. fadeaway_g'), 'CourtKing')
    await userEvent.click(screen.getByRole('button', { name: 'Save profile' }))
    // Signed in (mandatory auth gate): the local save lands in Dexie while the cloud push is attempted
    // (the status may stay "Saving…" in jsdom, where the network is unreachable), so assert the stored row.
    await waitFor(async () => expect(await db.profiles.count()).toBe(1))
    const profiles = await db.profiles.toArray()
    expect(profiles).toHaveLength(1)
    expect(profiles[0].handle).toBe('courtking')
  })

  it('creates a pickup game (team_id = null) or team game via optional team selector', async () => {
    const team = await createTeamLocal({ owner_id: 'u1', name: 'Lagos Hoopers' })
    render(<App />)
    await userEvent.click(await screen.findByRole('link', { name: 'Games' }))
    await userEvent.click(await screen.findByTestId('start-game-toggle'))
    await userEvent.type(await screen.findByLabelText('Game title'), 'Evening run')
    await pickCourt(userEvent.setup())
    await userEvent.click(screen.getByRole('button', { name: /Create game/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Next: Assign sides' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Open Quick-Log' }))
    expect(await screen.findByRole('heading', { name: 'Evening run' })).toBeInTheDocument()
    let games = await db.games.toArray()
    expect(games[0].team_id).toBeNull()

    // Go back and create a team game
    await userEvent.click(await screen.findByRole('link', { name: '← Games' }))
    await userEvent.click(await screen.findByTestId('start-game-toggle'))
    await chooseCustomOption(await screen.findByLabelText('Select team'), { value: team.id })
    await userEvent.type(screen.getByLabelText('Game title'), 'Team scrimmage')
    await pickCourt(userEvent.setup())
    await userEvent.click(screen.getByRole('button', { name: /Create game/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Next: Assign sides' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Open Quick-Log' }))
    expect(await screen.findByRole('heading', { name: 'Team scrimmage' })).toBeInTheDocument()
    games = await db.games.toArray()
    expect(games.some((g) => g.team_id === team.id)).toBe(true)
  })

  it('lets a free user create a 3rd and 4th game after 2 existing games', async () => {
    await createGameLocal({ created_by: 'u1', title: 'Test Game 1' })
    await createGameLocal({ created_by: 'u1', title: 'Test Game 2' })
    render(<App />)
    await userEvent.click(await screen.findByRole('link', { name: 'Games' }))
    expect(screen.queryByText('Free test game limit reached')).not.toBeInTheDocument()
    for (const title of ['Test Game 3', 'Test Game 4']) {
      await userEvent.click(await screen.findByTestId('start-game-toggle'))
      await userEvent.type(await screen.findByLabelText('Game title'), title)
      await pickCourt(userEvent.setup())
      await userEvent.click(screen.getByRole('button', { name: /Create game/ }))
      await userEvent.click(await screen.findByRole('button', { name: 'Next: Assign sides' }))
      await userEvent.click(await screen.findByRole('button', { name: 'Open Quick-Log' }))
      expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument()
      await userEvent.click(await screen.findByRole('link', { name: '← Games' }))
    }
    expect((await db.games.toArray()).length).toBe(4)
  })
})
