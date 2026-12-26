import { boxScores, emptyBox, sumBoxScores, type BoxScore } from './stats'
import { computeGameFlow } from './periods'
import type { Game, GameEvent, GamePlayer } from './types'

/**
 * Flashscore-style comparison helpers. Everything here is computed locally from
 * Dexie game_players / game_events rows: no network, no invented attempts.
 *
 * goodStat's Quick-Log records made shots only (+1 / +2 / +3), so shooting
 * percentages are only shown when missed-shot events actually exist in the data
 * being compared. Otherwise the made counts are shown as recorded.
 */

export interface CompareLine {
  pts: number
  ft: number
  fg2: number
  fg3: number
  reb: number
  reb_off: number
  reb_def: number
  ast: number
  stl: number
  blk: number
  tov: number
  pf: number
  ft_miss: number
  fg2_miss: number
  fg3_miss: number
}

export function emptyLine(): CompareLine {
  return { pts: 0, ft: 0, fg2: 0, fg3: 0, reb: 0, reb_off: 0, reb_def: 0, ast: 0, stl: 0, blk: 0, tov: 0, pf: 0, ft_miss: 0, fg2_miss: 0, fg3_miss: 0 }
}

type Ev = Pick<GameEvent, 'game_player_id' | 'event_type' | 'voided'>

export function lineFromBox(b: BoxScore): CompareLine {
  return {
    ...emptyLine(),
    pts: b.pts, ft: b.ftm, fg2: b.fg2m, fg3: b.tpm,
    ft_miss: Math.max(0, b.fta - b.ftm),
    fg2_miss: Math.max(0, b.fg2a - b.fg2m),
    fg3_miss: Math.max(0, b.tpa - b.tpm),
    reb: b.reb, reb_off: b.reb_off, reb_def: b.reb_def,
    ast: b.ast, stl: b.stl, blk: b.blk, tov: b.tov, pf: b.pf,
  }
}

/** Aggregate the non-voided events belonging to any of `ids`. */
export function aggregateLine(events: Ev[], ids: Set<string>): CompareLine {
  const line = emptyLine()
  for (const e of events) {
    if (e.voided || !ids.has(e.game_player_id)) continue
    switch (e.event_type) {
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
    }
  }
  return line
}

export function addLines(lines: CompareLine[]): CompareLine {
  const out = emptyLine()
  for (const l of lines) for (const k of Object.keys(out) as (keyof CompareLine)[]) out[k] += l[k]
  return out
}

export function missesTracked(lines: CompareLine[]): boolean {
  return lines.some((l) => l.ft_miss + l.fg2_miss + l.fg3_miss > 0)
}

/** null when there are no attempts (never NaN). */
export function pct(made: number, att: number): number | null {
  if (!Number.isFinite(made) || !Number.isFinite(att) || att <= 0) return null
  return Math.round((made / att) * 1000) / 10
}

export function round1(n: number): number {
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : 0
}

export interface CompareValue {
  /** Numeric value used for the bar and for deciding the leader; null = no data ("–"). */
  value: number | null
  text: string
}

export interface CompareRow {
  key: string
  label: string
  left: CompareValue
  right: CompareValue
  /** TOV / PF: fewer is better, so the lower value is bolded. */
  lowerIsBetter?: boolean
  hint?: string
}

export interface CompareSection {
  title: string
  rows: CompareRow[]
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1))
const v = (n: number): CompareValue => ({ value: Number.isFinite(n) ? n : 0, text: fmt(Number.isFinite(n) ? n : 0) })
const vp = (p: number | null, made: number, att: number): CompareValue =>
  p === null ? { value: null, text: '–' } : { value: p, text: p.toFixed(1) + '% (' + made + '/' + att + ')' }

function shootingRows(l: CompareLine, r: CompareLine): CompareRow[] {
  const lfgm = l.fg2 + l.fg3, rfgm = r.fg2 + r.fg3
  const lfga = lfgm + l.fg2_miss + l.fg3_miss, rfga = rfgm + r.fg2_miss + r.fg3_miss
  return [
    { key: 'fg_pct', label: 'Field goal %', left: vp(pct(lfgm, lfga), lfgm, lfga), right: vp(pct(rfgm, rfga), rfgm, rfga) },
    { key: 'fg2_pct', label: '2-point %', left: vp(pct(l.fg2, l.fg2 + l.fg2_miss), l.fg2, l.fg2 + l.fg2_miss), right: vp(pct(r.fg2, r.fg2 + r.fg2_miss), r.fg2, r.fg2 + r.fg2_miss) },
    { key: 'fg3_pct', label: '3-point %', left: vp(pct(l.fg3, l.fg3 + l.fg3_miss), l.fg3, l.fg3 + l.fg3_miss), right: vp(pct(r.fg3, r.fg3 + r.fg3_miss), r.fg3, r.fg3 + r.fg3_miss) },
    { key: 'ft_pct', label: 'Free throw %', left: vp(pct(l.ft, l.ft + l.ft_miss), l.ft, l.ft + l.ft_miss), right: vp(pct(r.ft, r.ft + r.ft_miss), r.ft, r.ft + r.ft_miss) },
  ]
}

