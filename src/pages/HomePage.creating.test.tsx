import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

const control = vi.hoisted(() => ({
  create: null as null | (() => Promise<void>),
}))

vi.mock('../db/dexie', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db/dexie')>()
  return { ...actual, createGameLocal: vi.fn(actual.createGameLocal) }
})

vi.mock('../components/GameSetupModal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../components/GameSetupModal')>()
  return {
    ...actual,
    GameSetupModal: ({ onCreate }: { onCreate: (setup: never) => Promise<void> }) => {
      control.create = () => onCreate({
        target_score: 21, period_format: 'quarters', period_mode: 'points', period_duration_seconds: 300,
        home_label: 'Home', away_label: 'Away', players: [],
      } as never)
      return null
    },
  }
})

import { AuthProvider } from '../auth/AuthProvider'
import { GamesPage } from './GamesPage'
import { createGameLocal, db } from '../db/dexie'

beforeEach(async () => {
  await db.delete()
  await db.open()
  vi.mocked(createGameLocal).mockClear()
  control.create = null
})

async function openStartForm() {
  render(<AuthProvider><MemoryRouter initialEntries={['/games']}><GamesPage /></MemoryRouter></AuthProvider>)
  await userEvent.click(await screen.findByTestId('start-game-toggle'))
  return screen.findByRole('button', { name: 'Create game & open Quick-Log' })
}

describe('Home start-game progress', () => {
  it('shows Creating game… and disables the button while the write is pending, ignoring a second call', async () => {
    const button = await openStartForm()
    expect(button).toBeEnabled()

    let fail!: (e: Error) => void
    vi.mocked(createGameLocal).mockImplementationOnce(() => new Promise((_, reject) => { fail = reject }))

    let first!: Promise<void>
    await act(async () => {
      first = control.create!()
      first.catch(() => {})
      await control.create!()
    })

    const pending = await screen.findByRole('button', { name: 'Creating game…' })
    expect(pending).toBeDisabled()
    await waitFor(() => expect(createGameLocal).toHaveBeenCalledTimes(1))

    await act(async () => {
      fail(new Error('write failed'))
      await first.catch(() => {})
    })

    const restored = await screen.findByRole('button', { name: 'Create game & open Quick-Log' })
    expect(restored).toBeEnabled()

    await act(async () => { await control.create!() })
    expect(createGameLocal).toHaveBeenCalledTimes(2)
    expect(await db.games.count()).toBe(1)
  })
})
