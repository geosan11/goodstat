import { boxScores, type BoxScore } from './stats'
import { positionPill } from './gamePosition'
import type { Game, GameEvent, GamePlayer, GameStatus, Profile, Side } from './types'

export const SHARE_CARD_WIDTH = 1080
export const SHARE_CARD_HEIGHT = 1920
export const GOODSTAT_SHARE_DOMAIN = 'goodstat.netlify.app'
export const GOODSTAT_SHARE_URL = 'https://goodstat.netlify.app'

export type ShareCardTheme = 'dark' | 'burgundy'
export type ShareCardVariant = 'player' | 'recap'

export interface PlayerShareStats {
  pts: number
  reb: number
  oreb?: number
  dreb?: number
  ast: number
  stl: number
  blk: number
  fgm: number
  fga: number
  tpm: number
  tpa: number
  ftm: number
  fta: number
  fgPct: number | null
}

export interface PlayerShareCardInput {
  playerName: string
  handle?: string | null
  position?: string | null
  jerseyNumber?: number | null
  badge?: string | null
  courtName: string
  gameDate: string
  gameTitle?: string | null
  gameStatus?: GameStatus
  homeLabel: string
  awayLabel: string
  homeScore: number
  awayScore: number
  playerSide: Side
  stats: PlayerShareStats
  claimCta?: string | null
  theme?: ShareCardTheme
}

export interface RecapPerformer {
  name: string
  handle?: string | null
  sideLabel: string
  position?: string | null
  pts: number
  reb: number
  ast: number
  fgm: number
  fga: number
  isMvp?: boolean
}

export interface GameRecapShareCardInput {
  courtName: string
  gameDate: string
  gameTitle?: string | null
  gameStatus?: GameStatus
  competitionBadge: string
  homeLabel: string
  awayLabel: string
  homeScore: number
  awayScore: number
  topPerformers: RecapPerformer[]
  theme?: ShareCardTheme
}

interface Palette {
  bgTop: string
  bgBottom: string
  cardBg: string
  cardBgStrong: string
  cardBorder: string
  accent: string
  accentSoft: string
  accentText: string
  /** Accent-toned text drawn directly on the card background (outside the dark cards). */
  accentOnBg: string
  fg: string
  muted: string
  watermark: string
  badgeBg: string
  badgeFg: string
  winBg: string
  winFg: string
  topBar: string
}

function getPalette(theme: ShareCardTheme): Palette {
  if (theme === 'burgundy') {
    // "Red" share theme: punchy #E63D3A accent canvas with near-black #131313 cards.
    return {
      bgTop: '#E63D3A',
      bgBottom: '#B3261E',
      cardBg: 'rgba(19, 19, 19, 0.82)',
      cardBgStrong: 'rgba(19, 19, 19, 0.92)',
      cardBorder: 'rgba(255, 255, 255, 0.16)',
      accent: '#E63D3A',
      accentSoft: 'rgba(230, 61, 58, 0.28)',
      accentText: '#F26A67',
      accentOnBg: '#131313',
      fg: '#F2F2F2',
      muted: '#DAD9D4',
      watermark: 'rgba(255, 255, 255, 0.10)',
      badgeBg: '#F2F2F2',
      badgeFg: '#131313',
      winBg: 'rgba(16, 185, 129, 0.22)',
      winFg: '#A7F3D0',
      topBar: '#131313',
    }
  }
  // "Dark" share theme: #131313 base, #1C1C1B / #262624 cards, #3A3936 borders, #E63D3A accent.
  return {
    bgTop: '#131313',
    bgBottom: '#1C1C1B',
    cardBg: '#1C1C1B',
    cardBgStrong: '#262624',
    cardBorder: '#3A3936',
    accent: '#E63D3A',
    accentSoft: 'rgba(230, 61, 58, 0.20)',
    accentText: '#F26A67',
    accentOnBg: '#F26A67',
    fg: '#F2F2F2',
    muted: '#9D9C98',
    watermark: 'rgba(230, 61, 58, 0.08)',
    badgeBg: '#E63D3A',
    badgeFg: '#FFFFFF',
    winBg: 'rgba(16, 185, 129, 0.16)',
    winFg: '#6EE7B7',
    topBar: '#E63D3A',
  }
}

const FONT_STACK = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif'

export function impactScore(box: Pick<BoxScore, 'pts' | 'reb' | 'ast' | 'stl' | 'blk' | 'tov' | 'fgm' | 'fga'>): number {
  const missedFg = Math.max(0, box.fga - box.fgm)
  return box.pts + 1.2 * box.reb + 1.5 * box.ast + 2 * box.stl + 2 * box.blk - box.tov - 0.5 * missedFg
}

