import { teamPoints } from './stats'
import type { EventType, GameEvent, GamePlayer, PeriodFormat, PeriodMode, Side } from './types'

/**
 * Game structure: target score + quarters/halves.
 *
 * Periods are score bands of the LEADING score. For a game to 100:
 *   quarters: Q1 0–25, Q2 26–50, Q3 51–75, Q4 76–100
 *   halves:   H1 0–50, H2 51–100
 * Other targets split proportionally (rounded to whole points).
 *
 * An event's period is the period in effect BEFORE it is applied, so the
 * basket that reaches a band's end (e.g. 25) stays in that period and the
 * next event starts the next one. Periods are replayed from the event log
 * every time, so Undo always restores the right period and foul counts.
 */

export const DEFAULT_TARGET_SCORE = 100
export const DEFAULT_PERIOD_FORMAT: PeriodFormat = 'quarters'
export const DEFAULT_TEAM_FOUL_LIMIT = 5
export const TARGET_PRESETS: readonly number[] = [21, 50, 100, 120, 150]
export const MAX_TARGET_SCORE = 999

export function periodCount(format: PeriodFormat): number {
  return format === 'halves' ? 2 : 4
}

export function periodLabel(format: PeriodFormat, n: number): string {
  return (format === 'halves' ? 'H' : 'Q') + n
}

/** Inclusive upper bound of each period except the last (which runs to the target and beyond). */
export function periodUpperBounds(target: number, format: PeriodFormat): number[] {
  const t = Number.isFinite(target) && target > 0 ? Math.round(target) : DEFAULT_TARGET_SCORE
  const count = periodCount(format)
  const bounds: number[] = []
  for (let k = 1; k < count; k++) bounds.push(Math.max(k, Math.round((t * k) / count)))
  // Keep bounds strictly increasing even for tiny custom targets.
  for (let i = 1; i < bounds.length; i++) bounds[i] = Math.max(bounds[i], bounds[i - 1] + 1)
  return bounds
}

/** Score bands for display, e.g. [{period:1,label:'Q1',from:0,to:25}, ...]. */
export function periodBands(target: number, format: PeriodFormat): { period: number; label: string; from: number; to: number }[] {
  const t = Number.isFinite(target) && target > 0 ? Math.round(target) : DEFAULT_TARGET_SCORE
  const uppers = periodUpperBounds(t, format)
  const count = periodCount(format)
  const bands: { period: number; label: string; from: number; to: number }[] = []
  for (let k = 1; k <= count; k++) {
    const from = k === 1 ? 0 : uppers[k - 2] + 1
    const to = k === count ? Math.max(t, from) : uppers[k - 1]
    bands.push({ period: k, label: periodLabel(format, k), from, to })
  }
  return bands
}

/** Period for a given leading score (before the next event is applied). */
export function periodForLeadingScore(leading: number, target: number, format: PeriodFormat): number {
  const uppers = periodUpperBounds(target, format)
  for (let i = 0; i < uppers.length; i++) if (leading <= uppers[i]) return i + 1
  return uppers.length + 1
}

export function formatPeriodBadge(period: number, target: number, format: PeriodFormat): string {
  const band = periodBands(target, format)[period - 1] ?? periodBands(target, format)[0]
  return band.label + ' · ' + band.from + '–' + band.to
}

export function normalizeTargetScore(value: unknown): number {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_TARGET_SCORE
  return Math.min(MAX_TARGET_SCORE, n)
}

export function normalizePeriodFormat(value: unknown): PeriodFormat {
  return value === 'halves' ? 'halves' : 'quarters'
}

export function normalizeFoulLimit(value: unknown): number {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_TEAM_FOUL_LIMIT
  return Math.min(20, n)
}

type Ev = Pick<GameEvent, 'id' | 'game_player_id' | 'event_type' | 'voided' | 'occurred_at'> & { period_number?: number; period?: number | null }
type Pl = Pick<GamePlayer, 'id' | 'side'>

export interface PeriodFouls {
  period: number
  label: string
  home: number
  away: number
  homeBonus: boolean
  awayBonus: boolean
}