/** Share of all points scored by the two compared entities (null when neither scored). */
function share(a: number, b: number): CompareValue {
  const t = a + b
  if (t <= 0) return { value: null, text: '–' }
  const p = round1((a / t) * 100)
  return { value: p, text: p.toFixed(1) + '%' }
}

const row = (key: string, label: string, l: number, r: number, extra: Partial<CompareRow> = {}): CompareRow => ({ key, label, left: v(l), right: v(r), ...extra })

/** Game-level comparison rows (team vs team or player vs player within one game). */
export function gameCompareSections(left: CompareLine, right: CompareLine, opts: { teamShare?: boolean } = {}): CompareSection[] {
  const scoring: CompareRow[] = [
    row('pts', 'Points', left.pts, right.pts),
  ]
  if (opts.teamShare) scoring.push({ key: 'pts_share', label: 'Share of points', left: share(left.pts, right.pts), right: share(right.pts, left.pts) })
  scoring.push(
    row('fg2', '2PT made', left.fg2, right.fg2),
    row('fg3', '3PT made', left.fg3, right.fg3),
    row('ft', 'Free Throws (FT)', left.ft, right.ft),
  )
  if (missesTracked([left, right])) scoring.push(...shootingRows(left, right))
  else scoring.push(row('pts_2', 'Points from 2PT', left.fg2 * 2, right.fg2 * 2), row('pts_3', 'Points from 3PT', left.fg3 * 3, right.fg3 * 3), row('pts_1', 'Points from FT', left.ft, right.ft))
  return [
    { title: 'Scoring', rows: scoring },
    {
      title: 'Playmaking & Defense',
      rows: [
        row('reb', 'Rebounds', left.reb, right.reb),
        row('reb_off', 'Offensive rebounds', left.reb_off, right.reb_off),
        row('reb_def', 'Defensive rebounds', left.reb_def, right.reb_def),
        row('ast', 'Assists', left.ast, right.ast),
        row('stl', 'Steals', left.stl, right.stl),
        row('blk', 'Blocks', left.blk, right.blk),
        row('tov', 'Turnovers', left.tov, right.tov, { lowerIsBetter: true, hint: 'fewer is better' }),
        row('pf', 'Fouls', left.pf, right.pf, { lowerIsBetter: true, hint: 'fewer is better' }),
      ],
    },
  ]
}

export interface PeriodOption { key: string; label: string; period: number | null }

export function periodOptions(periods: { period: number; label: string }[]): PeriodOption[] {
  return [{ key: 'match', label: 'Match', period: null }, ...periods.map((p) => ({ key: 'p' + p.period, label: p.label, period: p.period }))]
}

type FlowGame = Pick<Game, 'target_score' | 'period_format' | 'team_foul_limit' | 'period_mode' | 'clock_period'>

/** Same period attribution as the period rollups (score bands, or stored period in time mode). */
export function gameFlowFor(game: FlowGame | undefined, events: GameEvent[], players: GamePlayer[]) {
  return computeGameFlow(events, players, {
    targetScore: game?.target_score,
    periodFormat: game?.period_format,
    teamFoulLimit: game?.team_foul_limit,
    periodMode: game?.period_mode,
    timePeriod: game?.clock_period ?? undefined,
  })
}

export function eventsInPeriod(events: GameEvent[], periodByEventId: Map<string, number>, period: number | null): GameEvent[] {
  if (period === null) return events
  return events.filter((e) => periodByEventId.get(e.id) === period)
}

/** Top scorer among the given players (first listed on ties). */
export function topScorer(players: GamePlayer[], events: GameEvent[]): GamePlayer | null {
  if (players.length === 0) return null
  const boxes = boxScores(events, players.map((p) => p.id))
  let best = players[0]
  for (const p of players) if ((boxes.get(p.id)?.pts ?? 0) > (boxes.get(best.id)?.pts ?? 0)) best = p
  return best
}