/** Picks the Game MVP by composite impact score (tie-broken by PTS). Returns null if no stats logged. */
export function computeGameMvpId(players: GamePlayer[], boxes: Map<string, BoxScore>): string | null {
  let bestId: string | null = null
  let bestImpact = 0
  let bestPts = -1
  for (const p of players) {
    const b = boxes.get(p.id)
    if (!b) continue
    const imp = impactScore(b)
    if (imp > bestImpact || (imp === bestImpact && imp > 0 && b.pts > bestPts)) {
      bestImpact = imp
      bestPts = b.pts
      bestId = p.id
    }
  }
  return bestId
}

export function formatShareDate(iso: string | null | undefined): string {
  if (!iso || typeof iso !== 'string') return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function formatFgPct(fgm: number, fga: number, fgPct: number | null): string {
  if (fga <= 0) return '–'
  const val = fgPct !== null ? fgPct : Math.round((fgm / fga) * 1000) / 10
  return val.toFixed(1) + '%'
}

export function buildPlayerCardInput(opts: {
  game: Game
  player: GamePlayer
  players: GamePlayer[]
  events: GameEvent[]
  homeLabel: string
  awayLabel: string
  profiles?: Profile[]
  theme?: ShareCardTheme
  claimCta?: string | null
}): PlayerShareCardInput {
  const boxes = boxScores(opts.events, opts.players.map((p) => p.id))
  const box = boxes.get(opts.player.id)
  const mvpId = computeGameMvpId(opts.players, boxes)
  const prof = opts.player.user_id
    ? opts.profiles?.find((pr) => pr.id === opts.player.user_id)
    : undefined

  const posFromGame = positionPill(opts.player.jersey_number)
  const position = prof?.position ?? posFromGame ?? null
  const jersey = prof?.jersey_number ?? (posFromGame ? null : opts.player.jersey_number)
  const playerName = prof?.display_name?.trim() || opts.player.guest_name?.trim() || 'Player'
  const handle = prof?.handle ? '@' + prof.handle.replace(/^@/, '') : null
  const courtName = opts.game.venue_name?.trim() || opts.game.court_name?.trim() || 'Lagos Court'

  const pts = box?.pts ?? 0
  const fgm = box?.fgm ?? 0
  const fga = box?.fga ?? 0
  const isMvp = mvpId === opts.player.id && pts > 0

  return {
    playerName,
    handle,
    position,
    jerseyNumber: jersey,
    badge: isMvp ? 'GAME MVP' : 'STAT RECEIPT',
    courtName,
    gameDate: opts.game.played_at,
    gameTitle: opts.game.title,
    gameStatus: opts.game.status,
    homeLabel: opts.homeLabel,
    awayLabel: opts.awayLabel,
    homeScore: opts.game.home_score,
    awayScore: opts.game.away_score,
    playerSide: opts.player.side,
    stats: {
      pts,
      reb: box?.reb ?? 0,
      oreb: box?.reb_off ?? 0,
      dreb: box?.reb_def ?? 0,
      ast: box?.ast ?? 0,
      stl: box?.stl ?? 0,
      blk: box?.blk ?? 0,
      fgm,
      fga,
      tpm: box?.tpm ?? 0,
      tpa: box?.tpa ?? 0,
      ftm: box?.ftm ?? 0,
      fta: box?.fta ?? 0,
      fgPct: box?.fg_pct ?? null,
    },
    claimCta: opts.claimCta ?? null,
    theme: opts.theme ?? 'dark',
  }
}

export function buildGameRecapInput(opts: {
  game: Game
  players: GamePlayer[]
  events: GameEvent[]
  homeLabel: string
  awayLabel: string
  profiles?: Profile[]
  theme?: ShareCardTheme
}): GameRecapShareCardInput {
  const boxes = boxScores(opts.events, opts.players.map((p) => p.id))
  const mvpId = computeGameMvpId(opts.players, boxes)
  const courtName = opts.game.venue_name?.trim() || opts.game.court_name?.trim() || 'Lagos Court'

  const ranked = [...opts.players]
    .map((p) => {
      const b = boxes.get(p.id)
      const prof = p.user_id ? opts.profiles?.find((pr) => pr.id === p.user_id) : undefined
      return {
        player: p,
        name: prof?.display_name?.trim() || p.guest_name?.trim() || 'Player',
        handle: prof?.handle ? '@' + prof.handle.replace(/^@/, '') : null,
        position: prof?.position ?? positionPill(p.jersey_number) ?? null,
        sideLabel: p.side === 'home' ? opts.homeLabel : opts.awayLabel,
        pts: b?.pts ?? 0,
        reb: b?.reb ?? 0,
        ast: b?.ast ?? 0,
        fgm: b?.fgm ?? 0,
        fga: b?.fga ?? 0,
        impact: b ? impactScore(b) : 0,
        isMvp: p.id === mvpId && (b?.pts ?? 0) > 0,
      }
    })
    .sort((a, b) => b.impact - a.impact || b.pts - a.pts)
    .slice(0, 3)

  return {
    courtName,
    gameDate: opts.game.played_at,
    gameTitle: opts.game.title,
    gameStatus: opts.game.status,
    competitionBadge: opts.game.is_competition ? 'COMPETITION' : 'PICKUP RUN',
    homeLabel: opts.homeLabel,
    awayLabel: opts.awayLabel,
    homeScore: opts.game.home_score,
    awayScore: opts.game.away_score,
    topPerformers: ranked.map(({ player: _p, impact: _i, ...rest }) => rest),
    theme: opts.theme ?? 'dark',
  }
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.lineTo(x + w - radius, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius)
  ctx.lineTo(x + w, y + h - radius)
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h)
  ctx.lineTo(x + radius, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxSize: number,
  minSize: number,
  weight = 800,
): { size: number; text: string } {
  let size = maxSize
  while (size > minSize) {
    ctx.font = `${weight} ${size}px ${FONT_STACK}`
    if (ctx.measureText(text).width <= maxWidth) return { size, text }
    size -= 2
  }
  ctx.font = `${weight} ${minSize}px ${FONT_STACK}`
  let trimmed = text
  while (trimmed.length > 3 && ctx.measureText(trimmed + '…').width > maxWidth) {
    trimmed = trimmed.slice(0, -1)
  }
  return { size: minSize, text: trimmed === text ? text : trimmed + '…' }
}

function drawCourtWatermark(ctx: CanvasRenderingContext2D, p: Palette) {
  ctx.save()
  ctx.strokeStyle = p.watermark
  ctx.lineWidth = 4

  // Outer court frame
  ctx.strokeRect(48, 48, SHARE_CARD_WIDTH - 96, SHARE_CARD_HEIGHT - 96)

  // Half-court line & center circle
  ctx.beginPath()
  ctx.moveTo(48, SHARE_CARD_HEIGHT / 2)
  ctx.lineTo(SHARE_CARD_WIDTH - 48, SHARE_CARD_HEIGHT / 2)
  ctx.stroke()

  ctx.beginPath()
  ctx.arc(SHARE_CARD_WIDTH / 2, SHARE_CARD_HEIGHT / 2, 165, 0, Math.PI * 2)
  ctx.stroke()

  // Top key & 3-point arc (FIBA-inspired)
  ctx.strokeRect(SHARE_CARD_WIDTH / 2 - 170, 48, 340, 390)
  ctx.beginPath()
  ctx.arc(SHARE_CARD_WIDTH / 2, 438, 120, 0, Math.PI)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(SHARE_CARD_WIDTH / 2, 185, 420, 0.14 * Math.PI, 0.86 * Math.PI)
  ctx.stroke()

  // Bottom key & 3-point arc
  ctx.strokeRect(SHARE_CARD_WIDTH / 2 - 170, SHARE_CARD_HEIGHT - 438, 340, 390)
  ctx.beginPath()
  ctx.arc(SHARE_CARD_WIDTH / 2, SHARE_CARD_HEIGHT - 438, 120, Math.PI, Math.PI * 2)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(SHARE_CARD_WIDTH / 2, SHARE_CARD_HEIGHT - 185, 420, 1.14 * Math.PI, 1.86 * Math.PI)
  ctx.stroke()

  ctx.restore()
}

function drawCanvasBackdrop(ctx: CanvasRenderingContext2D, p: Palette) {
  const grad = ctx.createLinearGradient(0, 0, SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT)
  grad.addColorStop(0, p.bgTop)
  grad.addColorStop(1, p.bgBottom)
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, SHARE_CARD_WIDTH, SHARE_CARD_HEIGHT)

  // Signature top accent bar
  ctx.fillStyle = p.topBar
  ctx.fillRect(0, 0, SHARE_CARD_WIDTH, 14)

  drawCourtWatermark(ctx, p)
}

