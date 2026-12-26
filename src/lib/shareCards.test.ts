import { describe, expect, it, vi, beforeEach } from 'vitest'
import {
  buildGameRecapInput,
  buildPlayerCardInput,
  buildShareCaption,
  buildWhatsAppShareUrl,
  formatShareDate,
  canvasToPngBlob,
  canvasToPngFile,
  computeGameMvpId,
  renderGameRecapShareCard,
  renderPlayerShareCard,
  SHARE_CARD_HEIGHT,
  SHARE_CARD_WIDTH,
  shareOrDownloadCard,
} from './shareCards'
import { boxScores } from './stats'
import type { Game, GameEvent, GamePlayer } from './types'

function makeMockCtx() {
  const texts: string[] = []
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    measureText: vi.fn((t: string) => ({ width: t.length * 14 })),
    fillText: vi.fn((t: string) => { texts.push(t) }),
  }
  return { ctx, texts }
}

const sampleGame: Game = {
  id: 'g-1',
  created_by: 'u-statman',
  team_id: null,
  title: 'Saturday Run',
  court_name: 'Rowe Park Sports Centre, Yaba',
  venue_name: 'Rowe Park Sports Centre, Yaba',
  played_at: '2026-12-25T10:00:00.000Z',
  status: 'completed',
  home_score: 21,
  away_score: 18,
  home_label: 'Mainland',
  away_label: 'Island',
  is_competition: false,
  created_at: '2026-12-25T10:00:00.000Z',
  updated_at: '2026-12-25T11:00:00.000Z',
}

const samplePlayers: GamePlayer[] = [
  { id: 'p-1', game_id: 'g-1', user_id: null, guest_name: 'Tunde Balogun', side: 'home', jersey_number: 1, created_at: '2026-12-25T10:00:00.000Z', updated_at: '2026-12-25T10:00:00.000Z' },
  { id: 'p-2', game_id: 'g-1', user_id: null, guest_name: 'Chidi Okafor', side: 'away', jersey_number: 3, created_at: '2026-12-25T10:00:00.000Z', updated_at: '2026-12-25T10:00:00.000Z' },
]

function ev(id: string, playerId: string, type: GameEvent['event_type']): GameEvent {
  return {
    id,
    client_id: 'c-' + id,
    game_id: 'g-1',
    game_player_id: playerId,
    event_type: type,
    occurred_at: '2026-12-25T10:15:00.000Z',
    voided: false,
    recorded_by: 'u-statman',
    period: 1,
    created_at: '2026-12-25T10:15:00.000Z',
    updated_at: '2026-12-25T10:15:00.000Z',
  }
}

const sampleEvents: GameEvent[] = [
  ev('1', 'p-1', 'fg3_made'),
  ev('2', 'p-1', 'fg3_made'),
  ev('3', 'p-1', 'fg2_made'),
  ev('4', 'p-1', 'reb_def'),
  ev('5', 'p-1', 'ast'),
  ev('6', 'p-1', 'stl'),
  ev('7', 'p-2', 'fg2_made'),
  ev('8', 'p-2', 'reb_off'),
]

