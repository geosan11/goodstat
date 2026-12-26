import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { ClaimStatsPage } from './ClaimStatsPage'
import { AuthProvider } from '../auth/AuthProvider'
import { db } from '../db/dexie'
import {
  buildClaimUrl,
  buildClaimWhatsAppMessage,
  createGameStatClaim,
  decodeClaimPayload,
  encodeClaimPayload,
} from '../lib/statClaims'
import type { Game, GameEvent, GamePlayer, StatClaim } from '../lib/types'

const mockCtx = {
  fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'alphabetic',
  save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), closePath: vi.fn(),
  moveTo: vi.fn(), lineTo: vi.fn(), quadraticCurveTo: vi.fn(), arc: vi.fn(),
  fill: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn(),
  createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  measureText: vi.fn((t: string) => ({ width: t.length * 10 })),
  fillText: vi.fn(),
}

const sampleGame: Game = {
  id: 'g-claim-1',
  created_by: 'statman-u1',
  team_id: null,
  title: 'Rowe Park Saturday Run',
  court_name: 'Rowe Park Sports Centre, Yaba',
  venue_name: 'Rowe Park Sports Centre, Yaba',
  played_at: '2026-12-25T09:00:00.000Z',
  status: 'completed',
  home_score: 21,
  away_score: 18,
  home_label: 'Mainland',
  away_label: 'Island',
  created_at: '2026-12-25T09:00:00.000Z',
  updated_at: '2026-12-25T10:00:00.000Z',
}

const samplePlayers: GamePlayer[] = [
  { id: 'gp-claim-1', game_id: 'g-claim-1', user_id: null, guest_name: 'Tunde Balogun', side: 'home', jersey_number: 1, created_at: '2026-12-25T09:00:00.000Z', updated_at: '2026-12-25T09:00:00.000Z' },
]

const sampleEvents: GameEvent[] = [
  { id: 'ev-1', client_id: 'c-ev-1', game_id: 'g-claim-1', game_player_id: 'gp-claim-1', event_type: 'fg3_made', occurred_at: '2026-12-25T09:10:00.000Z', voided: false, recorded_by: 'statman-u1', period: 1, created_at: '2026-12-25T09:10:00.000Z', updated_at: '2026-12-25T09:10:00.000Z' },
  { id: 'ev-2', client_id: 'c-ev-2', game_id: 'g-claim-1', game_player_id: 'gp-claim-1', event_type: 'fg2_made', occurred_at: '2026-12-25T09:12:00.000Z', voided: false, recorded_by: 'statman-u1', period: 1, created_at: '2026-12-25T09:12:00.000Z', updated_at: '2026-12-25T09:12:00.000Z' },
  { id: 'ev-3', client_id: 'c-ev-3', game_id: 'g-claim-1', game_player_id: 'gp-claim-1', event_type: 'reb_def', occurred_at: '2026-12-25T09:15:00.000Z', voided: false, recorded_by: 'statman-u1', period: 1, created_at: '2026-12-25T09:15:00.000Z', updated_at: '2026-12-25T09:15:00.000Z' },
  { id: 'ev-4', client_id: 'c-ev-4', game_id: 'g-claim-1', game_player_id: 'gp-claim-1', event_type: 'ast', occurred_at: '2026-12-25T09:16:00.000Z', voided: false, recorded_by: 'statman-u1', period: 1, created_at: '2026-12-25T09:16:00.000Z', updated_at: '2026-12-25T09:16:00.000Z' },
]

function renderClaimRoute(initialEntry: string) {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/claim/:token" element={<ClaimStatsPage />} />
          <Route path="/players" element={<div data-testid="players-page-stub">Players</div>} />
          <Route path="/" element={<div data-testid="home-stub">Home</div>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>,
  )
}

