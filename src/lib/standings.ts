// Flashscore-style standings & leaderboards, computed client-side from real local
// Dexie rows only (games, game_players, game_events, teams, profiles). No invented data.
import { boxScores, teamPoints } from './stats'
import type { Game, GameEvent, GamePlayer, GameVerificationStatus, Profile, Side, Team } from './types'
import { gameVerification, verificationMix } from './gameVerification'
import { LAGOS_COURTS } from '../data/lagosCourts'

export const UNLISTED_COURT = 'Unlisted court'
export const ALL_COURTS = 'All Courts'

export const ALL_STATES = 'All States'
/** State assumed for a court with no known state (every seeded court is in Lagos). */
export const DEFAULT_COURT_STATE = 'Lagos'

export type FormResult = 'W' | 'L'

/** Stat categories a court-player leaderboard can be ranked by. */
export type PlayerStatKey = 'pts' | 'ast' | 'reb' | 'ft' | 'threePt' | 'twoPt' | 'stl' | 'blk' | 'tov' | 'pf'

export const PLAYER_STAT_KEYS: readonly PlayerStatKey[] = ['pts', 'ast', 'reb', 'ft', 'threePt', 'twoPt', 'stl', 'blk', 'tov', 'pf']

export interface StatTotalAvg {
  total: number
  /** Per completed game played, rounded to 1 decimal. */
  avg: number
}

type StandingsGame = Pick<Game, 'id' | 'status' | 'court_name' | 'team_id' | 'played_at' | 'home_score' | 'away_score'>
  & Partial<Pick<Game, 'home_label' | 'away_label' | 'created_at' | 'verification_status' | 'period_elapsed_seconds'>>
type StandingsPlayer = Pick<GamePlayer, 'id' | 'game_id' | 'user_id' | 'guest_name' | 'side'>
  & Partial<Pick<GamePlayer, 'avatar_url'>>
type StandingsEvent = Pick<GameEvent, 'game_id' | 'game_player_id' | 'event_type' | 'voided'>

export interface CourtPlayerStanding {
  /** 'u:<user_id>' or 'n:<lowercased guest name>'. */
  key: string
  userId: string | null
  name: string
  avatarUrl: string | null
  /** Completed games played at the court. */
  mp: number
  w: number
  l: number
  ties: number
  /** w / (w + l); 0 when no decided games. */
  pct: number
  totalPts: number
  ppg: number
  fgm: number
  fga: number
  /** Field goal percentage (0-100, 1 decimal), or null when 0 FGA. */
  fgPct: number | null
  stats: Record<PlayerStatKey, StatTotalAvg>
  /** Last 5 decided games, oldest first (newest last). */
  form: FormResult[]
  /** Verification-weighted win rate used for fair ranking (0-1, 3 decimals). */
  rankPct: number
  /** Verification-weighted scoring rate used as the overall tie-breaker (per game, or per 36 when every game tracks minutes). */
  rankPpg: number
  /** Verification-weighted per-game (or per-36) rate per stat category, used for stat leaderboards. */
  rankRates: Record<PlayerStatKey, number>
  /** Verification-weighted FG% (0-100), or null when 0 weighted FGA. */
  rankFgPct: number | null
  /** Which rate basis the ranking used. */
  rateBasis: RateBasis
  /** Games by verification status. */
  verificationCounts: Record<GameVerificationStatus, number>
  /** Compact mix, e.g. "2 Official · 1 Self-logged". */
  verificationMix: string
  /** Simple confidence tier from the average verification weight. */
  confidence: ConfidenceTier
}

export interface CourtStanding {
  court: string
  mp: number
  players: number
  /** Average combined points (both sides) per completed game, 1 decimal. */
  avgPts: number
  lastPlayedAt: string | null
}

export interface TeamStanding {
  teamId: string
  name: string
  mp: number
  w: number
  l: number
  ties: number
  pct: number
  ptsFor: number
  ptsAgainst: number
  diff: number
  form: FormResult[]
}

