import { teamPoints } from './stats'
import type { EventType, GameEvent, GamePlayer, PeriodFormat, Side } from './types'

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
export const TARGET_PRESETS: readonly number[] = [100, 21, 15, 11]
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

type Ev = Pick<GameEvent, 'id' | 'game_player_id' | 'event_type' | 'voided' | 'occurred_at'>
type Pl = Pick<GamePlayer, 'id' | 'side'>

export interface PeriodFouls {
  period: number
  label: string
  home: number
  away: number
  homeBonus: boolean
  awayBonus: boolean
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
  opts: { targetScore?: number | null; periodFormat?: PeriodFormat | string | null; teamFoulLimit?: number | null } = {},
): GameFlow {
  const target = normalizeTargetScore(opts.targetScore ?? DEFAULT_TARGET_SCORE)
  const format = normalizePeriodFormat(opts.periodFormat ?? DEFAULT_PERIOD_FORMAT)
  const limit = normalizeFoulLimit(opts.teamFoulLimit ?? DEFAULT_TEAM_FOUL_LIMIT)
  const sideOf = new Map<string, Side>(players.map((p) => [p.id, p.side]))
  const count = periodCount(format)
  const home = Array.from({ length: count }, () => 0)
  const away = Array.from({ length: count }, () => 0)
  const periodByEventId = new Map<string, number>()

  const ordered = [...events].sort((a, b) => (a.occurred_at < b.occurred_at ? -1 : a.occurred_at > b.occurred_at ? 1 : 0))
  let hs = 0
  let as = 0
  for (const e of ordered) {
    const leading = Math.max(hs, as)
    const period = periodForLeadingScore(leading, target, format)
    periodByEventId.set(e.id, period)
    if (e.voided) continue
    const side = sideOf.get(e.game_player_id)
    const pts = pointsOf(e.event_type)
    if (side === 'home') hs += pts
    else if (side === 'away') as += pts
    if (e.event_type === 'pf' && side) {
      if (side === 'home') home[period - 1]++
      else away[period - 1]++
    }
  }
  const leadingScore = Math.max(hs, as)
  const currentPeriod = periodForLeadingScore(leadingScore, target, format)
  const bands = periodBands(target, format)
  const fouls: PeriodFouls[] = bands.map((b, i) => ({
    period: b.period,
    label: b.label,
    home: home[i],
    away: away[i],
    homeBonus: home[i] >= limit,
    awayBonus: away[i] >= limit,
  }))
  const cur = fouls[currentPeriod - 1]
  return {
    currentPeriod,
    leadingScore,
    targetReached: leadingScore >= target,
    periodByEventId,
    fouls,
    currentFouls: { home: cur.home, away: cur.away },
    currentBonus: { home: cur.homeBonus, away: cur.awayBonus },
  }
}

/** Period the next logged event should be tagged with. */
export function nextEventPeriod(events: Ev[], players: Pl[], opts: Parameters<typeof computeGameFlow>[2] = {}): number {
  return computeGameFlow(events, players, opts).currentPeriod
}

/** Kept for callers that only need side totals (re-export convenience). */
export { teamPoints }