describe('Bench Statman Claim Your Stats loop', () => {
  beforeEach(async () => {
    vi.restoreAllMocks()
    await db.stat_claims.clear()
    await db.games.clear()
    await db.game_players.clear()
    await db.game_events.clear()
    await db.profiles.clear()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(mockCtx as unknown as CanvasRenderingContext2D)
  })

  it('encodes & decodes offline URL claim payloads safely and rejects tampered payloads', async () => {
    const claim = await createGameStatClaim({
      game: sampleGame,
      player: samplePlayers[0],
      players: samplePlayers,
      events: sampleEvents,
      homeLabel: 'Mainland',
      awayLabel: 'Island',
      createdBy: 'statman-u1',
    })
    // Re-calling for the same game+player reuses the existing unclaimed token (idempotent)
    const claim2 = await createGameStatClaim({
      game: sampleGame,
      player: samplePlayers[0],
      players: samplePlayers,
      events: sampleEvents,
      homeLabel: 'Mainland',
      awayLabel: 'Island',
      createdBy: 'statman-u1',
    })
    expect(claim2.token).toBe(claim.token)

    const encoded = encodeClaimPayload(claim)
    const decoded = decodeClaimPayload(encoded)
    expect(decoded).not.toBeNull()
    expect(decoded!.player_name).toBe('Tunde Balogun')
    expect(decoded!.stats_snapshot.pts).toBe(5)
    expect(decoded!.stats_snapshot.is_mvp).toBe(true)

    expect(decodeClaimPayload('!!!not-valid-base64!!!')).toBeNull()

    const url = buildClaimUrl(claim, 'https://goodstat.netlify.app')
    expect(url).toContain('/claim/' + claim.token + '?p=')
    const msg = buildClaimWhatsAppMessage(claim, url)
    expect(msg).toContain('You dropped 5 PTS, 1 REB, 1 AST at Rowe Park Sports Centre, Yaba')
  })

  it('renders offline ?p= receipt, claims stats into player profile & Dexie, and opens Share Card sheet', async () => {
    const user = userEvent.setup()
    const claim = await createGameStatClaim({
      game: sampleGame,
      player: samplePlayers[0],
      players: samplePlayers,
      events: sampleEvents,
      homeLabel: 'Mainland',
      awayLabel: 'Island',
      createdBy: 'statman-u1',
    })
    const encoded = encodeClaimPayload(claim)
    // Simulate opening on a brand-new phone with empty Dexie
    await db.stat_claims.clear()

    renderClaimRoute('/claim/' + claim.token + '?p=' + encoded)

    await waitFor(() => {
      expect(screen.getByTestId('claim-stats-page')).toBeInTheDocument()
    })
    expect(screen.getByTestId('claim-player-name')).toHaveTextContent('Tunde Balogun')
    expect(screen.getByTestId('claim-hero-pts')).toHaveTextContent('5')
    expect(screen.getByTestId('claim-final-score')).toHaveTextContent('21 – 18')
    expect(screen.getByTestId('claim-mvp-badge')).toHaveTextContent('GAME MVP')

    await user.type(screen.getByTestId('claim-input-handle'), 'tunde_buckets')
    await user.click(screen.getByTestId('claim-pos-PG'))
    await user.click(screen.getByTestId('claim-submit-btn'))

    await waitFor(() => {
      expect(screen.getByTestId('claim-success-panel')).toBeInTheDocument()
    })

    // Verify Dexie profile + imported game + events + claimed token
    const profiles = await db.profiles.toArray()
    expect(profiles.some((p) => p.handle === 'tunde_buckets' && p.position === 'PG')).toBe(true)
    const importedGames = await db.games.toArray()
    expect(importedGames).toHaveLength(1)
    const importedEvents = await db.game_events.toArray()
    expect(importedEvents.length).toBeGreaterThanOrEqual(4)
    const storedClaim = await db.stat_claims.where('token').equals(claim.token).first()
    expect(storedClaim?.claimed_at).not.toBeNull()

    // Open 9:16 Story Card right from the success screen
    await user.click(screen.getByTestId('claim-share-story-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('share-card-sheet')).toBeInTheDocument()
    })
  })

  it('handles already-claimed tokens gracefully without allowing double-claim', async () => {
    const alreadyClaimed: StatClaim = {
      id: 'sc-done',
      token: 'AlreadyClaimedToken99',
      game_id: 'g-claim-1',
      player_id: 'gp-claim-1',
      player_name: 'Tunde Balogun',
      court_name: 'Rowe Park Sports Centre, Yaba',
      game_title: 'Rowe Park Run',
      game_date: '2026-12-25T09:00:00.000Z',
      stats_snapshot: {
        pts: 18, reb: 6, ast: 4, stl: 2, blk: 1, tov: 1, pf: 2,
        fgm: 7, fga: 12, tpm: 2, tpa: 4, ftm: 2, fta: 2,
        side: 'home', home_score: 21, away_score: 18,
        home_label: 'Mainland', away_label: 'Island',
        position: 'PG', jersey_number: 1, is_mvp: true,
      },
      created_by: 'statman-u1',
      claimed_by_user_id: 'someone-else-user-id',
      claimed_player_id: 'gp-claim-1',
      claimed_at: '2026-12-25T10:30:00.000Z',
      created_at: '2026-12-25T09:00:00.000Z',
      updated_at: '2026-12-25T10:30:00.000Z',
    }
    await db.stat_claims.put({ ...alreadyClaimed, _dirty: 0 })

    renderClaimRoute('/claim/' + alreadyClaimed.token)

    await waitFor(() => {
      expect(screen.getByTestId('claim-already-claimed')).toBeInTheDocument()
    })
    expect(screen.queryByTestId('claim-form')).not.toBeInTheDocument()
  })

  it('shows not-found state for an unknown token with no payload', async () => {
    renderClaimRoute('/claim/unknown_token_xyz')
    await waitFor(() => {
      expect(screen.getByTestId('claim-stats-not-found')).toBeInTheDocument()
    })
  })

  it('preserves OR/DF rebound split in claim snapshot payload and displays it on the receipt', async () => {
    const eventsWithOrDf = [
      ...sampleEvents,
      { ...sampleEvents[2], id: 'ev-or-1', client_id: 'c-ev-or-1', event_type: 'reb_off' as const },
      { ...sampleEvents[2], id: 'ev-or-2', client_id: 'c-ev-or-2', event_type: 'reb_off' as const },
    ]
    const claim = await createGameStatClaim({
      game: sampleGame,
      player: samplePlayers[0],
      players: samplePlayers,
      events: eventsWithOrDf,
      homeLabel: 'Mainland',
      awayLabel: 'Island',
      createdBy: 'statman-u1',
    })
    expect(claim.stats_snapshot.oreb).toBe(2)
    expect(claim.stats_snapshot.dreb).toBe(1)
    expect(claim.stats_snapshot.reb).toBe(3)

    const encoded = encodeClaimPayload(claim)
    const decoded = decodeClaimPayload(encoded)!
    expect(decoded.stats_snapshot.oreb).toBe(2)
    expect(decoded.stats_snapshot.dreb).toBe(1)

    await db.stat_claims.clear()
    renderClaimRoute('/claim/' + claim.token + '?p=' + encoded)
    await waitFor(() => {
      expect(screen.getByTestId('claim-stat-grid')).toHaveTextContent('2 OR · 1 DF')
    })
  })
})