const round1 = (n: number) => Math.round(n * 10) / 10
const round3 = (n: number) => Math.round(n * 1000) / 1000
const avgOf = (total: number, n: number) => (n === 0 ? 0 : round1(total / n))
const winPct = (w: number, l: number) => (w + l === 0 ? 0 : round3(w / (w + l)))
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' })

/** Flashscore-style win percentage: 0.733, 1.000, 0.000. */
/** Court Players leaderboard category pills (kept out of the component file so fast refresh stays clean). */
export type LeaderboardCategory = 'overall' | 'form' | 'fgPct' | PlayerStatKey

export const PLAYER_CATEGORIES: { key: LeaderboardCategory; label: string }[] = [
  { key: 'overall', label: 'Overall' },
  { key: 'pts', label: 'Pts' },
  { key: 'ast', label: 'Ast' },
  { key: 'reb', label: 'Reb' },
  { key: 'fgPct', label: 'FG%' },
  { key: 'ft', label: 'Ft' },
  { key: 'threePt', label: '3Pt' },
  { key: 'stl', label: 'Stl' },
  { key: 'blk', label: 'Blk' },
  { key: 'form', label: 'Form' },
]

export function formatPct(pct: number): string {
  return pct.toFixed(3)
}

/** Normalised court key: trimmed, collapsed whitespace, case-insensitive. */
export function courtKey(courtName: string | null | undefined): string {
  const n = (courtName ?? '').trim().replace(/\s+/g, ' ')
  return n ? n.toLowerCase() : UNLISTED_COURT.toLowerCase()
}

function courtLabel(courtName: string | null | undefined): string {
  const n = (courtName ?? '').trim().replace(/\s+/g, ' ')
  return n || UNLISTED_COURT
}

/** Only completed games count toward standings. */
export function isCompleted(g: Pick<Game, 'status' | 'is_forfeit'>): boolean {
  return g.status === 'completed' && !g.is_forfeit
}

const playedTime = (g: StandingsGame) => {
  const t = Date.parse(g.played_at || g.created_at || '')
  return Number.isFinite(t) ? t : 0
}

/** Completed games, oldest first. */
function completedSorted<G extends StandingsGame>(games: G[]): G[] {
  return games.filter(isCompleted).sort((a, b) => playedTime(a) - playedTime(b) || a.id.localeCompare(b.id))
}

interface GameContext {
  players: StandingsPlayer[]
  events: StandingsEvent[]
  homeScore: number
  awayScore: number
}

function buildContexts(games: StandingsGame[], players: StandingsPlayer[], events: StandingsEvent[]): Map<string, GameContext> {
  const ids = new Set(games.map((g) => g.id))
  const ctx = new Map<string, GameContext>()
  for (const g of games) ctx.set(g.id, { players: [], events: [], homeScore: 0, awayScore: 0 })
  for (const p of players) if (ids.has(p.game_id)) ctx.get(p.game_id)!.players.push(p)
  const hasEvents = new Set<string>()
  for (const e of events) {
    if (!ids.has(e.game_id)) continue
    ctx.get(e.game_id)!.events.push(e)
    hasEvents.add(e.game_id)
  }
  for (const g of games) {
    const c = ctx.get(g.id)!
    if (hasEvents.has(g.id)) {
      const home = new Set(c.players.filter((p) => p.side === 'home').map((p) => p.id))
      const away = new Set(c.players.filter((p) => p.side === 'away').map((p) => p.id))
      c.homeScore = Math.max(0, teamPoints(c.events, home))
      c.awayScore = Math.max(0, teamPoints(c.events, away))
    } else {
      // Synced game whose events are not on this device: use the stored final score.
      c.homeScore = g.home_score ?? 0
      c.awayScore = g.away_score ?? 0
    }
  }
  return ctx
}

function resultFor(side: Side, c: GameContext): FormResult | 'T' {
  const mine = side === 'home' ? c.homeScore : c.awayScore
  const theirs = side === 'home' ? c.awayScore : c.homeScore
  return mine > theirs ? 'W' : mine < theirs ? 'L' : 'T'
}