function drawHeader(
  ctx: CanvasRenderingContext2D,
  p: Palette,
  rightBadge: string,
) {
  const leftX = 88
  const topY = 96

  // Brand mark square + goodStat wordmark
  drawRoundedRect(ctx, leftX, topY, 58, 58, 16)
  ctx.fillStyle = p.badgeBg
  ctx.fill()

  ctx.fillStyle = p.badgeFg
  ctx.font = `900 32px ${FONT_STACK}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('g', leftX + 29, topY + 30)

  ctx.textAlign = 'left'
  ctx.fillStyle = p.fg
  ctx.font = `900 40px ${FONT_STACK}`
  ctx.fillText('goodStat', leftX + 76, topY + 30)

  // Right pill badge
  ctx.font = `800 22px ${FONT_STACK}`
  const badgeText = rightBadge.toUpperCase()
  const badgeW = Math.min(340, ctx.measureText(badgeText).width + 48)
  const badgeX = SHARE_CARD_WIDTH - 88 - badgeW
  drawRoundedRect(ctx, badgeX, topY + 6, badgeW, 46, 23)
  ctx.fillStyle = p.badgeBg
  ctx.fill()

  ctx.fillStyle = p.badgeFg
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(badgeText, badgeX + badgeW / 2, topY + 30)
}

function drawFooter(ctx: CanvasRenderingContext2D, p: Palette, claimCta?: string | null) {
  const y = SHARE_CARD_HEIGHT - 128

  ctx.strokeStyle = p.cardBorder
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(88, y - 34)
  ctx.lineTo(SHARE_CARD_WIDTH - 88, y - 34)
  ctx.stroke()

  if (claimCta) {
    const fitted = fitText(ctx, claimCta, SHARE_CARD_WIDTH - 176, 25, 19, 700)
    ctx.font = `700 ${fitted.size}px ${FONT_STACK}`
    ctx.fillStyle = p.accentOnBg
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(fitted.text, SHARE_CARD_WIDTH / 2, y + 2)
  }

  ctx.font = `700 26px ${FONT_STACK}`
  ctx.fillStyle = p.muted
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(
    'Logged on goodStat  ·  ' + GOODSTAT_SHARE_DOMAIN,
    SHARE_CARD_WIDTH / 2,
    claimCta ? y + 48 : y + 20,
  )
}

function playerInitials(name: string): string {
  const parts = name.replace(/^@/, '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'GS'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

/** Renders a crisp 1080x1920 9:16 Player Game Card ("Stat Receipt") directly to canvas. */
export function renderPlayerShareCard(
  canvas: HTMLCanvasElement,
  input: PlayerShareCardInput,
): HTMLCanvasElement {
  canvas.width = SHARE_CARD_WIDTH
  canvas.height = SHARE_CARD_HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  const p = getPalette(input.theme ?? 'dark')
  drawCanvasBackdrop(ctx, p)
  drawHeader(ctx, p, input.badge || 'STAT RECEIPT')

  // Court + date meta strip
  const metaY = 210
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  const courtFit = fitText(ctx, input.courtName.toUpperCase(), SHARE_CARD_WIDTH - 176, 26, 18, 800)
  ctx.font = `800 ${courtFit.size}px ${FONT_STACK}`
  ctx.fillStyle = p.accentOnBg
  ctx.fillText(courtFit.text, 88, metaY)

  ctx.font = `600 24px ${FONT_STACK}`
  ctx.fillStyle = p.muted
  const dateLabel = formatShareDate(input.gameDate)
  const metaSub = [input.gameTitle, dateLabel].filter(Boolean).join('  ·  ')
  const subFit = fitText(ctx, metaSub, SHARE_CARD_WIDTH - 176, 24, 18, 600)
  ctx.font = `600 ${subFit.size}px ${FONT_STACK}`
  ctx.fillText(subFit.text, 88, metaY + 38)

  // Player identity card
  const idY = 286
  const idH = 220
  drawRoundedRect(ctx, 88, idY, SHARE_CARD_WIDTH - 176, idH, 32)
  ctx.fillStyle = p.cardBg
  ctx.fill()
  ctx.strokeStyle = p.cardBorder
  ctx.lineWidth = 2
  ctx.stroke()

  // Avatar circle with initials
  const avX = 136
  const avY = idY + idH / 2
  ctx.beginPath()
  ctx.arc(avX + 54, avY, 58, 0, Math.PI * 2)
  ctx.fillStyle = '#E63D3A'
  ctx.fill()
  ctx.strokeStyle = 'rgba(255,255,255,0.28)'
  ctx.lineWidth = 4
  ctx.stroke()

  ctx.fillStyle = '#FFFFFF'
  ctx.font = `900 42px ${FONT_STACK}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(playerInitials(input.playerName), avX + 54, avY + 2)

  // Name, handle, position/jersey
  const nameX = 278
  const nameMaxW = SHARE_CARD_WIDTH - nameX - 116
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  const nameFit = fitText(ctx, input.playerName, nameMaxW, 56, 32, 900)
  ctx.font = `900 ${nameFit.size}px ${FONT_STACK}`
  ctx.fillStyle = p.fg
  ctx.fillText(nameFit.text, nameX, idY + 98)

  const tags: string[] = []
  if (input.handle) tags.push(input.handle)
  if (input.position) tags.push(input.position)
  if (input.jerseyNumber != null) tags.push('#' + input.jerseyNumber)
  const sideTeam = input.playerSide === 'home' ? input.homeLabel : input.awayLabel
  tags.push(sideTeam)
  const tagText = tags.join('  ·  ')
  const tagFit = fitText(ctx, tagText, nameMaxW, 26, 18, 700)
  ctx.font = `700 ${tagFit.size}px ${FONT_STACK}`
  ctx.fillStyle = p.muted
  ctx.fillText(tagFit.text, nameX, idY + 148)

  // Hero PTS showcase card
  const heroY = 542
  const heroH = 380
  drawRoundedRect(ctx, 88, heroY, SHARE_CARD_WIDTH - 176, heroH, 36)
  ctx.fillStyle = p.cardBgStrong
  ctx.fill()
  ctx.strokeStyle = p.accent
  ctx.lineWidth = 3
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `800 28px ${FONT_STACK}`
  ctx.fillStyle = p.accentText
  ctx.fillText('POINTS SCORED', SHARE_CARD_WIDTH / 2, heroY + 64)

  ctx.font = `900 186px ${FONT_STACK}`
  ctx.fillStyle = p.fg
  ctx.fillText(String(input.stats.pts), SHARE_CARD_WIDTH / 2, heroY + 204)

  const shootingLine = `FG ${input.stats.fgm}/${input.stats.fga} (${formatFgPct(input.stats.fgm, input.stats.fga, input.stats.fgPct)})   ·   3PT ${input.stats.tpm}/${input.stats.tpa}   ·   FT ${input.stats.ftm}/${input.stats.fta}`
  const shootFit = fitText(ctx, shootingLine, SHARE_CARD_WIDTH - 240, 26, 18, 700)
  ctx.font = `700 ${shootFit.size}px ${FONT_STACK}`
  ctx.fillStyle = p.muted
  ctx.fillText(shootFit.text, SHARE_CARD_WIDTH / 2, heroY + 328)

  // 5-stat grid (REB, AST, STL, BLK, FG%)
  const gridY = 958
  const gridGap = 22
  const innerW = SHARE_CARD_WIDTH - 176
  const oreb = input.stats.oreb ?? 0
  const dreb = input.stats.dreb ?? 0
  const rebSub = oreb > 0 || dreb > 0 ? `${oreb} OR · ${dreb} DF` : null
  const topCols: { label: string; value: string; sub?: string | null }[] = [
    { label: 'REB', value: String(input.stats.reb), sub: rebSub },
    { label: 'AST', value: String(input.stats.ast) },
    { label: 'FG%', value: formatFgPct(input.stats.fgm, input.stats.fga, input.stats.fgPct) },
  ]
  const colW3 = (innerW - gridGap * 2) / 3
  const cellH = 196
  topCols.forEach((c, idx) => {
    const cx = 88 + idx * (colW3 + gridGap)
    drawRoundedRect(ctx, cx, gridY, colW3, cellH, 28)
    ctx.fillStyle = p.cardBg
    ctx.fill()
    ctx.strokeStyle = p.cardBorder
    ctx.lineWidth = 2
    ctx.stroke()

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `900 74px ${FONT_STACK}`
    ctx.fillStyle = p.fg
    ctx.fillText(c.value, cx + colW3 / 2, c.sub ? gridY + 70 : gridY + 84)

    ctx.font = `800 24px ${FONT_STACK}`
    ctx.fillStyle = p.muted
    ctx.fillText(c.label, cx + colW3 / 2, c.sub ? gridY + 128 : gridY + 148)

    if (c.sub) {
      ctx.font = `700 20px ${FONT_STACK}`
      ctx.fillStyle = p.accentText
      ctx.fillText(c.sub, cx + colW3 / 2, gridY + 164)
    }
  })

  const row2Y = gridY + cellH + gridGap
  const bottomCols = [
    { label: 'STEALS', value: String(input.stats.stl) },
    { label: 'BLOCKS', value: String(input.stats.blk) },
  ]
  const colW2 = (innerW - gridGap) / 2
  const cellH2 = 176
  bottomCols.forEach((c, idx) => {
    const cx = 88 + idx * (colW2 + gridGap)
    drawRoundedRect(ctx, cx, row2Y, colW2, cellH2, 28)
    ctx.fillStyle = p.cardBg
    ctx.fill()
    ctx.strokeStyle = p.cardBorder
    ctx.lineWidth = 2
    ctx.stroke()

    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `900 66px ${FONT_STACK}`
    ctx.fillStyle = p.fg
    ctx.fillText(c.value, cx + colW2 / 2, row2Y + 74)

    ctx.font = `800 22px ${FONT_STACK}`
    ctx.fillStyle = p.muted
    ctx.fillText(c.label, cx + colW2 / 2, row2Y + 132)
  })

  // Final Score Strip
  const scoreY = row2Y + cellH2 + 34
  const scoreH = 216
  drawRoundedRect(ctx, 88, scoreY, innerW, scoreH, 32)
  ctx.fillStyle = p.cardBgStrong
  ctx.fill()
  ctx.strokeStyle = p.cardBorder
  ctx.lineWidth = 2
  ctx.stroke()

  const isLive = input.gameStatus === 'live' || input.gameStatus === 'scheduled'
  const playerWon =
    (input.playerSide === 'home' && input.homeScore > input.awayScore) ||
    (input.playerSide === 'away' && input.awayScore > input.homeScore)
  const isTie = input.homeScore === input.awayScore
  const resultTag = isLive
    ? (input.gameStatus === 'live' ? 'LIVE' : 'UPCOMING')
    : isTie ? 'FINAL · DRAW' : playerWon ? 'FINAL · WIN' : 'FINAL SCORE'

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `800 22px ${FONT_STACK}`
  ctx.fillStyle = !isLive && playerWon ? p.winFg : p.accentText
  ctx.fillText(resultTag, SHARE_CARD_WIDTH / 2, scoreY + 46)

  // Left team — Score — Right team
  const homeFit = fitText(ctx, input.homeLabel, 270, 32, 20, 800)
  ctx.font = `800 ${homeFit.size}px ${FONT_STACK}`
  ctx.fillStyle = input.playerSide === 'home' ? p.fg : p.muted
  ctx.textAlign = 'left'
  ctx.fillText(homeFit.text, 128, scoreY + 128)

  const awayFit = fitText(ctx, input.awayLabel, 270, 32, 20, 800)
  ctx.font = `800 ${awayFit.size}px ${FONT_STACK}`
  ctx.fillStyle = input.playerSide === 'away' ? p.fg : p.muted
  ctx.textAlign = 'right'
  ctx.fillText(awayFit.text, SHARE_CARD_WIDTH - 128, scoreY + 128)

  ctx.textAlign = 'center'
  ctx.font = `900 72px ${FONT_STACK}`
  ctx.fillStyle = p.fg
  ctx.fillText(`${input.homeScore}  –  ${input.awayScore}`, SHARE_CARD_WIDTH / 2, scoreY + 130)

  drawFooter(ctx, p, input.claimCta)
  return canvas
}