describe('shareCards canvas renderer & helpers', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('detects Game MVP by composite impact and returns null when no stats logged', () => {
    const boxes = boxScores(sampleEvents, ['p-1', 'p-2'])
    expect(computeGameMvpId(samplePlayers, boxes)).toBe('p-1')

    const emptyBoxes = boxScores([], ['p-1', 'p-2'])
    expect(computeGameMvpId(samplePlayers, emptyBoxes)).toBeNull()
  })

  it('renders 1080x1920 Player Card with MVP badge, stats, court, and footer', () => {
    const canvas = document.createElement('canvas')
    const { ctx, texts } = makeMockCtx()
    vi.spyOn(canvas, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)

    const input = buildPlayerCardInput({
      game: sampleGame,
      player: samplePlayers[0],
      players: samplePlayers,
      events: sampleEvents,
      homeLabel: 'Mainland',
      awayLabel: 'Island',
      theme: 'dark',
    })
    expect(input.badge).toBe('GAME MVP')
    expect(input.stats.pts).toBe(8)

    renderPlayerShareCard(canvas, input)
    expect(canvas.width).toBe(SHARE_CARD_WIDTH)
    expect(canvas.height).toBe(SHARE_CARD_HEIGHT)
    expect(texts.some((t) => t.includes('GAME MVP'))).toBe(true)
    expect(texts.some((t) => t.includes('Tunde Balogun'))).toBe(true)
    expect(texts.some((t) => t.includes('ROWE PARK'))).toBe(true)
    expect(texts.some((t) => t.includes('goodstat.netlify.app'))).toBe(true)
  })

  it('renders 1080x1920 Game Recap Card in burgundy theme with top performers', () => {
    const canvas = document.createElement('canvas')
    const { ctx, texts } = makeMockCtx()
    vi.spyOn(canvas, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)

    const recap = buildGameRecapInput({
      game: sampleGame,
      players: samplePlayers,
      events: sampleEvents,
      homeLabel: 'Mainland',
      awayLabel: 'Island',
      theme: 'burgundy',
    })
    expect(recap.topPerformers[0].name).toBe('Tunde Balogun')
    expect(recap.topPerformers[0].isMvp).toBe(true)

    renderGameRecapShareCard(canvas, recap)
    expect(canvas.width).toBe(1080)
    expect(canvas.height).toBe(1920)
    expect(texts.some((t) => t.includes('FINAL SCORE'))).toBe(true)
    expect(texts.some((t) => t.includes('TOP PERFORMERS'))).toBe(true)
    expect(texts.some((t) => t.includes('Tunde Balogun'))).toBe(true)
    expect(texts.some((t) => t.includes('Chidi Okafor'))).toBe(true)
  })

  it('exports canvas to PNG Blob and File via toBlob or toDataURL fallback', async () => {
    const canvas = document.createElement('canvas')
    vi.spyOn(canvas, 'toBlob').mockImplementation((cb) => cb(new Blob(['png-bytes'], { type: 'image/png' })))
    const blob = await canvasToPngBlob(canvas)
    expect(blob.type).toBe('image/png')
    const file = await canvasToPngFile(canvas, 'tunde-card')
    expect(file.name).toBe('tunde-card.png')
    expect(file.type).toBe('image/png')
  })

  it('uses Web Share API when available and falls back to download otherwise', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'card.png', { type: 'image/png' })
    const shareSpy = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'share', { value: shareSpy, configurable: true })
    Object.defineProperty(navigator, 'canShare', { value: vi.fn(() => true), configurable: true })

    const shared = await shareOrDownloadCard(file, { title: 'goodStat', text: 'Receipt' })
    expect(shared).toBe('shared')
    expect(shareSpy).toHaveBeenCalledTimes(1)

    // Remove navigator.share to test download fallback
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true })
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock')
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const downloaded = await shareOrDownloadCard(file, { title: 'goodStat', text: 'Receipt' })
    expect(downloaded).toBe('downloaded')
    expect(createUrlSpy).toHaveBeenCalled()
    createUrlSpy.mockRestore()
    revokeSpy.mockRestore()
  })

  it('builds share captions and WhatsApp share URLs', () => {
    const pIn = buildPlayerCardInput({
      game: sampleGame,
      player: samplePlayers[0],
      players: samplePlayers,
      events: sampleEvents,
      homeLabel: 'Mainland',
      awayLabel: 'Island',
    })
    const rIn = buildGameRecapInput({
      game: sampleGame,
      players: samplePlayers,
      events: sampleEvents,
      homeLabel: 'Mainland',
      awayLabel: 'Island',
    })
    const caption = buildShareCaption('player', pIn, rIn)
    expect(caption).toContain('Tunde Balogun dropped 8 PTS')
    expect(buildWhatsAppShareUrl(caption)).toContain('https://wa.me/?text=')
  })

  it('includes oreb/dreb in Player Share Card input and renders OR · DF sub-line under REB tile', () => {
    const eventsWithSplits = [
      ...sampleEvents,
      ev('9', 'p-1', 'reb_off'),
      ev('10', 'p-1', 'reb_off'),
      ev('11', 'p-1', 'fg3_miss'),
      ev('12', 'p-1', 'fg2_miss'),
      ev('13', 'p-1', 'ft_miss'),
    ]
    const input = buildPlayerCardInput({
      game: sampleGame,
      player: samplePlayers[0],
      players: samplePlayers,
      events: eventsWithSplits,
      homeLabel: 'Mainland',
      awayLabel: 'Island',
    })
    expect(input.stats.oreb).toBe(2)
    expect(input.stats.dreb).toBe(1)
    expect(input.stats.reb).toBe(3)
    expect(input.stats.fgm).toBe(3)
    expect(input.stats.fga).toBe(5)
    expect(input.stats.fgPct).toBe(60)
    expect(input.stats.tpm).toBe(2)
    expect(input.stats.tpa).toBe(3)
    expect(input.stats.ftm).toBe(0)
    expect(input.stats.fta).toBe(1)

    const canvas = document.createElement('canvas')
    const texts: string[] = []
    const ctx = {
      save: vi.fn(), restore: vi.fn(),
      createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      fillRect: vi.fn(), strokeRect: vi.fn(),
      beginPath: vi.fn(), closePath: vi.fn(),
      moveTo: vi.fn(), lineTo: vi.fn(), quadraticCurveTo: vi.fn(), arc: vi.fn(),
      fill: vi.fn(), stroke: vi.fn(),
      measureText: vi.fn((t: string) => ({ width: t.length * 14 })),
      fillText: vi.fn((t: string) => { texts.push(t) }),
      fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'alphabetic',
    } as unknown as CanvasRenderingContext2D
    vi.spyOn(canvas, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)

    renderPlayerShareCard(canvas, input)
    expect(texts.some((t) => t.includes('2 OR · 1 DF'))).toBe(true)
    expect(texts.some((t) => t.includes('FG 3/5 (60.0%)'))).toBe(true)
    expect(texts.some((t) => t.includes('3PT 2/3'))).toBe(true)
    expect(texts.some((t) => t.includes('FT 0/1'))).toBe(true)
  })

  it('stamps scheduled recap cards and captions as SCHEDULED, and never leaves a trailing date separator', () => {
    const scheduled = { ...sampleGame, status: 'scheduled' as const, played_at: '' }
    const recap = buildGameRecapInput({
      game: scheduled,
      players: samplePlayers,
      events: sampleEvents,
      homeLabel: 'Mainland',
      awayLabel: 'Island',
    })
    expect(recap.gameStatus).toBe('scheduled')
    const canvas = document.createElement('canvas')
    const { ctx, texts } = makeMockCtx()
    vi.spyOn(canvas, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
    renderGameRecapShareCard(canvas, recap)
    expect(texts.some((t) => t === 'SCHEDULED')).toBe(true)
    expect(texts.some((t) => t.includes('FINAL'))).toBe(false)

    const caption = buildShareCaption('recap', null, recap)
    expect(caption.startsWith('SCHEDULED')).toBe(true)
    expect(caption).not.toContain('FINAL')

    const player = buildPlayerCardInput({
      game: { ...sampleGame, title: 'Saturday Run', played_at: '' },
      player: samplePlayers[0],
      players: samplePlayers,
      events: sampleEvents,
      homeLabel: 'Mainland',
      awayLabel: 'Island',
    })
    expect(formatShareDate(player.gameDate)).toBe('')
    const pCanvas = document.createElement('canvas')
    const mock = makeMockCtx()
    vi.spyOn(pCanvas, 'getContext').mockReturnValue(mock.ctx as unknown as CanvasRenderingContext2D)
    renderPlayerShareCard(pCanvas, player)
    expect(mock.texts.some((t) => t.includes('Saturday Run') && /·\s*$/.test(t.trim()))).toBe(false)
    expect(mock.texts.some((t) => t.includes('undefined'))).toBe(false)
  })
})