function playerKey(p: StandingsPlayer): string | null {
  const name = (p.guest_name ?? '').trim()
  return p.user_id ? 'u:' + p.user_id : name ? 'n:' + name.toLowerCase() : null
}

function profileName(p: Profile | undefined): string | null {
  if (!p) return null
  return p.display_name?.trim() || (p.handle ? '@' + p.handle : null)
}

/** A court record that carries a state (e.g. a row from the courts directory). */
export interface CourtStateRecord {
  name: string
  state?: string | null
}

type StateGame = Pick<StandingsGame, 'court_name'> & Partial<Pick<StandingsGame, 'status'>> & { state?: string | null; is_forfeit?: boolean }

export interface CourtStateOptions {
  /** Extra court records (e.g. stored courts rows) checked before the seeded catalog. */
  courtRecords?: readonly CourtStateRecord[]
}

const cleanState = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ')

const CATALOG_STATE_BY_KEY = new Map(LAGOS_COURTS.map((c) => [courtKey(c.name), cleanState(c.state) || DEFAULT_COURT_STATE]))

/**
 * Resolve the state a game was played in:
 * 1. a state stored on the game itself, if present;
 * 2. a matching stored court record's state;
 * 3. the seeded court catalog (matched by court name, case/space-insensitive);
 * 4. otherwise DEFAULT_COURT_STATE ('Lagos').
 */
export function resolveGameState(game: StateGame, options: CourtStateOptions = {}): string {
  const own = cleanState(game.state)
  if (own) return own
  const key = courtKey(game.court_name)
  for (const r of options.courtRecords ?? []) {
    if (courtKey(r.name) === key) {
      const st = cleanState(r.state)
      if (st) return st
    }
  }
  return CATALOG_STATE_BY_KEY.get(key) ?? DEFAULT_COURT_STATE
}

const isAllStates = (state: string | null | undefined) =>
  !state || state.trim() === '' || state.trim().toLowerCase() === ALL_STATES.toLowerCase()

const sameState = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Distinct states across the seeded catalog, stored court records and completed games, sorted by name. */
export function listStates(games: StateGame[], options: CourtStateOptions = {}): string[] {
  const byKey = new Map<string, string>()
  const add = (s: string) => { const k = s.toLowerCase(); if (s && !byKey.has(k)) byKey.set(k, s) }
  for (const c of LAGOS_COURTS) add(cleanState(c.state) || DEFAULT_COURT_STATE)
  for (const r of options.courtRecords ?? []) add(cleanState(r.state))
  for (const g of games) if (g.status === undefined || isCompleted(g as Pick<Game, 'status' | 'is_forfeit'>)) add(resolveGameState(g, options))
  return [...byKey.values()].sort(byName)
}

/** Games played in the given state (all games when state is empty / "All States"). */
export function filterGamesByState<G extends StateGame>(games: G[], state: string | null | undefined, options: CourtStateOptions = {}): G[] {
  if (isAllStates(state)) return games
  return games.filter((g) => sameState(resolveGameState(g, options), state!))
}

/** Games at the given court (all games when court is empty / "All Courts"). */
export function filterGamesByCourt<G extends Pick<StandingsGame, 'court_name'>>(games: G[], court: string | null | undefined): G[] {
  if (!court || court.trim() === '' || court.trim().toLowerCase() === ALL_COURTS.toLowerCase()) return games
  const wanted = courtKey(court)
  return games.filter((g) => courtKey(g.court_name) === wanted)
}

/** Keep the selected court if it is still offered, otherwise fall back to "All Courts". */
export function reconcileCourtSelection(court: string, courts: readonly string[]): string {
  if (court === ALL_COURTS) return ALL_COURTS
  return courts.some((c) => courtKey(c) === courtKey(court)) ? court : ALL_COURTS
}

/** Human label for a state scope, e.g. "Lagos" -> "Lagos State"; "Abuja (FCT)" stays as is. */
export function stateScopeLabel(state: string): string {
  if (isAllStates(state)) return ALL_STATES
  return /state|\(fct\)/i.test(state) ? state : state + ' State'
}

