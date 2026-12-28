import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GameSetupModal, type GameSetupResult } from '../components/GameSetupModal'
import { ScrimmageBadge } from '../components/ScrimmageBadge'
import {
  addGamePlayerLocal, createGameLocal, db, defaultOnCourtForSide, switchPlayerSideLocal,
} from '../db/dexie'
import { pullIncremental, pushQueue, type Remote } from './sync'
import {
  defaultCourtLayoutFor, gameCourtLayout, gameSideSize, scrimmageBadge, validateSideRoster,
} from './scrimmage'
import type { SyncTable } from './types'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

function renderSetup(onCreate = vi.fn(async (_r: GameSetupResult) => {})) {
  render(
    <GameSetupModal open teamId={null} teamName={null} signedInUserId={null} accountName={null} onCancel={() => {}} onCreate={onCreate} />,
  )
  return onCreate
}

async function addPlayers(user: ReturnType<typeof userEvent.setup>, names: string[]) {
  for (const n of names) {
    await user.type(screen.getByLabelText('Add player name'), n)
    await user.click(screen.getByRole('button', { name: '+ Add' }))
  }
}

describe('scrimmage format helpers', () => {
  it('defaults legacy games to 5v5 full court', () => {
    expect(gameSideSize({})).toBe(5)
    expect(gameSideSize(null)).toBe(5)
    expect(gameSideSize({ side_size: 7 })).toBe(5)
    expect(gameCourtLayout({})).toBe('full')
    expect(scrimmageBadge({})).toBe('5v5 · Full-court')
    expect(scrimmageBadge({ side_size: 3, court_layout: 'half' })).toBe('3v3 · Half-court')
    expect(defaultCourtLayoutFor(5)).toBe('full')
    expect(defaultCourtLayoutFor(3)).toBe('half')
  })

  it('validates rosters against the chosen side size', () => {
    const side = (home: number, away: number) => [
      ...Array.from({ length: home }, () => ({ side: 'home' as const })),
      ...Array.from({ length: away }, () => ({ side: 'away' as const })),
    ]
    expect(validateSideRoster(side(3, 3), 3)).toBeNull()
    expect(validateSideRoster(side(3, 2), 3)).toMatch(/3v3 needs at least 3 players on each side/)
    expect(validateSideRoster(side(1, 1), 1)).toBeNull()
    expect(validateSideRoster(side(2, 1), 2)).toMatch(/2v2/)
    expect(validateSideRoster(side(4, 4), 4)).toBeNull()
    expect(validateSideRoster(side(4, 3), 4)).toMatch(/4v4/)
    // 5v5 keeps existing behaviour: no minimum.
    expect(validateSideRoster(side(1, 0), 5)).toBeNull()
    expect(validateSideRoster([], 3)).toBeNull()
  })
})

