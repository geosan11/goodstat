import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ShareCardSheet } from './ShareCardSheet'
import { db } from '../db/dexie'
import type { Game, GameEvent, GamePlayer } from '../lib/types'

const mockCtx = {
  fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'alphabetic',
  save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), closePath: vi.fn(),
  moveTo: vi.fn(), lineTo: vi.fn(), quadraticCurveTo: vi.fn(), arc: vi.fn(),
  fill: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn(),
  createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  measureText: vi.fn((t: string) => ({ width: t.length * 10 })),
  fillText: vi.fn(),
}

const game: Game = {
  id: 'game-sheet-1',
  created_by: 'statman-1',
  team_id: null,
  title: 'Rowe Park Run',
  court_name: 'Rowe Park Sports Centre, Yaba',
  venue_name: 'Rowe Park Sports Centre, Yaba',
  played_at: '2026-12-25T10:00:00.000Z',
  status: 'completed',
  home_score: 21,
  away_score: 18,
  home_label: 'Team A',
  away_label: 'Team B',
  created_at: '2026-12-25T10:00:00.000Z',
  updated_at: '2026-12-25T11:00:00.000Z',
}

const players: GamePlayer[] = [
  { id: 'gp-1', game_id: 'game-sheet-1', user_id: null, guest_name: 'Tunde', side: 'home', jersey_number: 1, created_at: '2026-12-25T10:00:00.000Z', updated_at: '2026-12-25T10:00:00.000Z' },
  { id: 'gp-2', game_id: 'game-sheet-1', user_id: null, guest_name: 'Emeka', side: 'away', jersey_number: 2, created_at: '2026-12-25T10:00:00.000Z', updated_at: '2026-12-25T10:00:00.000Z' },
]

const events: GameEvent[] = [
  { id: 'e-1', client_id: 'ce-1', game_id: 'game-sheet-1', game_player_id: 'gp-1', event_type: 'fg3_made', occurred_at: '2026-12-25T10:10:00.000Z', voided: false, recorded_by: 'statman-1', period: 1, created_at: '2026-12-25T10:10:00.000Z', updated_at: '2026-12-25T10:10:00.000Z' },
]

describe('ShareCardSheet', () => {
  beforeEach(async () => {
    vi.restoreAllMocks()
    await db.stat_claims.clear()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => cb(new Blob(['png'], { type: 'image/png' })))
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-png')
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true })
  })

  it('switches between Player Card and Game Recap, toggles theme, and downloads PNG', async () => {
    const user = userEvent.setup()
    render(
      <ShareCardSheet
        open
        onClose={vi.fn()}
        game={game}
        players={players}
        events={events}
        homeLabel="Team A"
        awayLabel="Team B"
        currentUserId="statman-1"
      />,
    )

    expect(screen.getByTestId('share-card-sheet')).toBeInTheDocument()
    const canvas = screen.getByTestId('share-card-canvas') as HTMLCanvasElement
    expect(canvas.width).toBe(1080)
    expect(canvas.height).toBe(1920)

    await user.click(screen.getByTestId('share-variant-recap'))
    expect(screen.getByTestId('share-variant-recap')).toHaveAttribute('aria-selected', 'true')

    await user.click(screen.getByTestId('share-theme-burgundy'))
    await user.click(screen.getByTestId('share-card-primary'))

    await waitFor(() => {
      expect(screen.getByTestId('share-card-status')).toHaveTextContent(/Saved 1080×1920 PNG/)
    })

    const waLink = screen.getByTestId('share-card-whatsapp')
    expect(waLink.getAttribute('href')).toContain('https://wa.me/?text=')
  })

  it('generates a persistent stat_claim link for the selected player inside the sheet', async () => {
    const user = userEvent.setup()
    render(
      <ShareCardSheet
        open
        onClose={vi.fn()}
        game={game}
        players={players}
        events={events}
        homeLabel="Team A"
        awayLabel="Team B"
        currentUserId="statman-1"
      />,
    )

    await user.click(screen.getByTestId('share-sheet-claim-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('share-sheet-claim-ready')).toBeInTheDocument()
    })

    const claims = await db.stat_claims.toArray()
    expect(claims).toHaveLength(1)
    expect(claims[0].player_name).toBe('Tunde')
    expect(claims[0].stats_snapshot.pts).toBe(3)
  })
})