/** Distinct courts that have at least one completed game, sorted by name (Unlisted court last). */
export function listCourts(games: StandingsGame[]): string[] {
  const labels = new Map<string, string>()
  for (const g of completedSorted(games)) { const k = courtKey(g.court_name); if (!labels.has(k)) labels.set(k, courtLabel(g.court_name)) }
  return [...labels.entries()]
    .sort(([ka, a], [kb, b]) => (ka === UNLISTED_COURT.toLowerCase() ? 1 : kb === UNLISTED_COURT.toLowerCase() ? -1 : byName(a, b)))
    .map(([, label]) => label)
}

/** Minimum completed games before a player appears in ranked lists. */
export const DEFAULT_MIN_GAMES = 3
export const MIN_GAMES_OPTIONS: readonly number[] = [1, 3, 5, 10]

/** Ranking weight per game verification status (official > coach confirmed > self-logged). */
export const VERIFICATION_WEIGHTS: Record<GameVerificationStatus, number> = {
  official: 1.0,
  coach_confirmed: 0.8,
  self_logged: 0.5,
}

export type RateBasis = 'per_game' | 'per_36'
export type ConfidenceTier = 'High' | 'Medium' | 'Low'

/** Confidence tier from the average verification weight across a player's games. */
export function confidenceTier(avgWeight: number): ConfidenceTier {
  if (avgWeight >= VERIFICATION_WEIGHTS.coach_confirmed) return 'High'
  if (avgWeight >= (VERIFICATION_WEIGHTS.coach_confirmed + VERIFICATION_WEIGHTS.self_logged) / 2) return 'Medium'
  return 'Low'
}

/** Tracked game minutes from the settled period clocks, or null when no time was recorded (never invented). */
export function trackedGameMinutes(g: { period_elapsed_seconds?: number[] | null }): number | null {
  const periods = g.period_elapsed_seconds
  if (!Array.isArray(periods) || periods.length === 0) return null
  const secs = periods.reduce((s, n) => s + (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0), 0)
  return secs > 0 ? secs / 60 : null
}

export function normalizeMinGames(n: number | null | undefined): number {
  return typeof n === 'number' && Number.isFinite(n) ? Math.max(1, Math.floor(n)) : DEFAULT_MIN_GAMES
}

export interface CourtPlayerOptions {
  profiles?: Pick<Profile, 'id' | 'display_name' | 'handle' | 'avatar_url'>[]
  /** Minimum completed games to be ranked. Defaults to DEFAULT_MIN_GAMES (3). */
  minGames?: number
}

interface RankAcc {
  mp: number
  weight: number
  wWeight: number
  decidedWeight: number
  wTotals: Record<PlayerStatKey, number>
  wFgm: number
  wFga: number
  wMinutes: number
  allTimed: boolean
  counts: Record<GameVerificationStatus, number>
  statuses: GameVerificationStatus[]
}

/**
 * Verification-weighted rates. Per-36 is used only when every one of the player's games
 * has tracked clock minutes; otherwise per-game. Minutes are never invented.
 */
function rankFields(a: RankAcc, boardTimed: boolean) {
  const per36 = boardTimed && a.allTimed && a.wMinutes > 0
  const denom = per36 ? a.wMinutes / 36 : a.weight
  const rate = (total: number) => (denom > 0 ? round1(total / denom) : 0)
  const rankRates = Object.fromEntries(PLAYER_STAT_KEYS.map((k) => [k, rate(a.wTotals[k])])) as Record<PlayerStatKey, number>
  return {
    rankPct: a.decidedWeight > 0 ? round3(a.wWeight / a.decidedWeight) : 0,
    rankPpg: rankRates.pts,
    rankRates,
    rankFgPct: a.wFga > 0 ? round1((a.wFgm / a.wFga) * 100) : null,
    rateBasis: (per36 ? 'per_36' : 'per_game') as RateBasis,
    verificationCounts: a.counts,
    verificationMix: verificationMix(a.statuses.map((s) => ({ verification_status: s }))),
    confidence: confidenceTier(a.mp > 0 ? a.weight / a.mp : 0),
  }
}