/** Renders a crisp 1080x1920 9:16 Final Score / Game Recap Card directly to canvas. */
export function renderGameRecapShareCard(
  canvas: HTMLCanvasElement,
  input: GameRecapShareCardInput,
): HTMLCanvasElement {
  canvas.width = SHARE_CARD_WIDTH
  canvas.height = SHARE_CARD_HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) return canvas

  const p = getPalette(input.theme ?? 'dark')
  drawCanvasBackdrop(ctx, p)
  drawHeader(ctx, p, input.competitionBadge || 'PICKUP RUN')

  const innerW = SHARE_CARD_WIDTH - 176

  // Court + date + title
  const metaY = 224
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  const courtFit = fitText(ctx, input.courtName.toUpperCase(), innerW, 30, 20, 900)
  ctx.font = `900 ${courtFit.size}px ${FONT_STACK}`
  ctx.fillStyle = p.accentOnBg
  ctx.fillText(courtFit.text, SHARE_CARD_WIDTH / 2, metaY)

  const subtitle = [input.gameTitle, formatShareDate(input.gameDate)].filter(Boolean).join('  ·  ')
  const subFit = fitText(ctx, subtitle, innerW, 26, 18, 600)
  ctx.font = `600 ${subFit.size}px ${FONT_STACK}`
  ctx.fillStyle = p.muted
  ctx.fillText(subFit.text, SHARE_CARD_WIDTH / 2, metaY + 42)

  // Big Scoreboard Card
  const boardY = 312
  const boardH = 440
  drawRoundedRect(ctx, 88, boardY, innerW, boardH, 38)
  ctx.fillStyle = p.cardBgStrong
  ctx.fill()
  ctx.strokeStyle = p.accent
  ctx.lineWidth = 3
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `800 26px ${FONT_STACK}`
  ctx.fillStyle = p.accentText
  ctx.fillText(input.gameStatus === 'live' ? 'LIVE SCORE' : input.gameStatus === 'scheduled' ? 'SCHEDULED' : 'FINAL SCORE', SHARE_CARD_WIDTH / 2, boardY + 62)

  const leftCenter = 88 + innerW * 0.25
  const rightCenter = 88 + innerW * 0.75

  const homeFit = fitText(ctx, input.homeLabel, innerW * 0.42, 36, 22, 800)
  ctx.font = `800 ${homeFit.size}px ${FONT_STACK}`
  ctx.fillStyle = input.homeScore >= input.awayScore ? p.fg : p.muted
  ctx.fillText(homeFit.text, leftCenter, boardY + 138)

  const awayFit = fitText(ctx, input.awayLabel, innerW * 0.42, 36, 22, 800)
  ctx.font = `800 ${awayFit.size}px ${FONT_STACK}`
  ctx.fillStyle = input.awayScore >= input.homeScore ? p.fg : p.muted
  ctx.fillText(awayFit.text, rightCenter, boardY + 138)

  ctx.font = `900 156px ${FONT_STACK}`
  ctx.fillStyle = input.homeScore >= input.awayScore ? p.fg : p.muted
  ctx.fillText(String(input.homeScore), leftCenter, boardY + 286)

  ctx.fillStyle = p.muted
  ctx.font = `900 92px ${FONT_STACK}`
  ctx.fillText('–', SHARE_CARD_WIDTH / 2, boardY + 282)

  ctx.font = `900 156px ${FONT_STACK}`
  ctx.fillStyle = input.awayScore >= input.homeScore ? p.fg : p.muted
  ctx.fillText(String(input.awayScore), rightCenter, boardY + 286)

  // Top Performers Header
  const perfTitleY = 824
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.font = `900 28px ${FONT_STACK}`
  ctx.fillStyle = p.fg
  ctx.fillText('TOP PERFORMERS', 88, perfTitleY)

  ctx.textAlign = 'right'
  ctx.font = `700 22px ${FONT_STACK}`
  ctx.fillStyle = p.muted
  ctx.fillText('PTS  ·  REB  ·  AST', SHARE_CARD_WIDTH - 88, perfTitleY)

  const performers = input.topPerformers.slice(0, 3)
  const rowStartY = 860
  const rowH = 246
  const rowGap = 24

  if (performers.length === 0) {
    drawRoundedRect(ctx, 88, rowStartY, innerW, 200, 30)
    ctx.fillStyle = p.cardBg
    ctx.fill()
    ctx.strokeStyle = p.cardBorder
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.font = `700 30px ${FONT_STACK}`
    ctx.fillStyle = p.muted
    ctx.fillText('Full box score logged on goodStat', SHARE_CARD_WIDTH / 2, rowStartY + 100)
  } else {
    performers.forEach((perf, i) => {
      const ry = rowStartY + i * (rowH + rowGap)
      drawRoundedRect(ctx, 88, ry, innerW, rowH, 30)
      ctx.fillStyle = i === 0 ? p.cardBgStrong : p.cardBg
      ctx.fill()
      ctx.strokeStyle = perf.isMvp ? p.accent : p.cardBorder
      ctx.lineWidth = perf.isMvp ? 3 : 2
      ctx.stroke()

      // Rank badge
      drawRoundedRect(ctx, 122, ry + 34, 62, 62, 18)
      ctx.fillStyle = i === 0 ? p.badgeBg : p.accentSoft
      ctx.fill()
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = `900 30px ${FONT_STACK}`
      ctx.fillStyle = i === 0 ? p.badgeFg : p.accentText
      ctx.fillText('#' + (i + 1), 153, ry + 66)

      // Name + MVP pill
      ctx.textAlign = 'left'
      ctx.textBaseline = 'alphabetic'
      const pNameFit = fitText(ctx, perf.name, 480, 42, 26, 900)
      ctx.font = `900 ${pNameFit.size}px ${FONT_STACK}`
      ctx.fillStyle = p.fg
      ctx.fillText(pNameFit.text, 206, ry + 76)

      const metaParts = [perf.sideLabel, perf.position, perf.isMvp ? 'GAME MVP' : null].filter(Boolean)
      ctx.font = `700 22px ${FONT_STACK}`
      ctx.fillStyle = perf.isMvp ? p.accentText : p.muted
      ctx.fillText(metaParts.join('  ·  '), 206, ry + 114)

      // Stat line pills along bottom of row
      const statCells = [
        { k: 'PTS', v: String(perf.pts), highlight: true },
        { k: 'REB', v: String(perf.reb), highlight: false },
        { k: 'AST', v: String(perf.ast), highlight: false },
        { k: 'FG', v: `${perf.fgm}/${perf.fga}`, highlight: false },
      ]
      const cellW = (innerW - 68 - 36) / 4
      const sy = ry + 138
      statCells.forEach((sc, j) => {
        const sx = 122 + j * (cellW + 12)
        drawRoundedRect(ctx, sx, sy, cellW, 82, 18)
        ctx.fillStyle = sc.highlight ? p.accentSoft : 'rgba(255,255,255,0.04)'
        ctx.fill()
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.font = `900 34px ${FONT_STACK}`
        ctx.fillStyle = sc.highlight ? p.accentText : p.fg
        ctx.fillText(sc.v, sx + cellW / 2, sy + 32)
        ctx.font = `800 17px ${FONT_STACK}`
        ctx.fillStyle = p.muted
        ctx.fillText(sc.k, sx + cellW / 2, sy + 64)
      })
    })
  }

  drawFooter(ctx, p)
  return canvas
}