/** Team totals for one side, rolled up from individual player taps. */
export interface TeamStatLine {
  pts: number
  ft: number
  fg2: number
  fg3: number
  ft_miss: number
  fg2_miss: number
  fg3_miss: number
  reb: number
  reb_off: number
  reb_def: number
  ast: number
  stl: number
  blk: number
  tov: number
  pf: number
}

export interface PeriodTeamStats {
  period: number
  label: string
  home: TeamStatLine
  away: TeamStatLine
}

export const TEAM_STAT_ROWS: { key: keyof TeamStatLine; label: string }[] = [
  { key: 'pts', label: 'PTS' },
  { key: 'ft', label: 'FT' },
  { key: 'fg2', label: '2PT' },
  { key: 'fg3', label: '3PT' },
  { key: 'reb', label: 'REB' },
  { key: 'ast', label: 'AST' },
  { key: 'stl', label: 'STL' },
  { key: 'blk', label: 'BLK' },
  { key: 'tov', label: 'TOV' },
  { key: 'pf', label: 'PF' },
]

export function emptyTeamLine(): TeamStatLine {
  return { pts: 0, ft: 0, fg2: 0, fg3: 0, ft_miss: 0, fg2_miss: 0, fg3_miss: 0, reb: 0, reb_off: 0, reb_def: 0, ast: 0, stl: 0, blk: 0, tov: 0, pf: 0 }
}

function applyTeamStat(line: TeamStatLine, t: EventType) {
  switch (t) {
    case 'ft_made': line.pts += 1; line.ft++; break
    case 'fg2_made': line.pts += 2; line.fg2++; break
    case 'fg3_made': line.pts += 3; line.fg3++; break
    case 'ft_miss': line.ft_miss++; break
    case 'fg2_miss': line.fg2_miss++; break
    case 'fg3_miss': line.fg3_miss++; break
    case 'reb_off': line.reb_off++; line.reb++; break
    case 'reb_def': line.reb_def++; line.reb++; break
    case 'ast': line.ast++; break
    case 'stl': line.stl++; break
    case 'blk': line.blk++; break
    case 'tov': line.tov++; break
    case 'pf': line.pf++; break
    default: break // misses are not core counted stats
  }
}

function addLine(a: TeamStatLine, b: TeamStatLine): TeamStatLine {
  const out = emptyTeamLine()
  for (const k of Object.keys(out) as (keyof TeamStatLine)[]) out[k] = a[k] + b[k]
  return out
}

export interface GameFlow {
  /** Period in effect for the next event. */
  currentPeriod: number
  leadingScore: number
  targetReached: boolean
  /** event id -> period the event belongs to (voided events included for history). */
  periodByEventId: Map<string, number>
  /** Fouls per period per side, derived from non-voided FOUL (pf) events. */
  fouls: PeriodFouls[]
  /** Current-period team fouls. */
  currentFouls: { home: number; away: number }
  currentBonus: { home: boolean; away: boolean }
  /** All core team stats per period per side (history kept after periods advance). */
  teamStats: PeriodTeamStats[]
  /** Full-game team totals per side. */
  teamTotals: { home: TeamStatLine; away: TeamStatLine }
  /** Active-period team totals per side. */
  currentTeamStats: { home: TeamStatLine; away: TeamStatLine }
}

function pointsOf(t: EventType): number {
  if (t === 'fg2_made') return 2
  if (t === 'fg3_made') return 3
  if (t === 'ft_made') return 1
  return 0
}

/**
 * Replays the event log (in occurred_at order) and derives each event's period,
 * the current period, and per-period team fouls. Voided (undone) events are
 * skipped for scores and fouls, which keeps Undo 100% consistent.
 */