/**
 * Player leaderboard for one court (or all courts when courtName is empty / "All Courts").
 * Players below the minimum games threshold (default 3) are excluded.
 * Sorted by verification-weighted win % desc, weighted scoring rate desc, wins desc, name asc.
 */
export function computeCourtPlayerStandings(
  games: StandingsGame[],
  gamePlayers: StandingsPlayer[],
  events: StandingsEvent[],
  courtName?: string | null,
  options: CourtPlayerOptions = {},
): CourtPlayerStanding[] {
  const filterAll = !courtName || courtName.trim() === '' || courtName.trim().toLowerCase() === ALL_COURTS.toLowerCase()
  const wanted = filterAll ? null : courtKey(courtName)
  const done = completedSorted(games).filter((g) => wanted === null || courtKey(g.court_name) === wanted)
  const ctx = buildContexts(done, gamePlayers, events)
  const profiles = new Map((options.profiles ?? []).map((p) => [p.id, p]))

  interface Acc {
    key: string; userId: string | null; name: string; avatarUrl: string | null
    mp: number; w: number; l: number; ties: number
    totals: Record<PlayerStatKey, number>
    fgm: number
    fga: number
    decided: FormResult[]
    weight: number
    wWeight: number
    decidedWeight: number
    wTotals: Record<PlayerStatKey, number>
    wFgm: number
    wFga: number
    minutes: number
    wMinutes: number
    allTimed: boolean
    counts: Record<GameVerificationStatus, number>
    statuses: GameVerificationStatus[]
  }
  const acc = new Map<string, Acc>()
  const emptyTotals = (): Record<PlayerStatKey, number> => ({ pts: 0, ast: 0, reb: 0, ft: 0, threePt: 0, twoPt: 0, stl: 0, blk: 0, tov: 0, pf: 0 })

  for (const g of done) {
    const c = ctx.get(g.id)!
    const boxes = boxScores(c.events, c.players.map((p) => p.id))
    const seen = new Set<string>()
    for (const p of c.players) {
      const key = playerKey(p)
      if (!key || seen.has(key)) continue
      seen.add(key)
      let a = acc.get(key)
      const prof = p.user_id ? profiles.get(p.user_id) : undefined
      const guest = (p.guest_name ?? '').trim()
      if (!a) {
        a = {
          key, userId: p.user_id ?? null,
          name: guest || profileName(prof as Profile | undefined) || 'Player',
          avatarUrl: p.avatar_url ?? prof?.avatar_url ?? null,
          mp: 0, w: 0, l: 0, ties: 0, totals: emptyTotals(), fgm: 0, fga: 0, decided: [],
          weight: 0, wWeight: 0, decidedWeight: 0, wTotals: emptyTotals(), wFgm: 0, wFga: 0,
          minutes: 0, wMinutes: 0, allTimed: true,
          counts: { self_logged: 0, coach_confirmed: 0, official: 0 }, statuses: [],
        }
        acc.set(key, a)
      }
      if (a.name === 'Player' && (guest || profileName(prof as Profile | undefined))) a.name = guest || profileName(prof as Profile | undefined)!
      if (!a.avatarUrl) a.avatarUrl = p.avatar_url ?? prof?.avatar_url ?? null
      // Same person listed twice in one game (shouldn't happen): merge their box scores.
      const rows = c.players.filter((x) => playerKey(x) === key)
      const b = rows.map((x) => boxes.get(x.id)).filter((x): x is NonNullable<typeof x> => Boolean(x))
      a.mp += 1
      a.totals.pts += b.reduce((s, x) => s + x.pts, 0)
      a.totals.ast += b.reduce((s, x) => s + x.ast, 0)
      a.totals.reb += b.reduce((s, x) => s + x.reb, 0)
      a.totals.ft += b.reduce((s, x) => s + x.ftm, 0)
      a.totals.threePt += b.reduce((s, x) => s + x.tpm, 0)
      a.totals.twoPt += b.reduce((s, x) => s + x.fg2m, 0)
      a.totals.stl += b.reduce((s, x) => s + x.stl, 0)
      a.totals.blk += b.reduce((s, x) => s + x.blk, 0)
      a.totals.tov += b.reduce((s, x) => s + x.tov, 0)
      a.totals.pf += b.reduce((s, x) => s + x.pf, 0)
      a.fgm += b.reduce((s, x) => s + x.fgm, 0)
      a.fga += b.reduce((s, x) => s + x.fga, 0)
      const r = resultFor(p.side, c)
      if (r === 'W') { a.w += 1; a.decided.push('W') }
      else if (r === 'L') { a.l += 1; a.decided.push('L') }
      else a.ties += 1

      // Fair ranking: weight this game by its verification status.
      const status = gameVerification(g)
      const wt = VERIFICATION_WEIGHTS[status]
      a.counts[status] += 1
      a.statuses.push(status)
      a.weight += wt
      if (r !== 'T') a.decidedWeight += wt
      if (r === 'W') a.wWeight += wt
      const gameStats: Record<PlayerStatKey, number> = {
        pts: b.reduce((s, x) => s + x.pts, 0), ast: b.reduce((s, x) => s + x.ast, 0), reb: b.reduce((s, x) => s + x.reb, 0),
        ft: b.reduce((s, x) => s + x.ftm, 0), threePt: b.reduce((s, x) => s + x.tpm, 0), twoPt: b.reduce((s, x) => s + x.fg2m, 0),
        stl: b.reduce((s, x) => s + x.stl, 0), blk: b.reduce((s, x) => s + x.blk, 0), tov: b.reduce((s, x) => s + x.tov, 0),
        pf: b.reduce((s, x) => s + x.pf, 0),
      }
      for (const k of PLAYER_STAT_KEYS) a.wTotals[k] += gameStats[k] * wt
      a.wFgm += b.reduce((s, x) => s + x.fgm, 0) * wt
      a.wFga += b.reduce((s, x) => s + x.fga, 0) * wt
      const mins = trackedGameMinutes(g)
      if (mins === null) a.allTimed = false
      else { a.minutes += mins; a.wMinutes += mins * wt }
    }
  }

  const minGames = normalizeMinGames(options.minGames)
  // One rate basis for the whole board so rows stay comparable: per-36 only when every
  // completed game in scope has tracked clock minutes, otherwise per-game for everyone.
  const boardTimed = done.length > 0 && done.every((g) => trackedGameMinutes(g) !== null)

  return [...acc.values()].filter((a) => a.mp >= minGames).map((a): CourtPlayerStanding => {
    const stats = Object.fromEntries(PLAYER_STAT_KEYS.map((k) => [k, { total: a.totals[k], avg: avgOf(a.totals[k], a.mp) }])) as Record<PlayerStatKey, StatTotalAvg>
    return {
      key: a.key, userId: a.userId, name: a.name, avatarUrl: a.avatarUrl,
      mp: a.mp, w: a.w, l: a.l, ties: a.ties, pct: winPct(a.w, a.l),
      totalPts: a.totals.pts, ppg: stats.pts.avg, fgm: a.fgm, fga: a.fga, fgPct: a.fga === 0 ? null : round1((a.fgm / a.fga) * 100), stats,
      form: a.decided.slice(-5),
      ...rankFields(a, boardTimed),
    }
  }).sort((x, y) => y.rankPct - x.rankPct || y.rankPpg - x.rankPpg || y.w - x.w || byName(x.name, y.name) || x.key.localeCompare(y.key))
}