describe('scrimmage formats in game setup', () => {
  it('defaults to 5v5 full court and offers 1v1-5v5 plus half/full court', async () => {
    const user = userEvent.setup()
    renderSetup()
    expect(screen.getByTestId('setup-format-5')).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('setup-court-full')).toHaveAttribute('aria-checked', 'true')
    for (const n of [1, 2, 3, 4, 5]) expect(screen.getByTestId('setup-format-' + n)).toHaveTextContent(n + 'v' + n)

    await user.click(screen.getByTestId('setup-format-3'))
    expect(screen.getByTestId('setup-format-3')).toHaveAttribute('aria-checked', 'true')
    // Sensible default: half court for 3v3 until overridden.
    expect(screen.getByTestId('setup-court-half')).toHaveAttribute('aria-checked', 'true')
    await user.click(screen.getByTestId('setup-court-full'))
    expect(screen.getByTestId('setup-court-full')).toHaveAttribute('aria-checked', 'true')
    await user.click(screen.getByTestId('setup-format-1'))
    // Explicit choice is kept when switching formats.
    expect(screen.getByTestId('setup-court-full')).toHaveAttribute('aria-checked', 'true')
    await user.click(screen.getByTestId('setup-court-half'))
    await user.click(screen.getByTestId('setup-format-5'))
    expect(screen.getByTestId('setup-court-half')).toHaveAttribute('aria-checked', 'true')
  })

  it('passes the chosen format to game creation', async () => {
    const user = userEvent.setup()
    const onCreate = renderSetup()
    await user.click(screen.getByTestId('setup-format-2'))
    await user.click(screen.getByRole('button', { name: 'Next: Assign sides' }))
    await user.click(screen.getByRole('button', { name: 'Open Quick-Log' }))
    expect(onCreate).toHaveBeenCalledTimes(1)
    expect(onCreate.mock.calls[0]![0]).toMatchObject({ side_size: 2, court_layout: 'half' })
  })

  it('blocks 3v3 with only 2 players on a side and allows 3 per side', async () => {
    const user = userEvent.setup()
    const onCreate = renderSetup()
    await user.click(screen.getByTestId('setup-format-3'))
    await addPlayers(user, ['A1', 'B1', 'A2', 'B2'])
    await user.click(screen.getByRole('button', { name: 'Next: Assign sides' }))
    expect(screen.getByTestId('setup-roster-error')).toHaveTextContent('3v3 needs at least 3 players')
    expect(screen.getByRole('button', { name: 'Open Quick-Log' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Open Quick-Log' }))
    expect(onCreate).not.toHaveBeenCalled()
  })

  it('creates a 3v3 game with 3 per side', async () => {
    const user = userEvent.setup()
    const onCreate = renderSetup()
    await user.click(screen.getByTestId('setup-format-3'))
    await addPlayers(user, ['A1', 'B1', 'A2', 'B2', 'A3', 'B3'])
    await user.click(screen.getByRole('button', { name: 'Next: Assign sides' }))
    expect(screen.queryByTestId('setup-roster-error')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Open Quick-Log' }))
    expect(onCreate.mock.calls[0]![0]).toMatchObject({ side_size: 3, court_layout: 'half' })
  })

  it('allows a 1v1 game with 1 per side', async () => {
    const user = userEvent.setup()
    const onCreate = renderSetup()
    await user.click(screen.getByTestId('setup-format-1'))
    await addPlayers(user, ['A1', 'B1'])
    await user.click(screen.getByRole('button', { name: 'Next: Assign sides' }))
    await user.click(screen.getByRole('button', { name: 'Open Quick-Log' }))
    expect(onCreate.mock.calls[0]![0]).toMatchObject({ side_size: 1 })
  })

  it('keeps the default 5v5 flow working with a small roster', async () => {
    const user = userEvent.setup()
    const onCreate = renderSetup()
    await addPlayers(user, ['A1', 'B1'])
    await user.click(screen.getByRole('button', { name: 'Next: Assign sides' }))
    const open = screen.getByRole('button', { name: 'Open Quick-Log' })
    expect(open).not.toBeDisabled()
    await user.click(open)
    expect(onCreate.mock.calls[0]![0]).toMatchObject({ side_size: 5, court_layout: 'full' })
  })
})

describe('scrimmage lineup caps and badges', () => {
  it('stores the format on new games and defaults legacy games', async () => {
    const g = await createGameLocal({ created_by: 'me', side_size: 3, court_layout: 'half' })
    expect(g.side_size).toBe(3)
    expect(g.court_layout).toBe('half')
    const legacy = await createGameLocal({ created_by: 'me' })
    expect(legacy.side_size).toBe(5)
    expect(legacy.court_layout).toBe('full')
  })

  it('caps on-court players at the side size for latecomers and side switches', async () => {
    const g = await createGameLocal({ created_by: 'me', side_size: 2, court_layout: 'half' })
    await addGamePlayerLocal({ game_id: g.id, guest_name: 'H1', side: 'home', on_court: true })
    await addGamePlayerLocal({ game_id: g.id, guest_name: 'H2', side: 'home', on_court: true })
    expect(await defaultOnCourtForSide(g.id, 'home')).toBe(false)
    expect(await defaultOnCourtForSide(g.id, 'away')).toBe(true)
    const a1 = await addGamePlayerLocal({ game_id: g.id, guest_name: 'A1', side: 'away', on_court: true })
    await addGamePlayerLocal({ game_id: g.id, guest_name: 'A2', side: 'away', on_court: true })
    const moved = await switchPlayerSideLocal(g.id, a1.id)
    expect(moved?.to).toBe('home')
    expect(moved?.onCourt).toBe(false)

    const five = await createGameLocal({ created_by: 'me' })
    for (const n of ['1', '2', '3', '4']) await addGamePlayerLocal({ game_id: five.id, guest_name: 'P' + n, side: 'home', on_court: true })
    expect(await defaultOnCourtForSide(five.id, 'home')).toBe(true)
  })

  it('shows the format badge only for non-default scrimmages', () => {
    const { rerender } = render(<ScrimmageBadge game={{}} />)
    expect(screen.queryByTestId('scrimmage-badge')).not.toBeInTheDocument()
    rerender(<ScrimmageBadge game={{ side_size: 4, court_layout: 'half' }} />)
    expect(screen.getByTestId('scrimmage-badge')).toHaveTextContent('4v4 · Half-court')
  })
})

describe('scrimmage sync safety', () => {
  it('strips side_size and court_layout from queued uploads', async () => {
    await createGameLocal({ created_by: 'me', side_size: 3, court_layout: 'half' })
    const queued = (await db.sync_queue.toArray()).filter((q) => q.table === 'games')
    expect(queued.length).toBeGreaterThan(0)
    for (const q of queued) {
      expect(q.payload).not.toHaveProperty('side_size')
      expect(q.payload).not.toHaveProperty('court_layout')
    }
    const uploaded: Record<string, unknown>[] = []
    const remote: Remote = {
      async upsert(table: SyncTable, rows) { if (table === 'games') uploaded.push(...rows) },
      async rpc() {}, async remove() {}, async pull() { return [] },
    }
    await pushQueue(remote)
    for (const row of uploaded) {
      expect(row).not.toHaveProperty('side_size')
      expect(row).not.toHaveProperty('court_layout')
    }
  })

  it('keeps the local format when a pulled cloud row lacks the columns', async () => {
    const g = await createGameLocal({ created_by: 'me', side_size: 3, court_layout: 'half' })
    await db.sync_queue.clear()
    await db.games.update(g.id, { _dirty: 0 })
    const stored = { ...(await db.games.get(g.id))! } as Record<string, unknown>
    delete stored._dirty
    delete stored.side_size
    delete stored.court_layout
    const row = { ...stored, updated_at: '2099-01-01T00:00:00.000Z' }
    const remote: Remote = {
      async upsert() {}, async rpc() {}, async remove() {},
      async pull(table, since) { return table === 'games' && String(row.updated_at) > since ? [row] : [] },
    }
    await pullIncremental(remote)
    const after = await db.games.get(g.id)
    expect(after?.side_size).toBe(3)
    expect(after?.court_layout).toBe('half')
  })
})