export function computeGameFlow(
  events: Ev[],
  players: Pl[],
  opts: { targetScore?: number | null; periodFormat?: PeriodFormat | string | null; teamFoulLimit?: number | null; periodMode?: PeriodMode | string | null; timePeriod?: number | null } = {},
): GameFlow {
  const target = normalizeTargetScore(opts.targetScore ?? DEFAULT_TARGET_SCORE)
  const format = normalizePeriodFormat(opts.periodFormat ?? DEFAULT_PERIOD_FORMAT)
  const limit = normalizeFoulLimit(opts.teamFoulLimit ?? DEFAULT_TEAM_FOUL_LIMIT)
  const sideOf = new Map<string, Side>(players.map((p) => [p.id, p.side]))
  const count = periodCount(format)
  const home = Array.from({ length: count }, () => 0)
  const away = Array.from({ length: count }, () => 0)
  const periodByEventId = new Map<string, number>()
  const homeStats = Array.from({ length: count }, emptyTeamLine)
  const awayStats = Array.from({ length: count }, emptyTeamLine)

  const timeMode = opts.periodMode === 'time'
  const clampPeriod = (n: unknown) => {
    const v = Math.round(Number(n))
    return Number.isFinite(v) ? Math.min(12, Math.max(1, v)) : 1
  }
  const timePeriod = clampPeriod(opts.timePeriod ?? 1)

  const ordered = [...events].sort((a, b) => (a.occurred_at < b.occurred_at ? -1 : a.occurred_at > b.occurred_at ? 1 : 0))
  // Time mode: each event keeps the period it was logged in (stored period_number), never the score.
  const slots = timeMode
    ? Math.max(count, timePeriod, ...ordered.map((e) => clampPeriod(e.period_number ?? e.period ?? 1)))
    : count
  while (home.length < slots) { home.push(0); away.push(0); homeStats.push(emptyTeamLine()); awayStats.push(emptyTeamLine()) }

  let hs = 0
  let as = 0
  for (const e of ordered) {
    const leading = Math.max(hs, as)
    const period = timeMode ? clampPeriod(e.period_number ?? e.period ?? 1) : periodForLeadingScore(leading, target, format)
    periodByEventId.set(e.id, period)
    if (e.voided) continue
    const side = sideOf.get(e.game_player_id)
    const pts = pointsOf(e.event_type)
    if (side === 'home') hs += pts
    else if (side === 'away') as += pts
    if (side === 'home') applyTeamStat(homeStats[period - 1], e.event_type)
    else if (side === 'away') applyTeamStat(awayStats[period - 1], e.event_type)
    if (e.event_type === 'pf' && side) {
      if (side === 'home') home[period - 1]++
      else away[period - 1]++
    }
  }
  const leadingScore = Math.max(hs, as)
  const currentPeriod = timeMode ? timePeriod : periodForLeadingScore(leadingScore, target, format)
  const bands = periodBands(target, format)
  while (bands.length < slots) {
    const k = bands.length + 1
    bands.push({ period: k, label: k > count ? 'OT' + (k - count) : periodLabel(format, k), from: 0, to: 0 })
  }
  const fouls: PeriodFouls[] = bands.map((b, i) => ({
    period: b.period,
    label: b.label,
    home: home[i],
    away: away[i],
    homeBonus: home[i] >= limit,
    awayBonus: away[i] >= limit,
  }))
  const cur = fouls[currentPeriod - 1] ?? fouls[fouls.length - 1]
  const teamStats: PeriodTeamStats[] = bands.map((b, i) => ({ period: b.period, label: b.label, home: homeStats[i], away: awayStats[i] }))
  const teamTotals = {
    home: homeStats.reduce(addLine, emptyTeamLine()),
    away: awayStats.reduce(addLine, emptyTeamLine()),
  }
  const curStats = teamStats[currentPeriod - 1] ?? teamStats[teamStats.length - 1]
  return {
    currentPeriod,
    leadingScore,
    targetReached: leadingScore >= target,
    periodByEventId,
    fouls,
    currentFouls: { home: cur.home, away: cur.away },
    currentBonus: { home: cur.homeBonus, away: cur.awayBonus },
    teamStats,
    teamTotals,
    currentTeamStats: { home: curStats.home, away: curStats.away },
  }
}

/** Period the next logged event should be tagged with. */
export function nextEventPeriod(events: Ev[], players: Pl[], opts: Parameters<typeof computeGameFlow>[2] = {}): number {
  return computeGameFlow(events, players, opts).currentPeriod
}

/** Kept for callers that only need side totals (re-export convenience). */
export { teamPoints }