/** Re-rank a player leaderboard by a stat category: verification-weighted rate desc, per-game avg desc, wins desc, name asc. */
export function sortPlayerStandingsByStat(rows: CourtPlayerStanding[], stat: PlayerStatKey): CourtPlayerStanding[] {
  return [...rows].sort((x, y) =>
    (y.rankRates?.[stat] ?? y.stats[stat].avg) - (x.rankRates?.[stat] ?? x.stats[stat].avg)
    || y.stats[stat].avg - x.stats[stat].avg
    || y.w - x.w
    || byName(x.name, y.name)
    || x.key.localeCompare(y.key))
}

/** Courts/venues ranked by completed games, then unique players, then name. */
export function computeCourtStandings(games: StandingsGame[], gamePlayers: StandingsPlayer[], events: StandingsEvent[]): CourtStanding[] {
  const done = completedSorted(games)
  const ctx = buildContexts(done, gamePlayers, events)
  const acc = new Map<string, { court: string; mp: number; players: Set<string>; pts: number; last: string | null; lastT: number }>()
  for (const g of done) {
    const k = courtKey(g.court_name)
    let a = acc.get(k)
    if (!a) { a = { court: courtLabel(g.court_name), mp: 0, players: new Set(), pts: 0, last: null, lastT: -1 }; acc.set(k, a) }
    const c = ctx.get(g.id)!
    a.mp += 1
    a.pts += c.homeScore + c.awayScore
    for (const p of c.players) { const pk = playerKey(p); if (pk) a.players.add(pk) }
    const t = playedTime(g)
    if (t >= a.lastT) { a.lastT = t; a.last = g.played_at }
  }
  return [...acc.values()]
    .map((a) => ({ court: a.court, mp: a.mp, players: a.players.size, avgPts: avgOf(a.pts, a.mp), lastPlayedAt: a.last }))
    .sort((x, y) => y.mp - x.mp || y.players - x.players || byName(x.court, y.court))
}