/** Exports a canvas to a PNG Blob, falling back to toDataURL in test environments. */
export async function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (blob) return blob
  }
  const dataUrl = canvas.toDataURL('image/png')
  const base64 = dataUrl.split(',')[1] ?? ''
  const binary = base64 ? atob(base64) : ''
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return new Blob([bytes], { type: 'image/png' })
}

export async function canvasToPngFile(canvas: HTMLCanvasElement, filename: string): Promise<File> {
  const blob = await canvasToPngBlob(canvas)
  const safeName = filename.endsWith('.png') ? filename : filename + '.png'
  return new File([blob], safeName, { type: 'image/png' })
}

export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * Shares the 9:16 PNG via the Web Share API when supported (WhatsApp Status / IG Stories),
 * and falls back cleanly to downloading the PNG file.
 */
export async function shareOrDownloadCard(
  file: File,
  opts: { title: string; text: string },
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined
  if (nav && typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
    try {
      await nav.share({ files: [file], title: opts.title, text: opts.text })
      return 'shared'
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return 'cancelled'
    }
  }
  triggerBlobDownload(file, file.name)
  return 'downloaded'
}

export function buildWhatsAppShareUrl(text: string): string {
  return 'https://wa.me/?text=' + encodeURIComponent(text)
}

export function buildShareCaption(
  variant: ShareCardVariant,
  playerInput: PlayerShareCardInput | null,
  recapInput: GameRecapShareCardInput,
): string {
  if (variant === 'player' && playerInput) {
    const s = playerInput.stats
    return `${playerInput.playerName} dropped ${s.pts} PTS, ${s.reb} REB, ${s.ast} AST at ${playerInput.courtName} (${playerInput.homeLabel} ${playerInput.homeScore}–${playerInput.awayScore} ${playerInput.awayLabel}). Logged on goodStat: ${GOODSTAT_SHARE_URL}`
  }
  const top = recapInput.topPerformers[0]
  const topLine = top ? ` Top scorer: ${top.name} (${top.pts} PTS, ${top.reb} REB, ${top.ast} AST).` : ''
  const prefix = recapInput.gameStatus === 'live' ? 'LIVE' : recapInput.gameStatus === 'scheduled' ? 'SCHEDULED' : 'FINAL'
  return `${prefix} at ${recapInput.courtName}: ${recapInput.homeLabel} ${recapInput.homeScore}–${recapInput.awayScore} ${recapInput.awayLabel}.${topLine} Logged on goodStat: ${GOODSTAT_SHARE_URL}`
}