// ---------- Season / multi-game player comparison ----------

export interface SeasonPlayer {
  key: string
  name: string
  avatarUrl: string | null
  games: number
  total: CompareLine
}

/**
 * Identity across games: linked user id when present, else the guest name
 * (case-insensitive). Only players who appear in a game are included.
 */
export function seasonPlayers(players: GamePlayer[], events: GameEvent[]): SeasonPlayer[] {
  const byGame = new Map<string, GameEvent[]>()
  for (const e of events) {
    if (e.voided) continue
    const list = byGame.get(e.game_id)
    if (list) list.push(e)
    else byGame.set(e.game_id, [e])
  }
  const boxesByGame = new Map<string, Map<string, BoxScore>>()
  const out = new Map<string, SeasonPlayer & { gameIds: Set<string> }>()
  for (const p of players) {
    const name = (p.guest_name ?? '').trim()
    const key = p.user_id ? 'u:' + p.user_id : name ? 'n:' + name.toLowerCase() : null
    if (!key) continue
    let boxes = boxesByGame.get(p.game_id)
    if (!boxes) {
      const ids = players.filter((x) => x.game_id === p.game_id).map((x) => x.id)
      boxes = boxScores(byGame.get(p.game_id) ?? [], ids)
      boxesByGame.set(p.game_id, boxes)
    }
    const line = lineFromBox(boxes.get(p.id) ?? emptyBox(p.id))
    // Misses are not part of BoxScore; add them from the raw events for this player.
    for (const e of byGame.get(p.game_id) ?? []) {
      if (e.game_player_id !== p.id) continue
      if (e.event_type === 'ft_miss') line.ft_miss++
      else if (e.event_type === 'fg2_miss') line.fg2_miss++
      else if (e.event_type === 'fg3_miss') line.fg3_miss++
    }
    let s = out.get(key)
    if (!s) {
      s = { key, name: name || 'Player', avatarUrl: p.avatar_url ?? null, games: 0, total: emptyLine(), gameIds: new Set() }
      out.set(key, s)
    }
    if (!s.avatarUrl && p.avatar_url) s.avatarUrl = p.avatar_url
    s.total = addLines([s.total, line])
    s.gameIds.add(p.game_id)
    s.games = s.gameIds.size
  }
  return [...out.values()].map(({ gameIds, ...rest }) => { void gameIds; return rest })
    .sort((a, b) => b.total.pts - a.total.pts || a.name.localeCompare(b.name))
}

export type SeasonMode = 'averages' | 'totals'

export function seasonCompareSections(left: SeasonPlayer, right: SeasonPlayer, mode: SeasonMode): CompareSection[] {
  const per = (s: SeasonPlayer, n: number) => (mode === 'averages' ? (s.games > 0 ? round1(n / s.games) : 0) : n)
  const L = left.total, R = right.total
  const lab = (avgLabel: string, totLabel: string) => (mode === 'averages' ? avgLabel : totLabel)
  const scoring: CompareRow[] = [
    row('pts', lab('Points per game', 'Total points'), per(left, L.pts), per(right, R.pts)),
    row('fg2', lab('2PT made per game', '2PT made'), per(left, L.fg2), per(right, R.fg2)),
    row('fg3', lab('3PT made per game', '3PT made'), per(left, L.fg3), per(right, R.fg3)),
    row('ft', lab('Free throws made per game', 'Free throws made'), per(left, L.ft), per(right, R.ft)),
  ]
  if (missesTracked([L, R])) scoring.push(...shootingRows(L, R))
  return [
    { title: 'Games', rows: [row('gp', 'Games played', left.games, right.games)] },
    { title: 'Scoring', rows: scoring },
    {
      title: 'Playmaking & Defense',
      rows: [
        row('reb', lab('Rebounds per game', 'Rebounds'), per(left, L.reb), per(right, R.reb)),
        row('ast', lab('Assists per game', 'Assists'), per(left, L.ast), per(right, R.ast)),
        row('stl', lab('Steals per game', 'Steals'), per(left, L.stl), per(right, R.stl)),
        row('blk', lab('Blocks per game', 'Blocks'), per(left, L.blk), per(right, R.blk)),
        row('tov', lab('Turnovers per game', 'Turnovers'), per(left, L.tov), per(right, R.tov), { lowerIsBetter: true, hint: 'fewer is better' }),
        row('pf', lab('Fouls per game', 'Fouls'), per(left, L.pf), per(right, R.pf), { lowerIsBetter: true, hint: 'fewer is better' }),
      ],
    },
  ]
}

export { sumBoxScores }