/**
 * Team standings, built only from real named sides.
 *
 * A game stores a single team_id (the team it was logged under) and does not say which
 * side that team played on, so W/L cannot be attributed to team_id alone. Instead each
 * side that has a custom label (home_label / away_label, e.g. "Younger Guys") is a team
 * entry; when the label matches a saved team name (case-insensitive) the entry uses that
 * saved team's id and name. Unlabelled "Home"/"Away" sides are not teams and are skipped.
 * Each named side gets its W/L from that game's final score.
 */
export function computeTeamStandings(
  teams: Pick<Team, 'id' | 'name'>[],
  games: StandingsGame[],
  gamePlayers: StandingsPlayer[],
  events: StandingsEvent[],
): TeamStanding[] {
  const done = completedSorted(games)
  const ctx = buildContexts(done, gamePlayers, events)
  const teamByName = new Map(teams.map((t) => [t.name.trim().replace(/\s+/g, ' ').toLowerCase(), t]))

  interface Acc { teamId: string; name: string; mp: number; w: number; l: number; ties: number; pf: number; pa: number; decided: FormResult[] }
  const acc = new Map<string, Acc>()

  const addSide = (g: StandingsGame, side: Side) => {
    const label = ((side === 'home' ? g.home_label : g.away_label) ?? '').trim().replace(/\s+/g, ' ')
    if (!label) return
    const saved = teamByName.get(label.toLowerCase())
    const key = saved ? 't:' + saved.id : 'l:' + label.toLowerCase()
    let a = acc.get(key)
    if (!a) { a = { teamId: saved ? saved.id : key, name: saved ? saved.name : label, mp: 0, w: 0, l: 0, ties: 0, pf: 0, pa: 0, decided: [] }; acc.set(key, a) }
    const c = ctx.get(g.id)!
    a.mp += 1
    a.pf += side === 'home' ? c.homeScore : c.awayScore
    a.pa += side === 'home' ? c.awayScore : c.homeScore
    const r = resultFor(side, c)
    if (r === 'W') { a.w += 1; a.decided.push('W') }
    else if (r === 'L') { a.l += 1; a.decided.push('L') }
    else a.ties += 1
  }

  for (const g of done) {
    const h = (g.home_label ?? '').trim().toLowerCase()
    const aw = (g.away_label ?? '').trim().toLowerCase()
    addSide(g, 'home')
    // Same label on both sides of one game would be the same team twice; count once.
    if (!(h && h === aw)) addSide(g, 'away')
  }

  return [...acc.values()].map((a): TeamStanding => ({
    teamId: a.teamId, name: a.name, mp: a.mp, w: a.w, l: a.l, ties: a.ties,
    pct: winPct(a.w, a.l), ptsFor: a.pf, ptsAgainst: a.pa, diff: a.pf - a.pa,
    form: a.decided.slice(-5),
  })).sort((x, y) => y.pct - x.pct || y.w - x.w || y.diff - x.diff || byName(x.name, y.name))
}


/** Re-rank players by verification-weighted field-goal percentage (players with 0 FGA sort last), then raw FG%, FGM desc, PPG desc. */
export function sortPlayerStandingsByFgPct(rows: CourtPlayerStanding[]): CourtPlayerStanding[] {
  return [...rows].sort((x, y) => {
    const xp = x.rankFgPct ?? x.fgPct ?? -1
    const yp = y.rankFgPct ?? y.fgPct ?? -1
    return yp - xp || (y.fgPct ?? -1) - (x.fgPct ?? -1) || y.fgm - x.fgm || y.ppg - x.ppg || byName(x.name, y.name) || x.key.localeCompare(y.key)
  })
}

export type StandingsTimeRange = 'all' | '30d' | '7d'

/** Filter games by recency relative to nowMs (all / last 30 days / last 7 days). */
export function filterGamesByTimeRange<G extends StandingsGame>(
  games: G[],
  range: StandingsTimeRange,
  nowMs = Date.now(),
): G[] {
  if (range === 'all') return games
  const days = range === '7d' ? 7 : 30
  const cutoff = nowMs - days * 24 * 60 * 60 * 1000
  return games.filter((g) => playedTime(g) >= cutoff)
}

export interface CourtActivity {
  courtKey: string
  court: string
  completedGames: number
  liveGames: number
  uniquePlayers: number
  avgPts: number
  lastPlayedAt: string | null
  kingOfCourt: CourtPlayerStanding | null
  topPerformers: CourtPlayerStanding[]
}

/**
 * Computes real per-court activity and top performers (King of the Court) keyed by courtKey().
 * Only real local games are counted — courts with zero completed games have kingOfCourt: null.
 */
export function computeCourtActivityMap(
  games: StandingsGame[],
  gamePlayers: StandingsPlayer[],
  events: StandingsEvent[],
  options: CourtPlayerOptions = {},
): Map<string, CourtActivity> {
  const standings = computeCourtStandings(games, gamePlayers, events)
  const liveCount = new Map<string, number>()
  const liveLabel = new Map<string, string>()

  for (const g of games) {
    if (g.status === 'live') {
      const k = courtKey(g.court_name)
      liveCount.set(k, (liveCount.get(k) ?? 0) + 1)
      if (!liveLabel.has(k)) liveLabel.set(k, courtLabel(g.court_name))
    }
  }

  const map = new Map<string, CourtActivity>()
  for (const s of standings) {
    const k = courtKey(s.court)
    const players = computeCourtPlayerStandings(games, gamePlayers, events, s.court, options)
    map.set(k, {
      courtKey: k,
      court: s.court,
      completedGames: s.mp,
      liveGames: liveCount.get(k) ?? 0,
      uniquePlayers: s.players,
      avgPts: s.avgPts,
      lastPlayedAt: s.lastPlayedAt,
      kingOfCourt: players[0] ?? null,
      topPerformers: players.slice(0, 3),
    })
  }

  // Also include courts that currently only have a live game
  for (const [k, count] of liveCount.entries()) {
    if (!map.has(k)) {
      map.set(k, {
        courtKey: k,
        court: liveLabel.get(k) ?? UNLISTED_COURT,
        completedGames: 0,
        liveGames: count,
        uniquePlayers: 0,
        avgPts: 0,
        lastPlayedAt: null,
        kingOfCourt: null,
        topPerformers: [],
      })
    }
  }

  return map
}
