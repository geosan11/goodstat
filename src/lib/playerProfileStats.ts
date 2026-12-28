// Player Stats & Match Log (Flashscore-inspired), computed client-side from real local
// Dexie rows only (games, game_players, game_events, teams, team_members, profiles).
// No invented data. Free throws are stored as 'ft_made' events and always shown as FT.
import { boxScores, sumBoxScores, teamPoints } from './stats'
import { UNLISTED_COURT, courtKey } from './standings'
import type { Game, GameEvent, GamePlayer, GameVerificationStatus, Profile, Side, Team, TeamMember } from './types'

export type MatchResult = 'W' | 'L' | 'T'

export type ProfileStatKey = 'pts' | 'reb' | 'ast' | 'ft' | 'twoPt' | 'threePt' | 'stl' | 'blk' | 'tov' | 'pf'
export const PROFILE_STAT_KEYS: readonly ProfileStatKey[] = ['pts', 'reb', 'ast', 'ft', 'twoPt', 'threePt', 'stl', 'blk', 'tov', 'pf']

export type ProfileStatLine = Record<ProfileStatKey, number>

export interface ShootingSplits {
  fgm: number
  fga: number
  fgPct: number | null
  fg2m: number
  fg2a: number
  fg2Pct: number | null
  tpm: number
  tpa: number
  tpPct: number | null
  ftm: number
  fta: number
  ftPct: number | null
}

export interface PlayerProfileHeader {
  /** Canonical identity key: 'u:<user_id>' for linked players, 'n:<name>' for guests. */
  key: string
  userId: string | null
  displayName: string
  handle: string | null
  avatarUrl: string | null
  /** Profile position, e.g. 'SF'. */
  position: string | null
  jerseyNumber: number | null
  /** Court where the player has completed the most games (ties -> most recent). */
  homeCourt: string | null
  /** Saved team (team_members / owned team), else most recent named side. */
  currentTeamName: string | null
}

export interface PlayerMatchLogEntry {
  gameId: string
  verification_status?: GameVerificationStatus
  playedAt: string
  /** 'DD.MM.' */
  dateLabel: string
  courtName: string
  side: Side
  playerSideLabel: string
  opponentSideLabel: string
  playerSideScore: number
  opponentSideScore: number
  result: MatchResult
  /** Total game clock 'MM:SS' when the game recorded elapsed time > 0. */
  elapsedLabel: string | null
  stats: ProfileStatLine
  oreb: number
  dreb: number
  shooting: ShootingSplits
  /** 1-decimal impact rating 0.0-10.0, or null when nothing was logged for the player. */
  rating: number | null
  /** Number of non-voided events logged for the player in this game. */
  loggedEvents: number
}

export interface PlayerCareerStats {
  gamesPlayed: number
  wins: number
  losses: number
  ties: number
  /** wins / (wins + losses); 0 when no decided games. */
  winPct: number
  totals: ProfileStatLine
  averages: ProfileStatLine
  orebTotal: number
  drebTotal: number
  orpg: number
  drpg: number
  shooting: ShootingSplits
  avgRating: number | null
  highs: { pts: number; reb: number; ast: number; ft: number }
}

export interface PlayerCourtBreakdown {
  courtName: string
  gamesPlayed: number
  wins: number
  losses: number
  ties: number
  ppg: number
  apg: number
  rpg: number
  lastPlayedAt: string | null
}

export interface PlayerTeamBreakdown {
  teamName: string
  gamesPlayed: number
  wins: number
  losses: number
  ties: number
  ppg: number
}

export interface PlayerProfileStats {
  /** False when the key resolves to nobody with completed games and no profile. */
  found: boolean
  header: PlayerProfileHeader
  matches: PlayerMatchLogEntry[]
  career: PlayerCareerStats
  courts: PlayerCourtBreakdown[]
  teamsPlayed: PlayerTeamBreakdown[]
}

export interface PlayerProfileInput {
  /** 'u:<id>', 'n:<name>', a bare profile/user id, or a bare display name. */
  playerKey: string
  games: Game[]
  gamePlayers: GamePlayer[]
  gameEvents: GameEvent[]
  teams?: Team[]
  profiles?: Profile[]
  teamMembers?: TeamMember[]
}

const round1 = (n: number) => Math.round(n * 10) / 10
const round3 = (n: number) => Math.round(n * 1000) / 1000
const avgOf = (total: number, n: number) => (n === 0 ? 0 : round1(total / n))
const pctOf = (made: number, att: number) => (att === 0 ? null : round1((made / att) * 100))
const norm = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
const clean = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ')
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' })

const emptyLine = (): ProfileStatLine => ({ pts: 0, reb: 0, ast: 0, ft: 0, twoPt: 0, threePt: 0, stl: 0, blk: 0, tov: 0, pf: 0 })

const playedTime = (g: Pick<Game, 'played_at' | 'created_at'>) => {
  const t = Date.parse(g.played_at || g.created_at || '')
  return Number.isFinite(t) ? t : 0
}

/** 'DD.MM.' in the device's local time zone; falls back to created_at. */
export function formatDateLabel(g: Pick<Game, 'played_at' | 'created_at'>): string {
  const t = playedTime(g)
  if (!t) return '—'
  const d = new Date(t)
  return String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.'
}

/** Sum of settled per-period elapsed seconds for a game. */
export function gameElapsedSeconds(g: Pick<Game, 'period_elapsed_seconds'>): number {
  const arr = Array.isArray(g.period_elapsed_seconds) ? g.period_elapsed_seconds : []
  return arr.reduce((s, v) => { const n = Number(v); return s + (Number.isFinite(n) && n > 0 ? n : 0) }, 0)
}

export function formatElapsed(seconds: number): string | null {
  const total = Math.round(seconds)
  if (!(total > 0)) return null
  const m = Math.floor(total / 60)
  const s = total % 60
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0')
}

/** Real basketball efficiency: pts + reb + ast + stl + blk - tov - 0.5*pf. */
export function efficiency(s: Pick<ProfileStatLine, 'pts' | 'reb' | 'ast' | 'stl' | 'blk' | 'tov' | 'pf'>): number {
  return s.pts + s.reb + s.ast + s.stl + s.blk - s.tov - 0.5 * s.pf
}

/**
 * Maps EFF onto the rating scale: rating = 5 + EFF / 11, clamped to 0.0-10.0.
 * EFF 22 (e.g. 14p/5r/3a) -> 7.0; an elite EFF ~40-53 -> ~8.6-9.8.
 */
export function ratingFromEfficiency(eff: number): number {
  return round1(Math.min(10, Math.max(0, 5 + eff / 11)))
}

export function ratingTier(rating: number | null): 'elite' | 'great' | 'good' | 'low' | 'none' {
  if (rating === null) return 'none'
  if (rating >= 8) return 'elite'
  if (rating >= 7) return 'great'
  if (rating >= 6) return 'good'
  return 'low'
}

interface Resolved { key: string; userId: string | null; nameKey: string | null }

function profileName(p: Profile | undefined): string | null {
  if (!p) return null
  return clean(p.display_name) || (p.handle ? '@' + p.handle : null)
}

/** Works out whether a key names a linked user or a guest name, and which guest name belongs to it. */
function resolveKey(raw: string, profiles: Profile[], gamePlayers: GamePlayer[]): Resolved {
  const key = raw.trim()
  if (key.startsWith('n:')) { const n = norm(key.slice(2)); return { key: 'n:' + n, userId: null, nameKey: n || null } }
  const explicitUser = key.startsWith('u:')
  const id = explicitUser ? key.slice(2) : key
  const prof = profiles.find((p) => p.id === id)
  const linked = explicitUser || Boolean(prof) || gamePlayers.some((p) => p.user_id === id)
  if (linked && id) {
    const names = new Set<string>()
    if (prof) { if (norm(prof.display_name)) names.add(norm(prof.display_name)) }
    for (const p of gamePlayers) if (p.user_id === id && norm(p.guest_name)) names.add(norm(p.guest_name))
    // Only merge guest rows by name when the name is unambiguous for this user.
    return { key: 'u:' + id, userId: id, nameKey: names.size === 1 ? [...names][0]! : null }
  }
  const n = norm(key)
  return { key: 'n:' + n, userId: null, nameKey: n || null }
}

function rowMatches(p: GamePlayer, r: Resolved): boolean {
  if (r.userId) {
    if (p.user_id === r.userId) return true
    // Guest rows under the linked player's own name (pickup games before sign-in).
    return !p.user_id && r.nameKey !== null && norm(p.guest_name) === r.nameKey
  }
  return !p.user_id && r.nameKey !== null && norm(p.guest_name) === r.nameKey
}

export function computePlayerProfileStats(input: PlayerProfileInput): PlayerProfileStats {
  const teams = input.teams ?? []
  const profiles = input.profiles ?? []
  const members = input.teamMembers ?? []
  const r = resolveKey(input.playerKey ?? '', profiles, input.gamePlayers)

  const done = input.games
    .filter((g) => g.status === 'completed' && !g.is_forfeit)
    .sort((a, b) => playedTime(a) - playedTime(b) || a.id.localeCompare(b.id))

  const playersByGame = new Map<string, GamePlayer[]>()
  for (const p of input.gamePlayers) {
    const list = playersByGame.get(p.game_id)
    if (list) list.push(p); else playersByGame.set(p.game_id, [p])
  }
  const eventsByGame = new Map<string, GameEvent[]>()
  for (const e of input.gameEvents) {
    const list = eventsByGame.get(e.game_id)
    if (list) list.push(e); else eventsByGame.set(e.game_id, [e])
  }

  const matchesOldFirst: PlayerMatchLogEntry[] = []
  let latestRow: GamePlayer | null = null
  let latestNamedSide: string | null = null
  let anySeen = false

  for (const g of done) {
    const gp = playersByGame.get(g.id) ?? []
    const mine = gp.filter((p) => rowMatches(p, r))
    if (mine.length === 0) continue
    anySeen = true
    const me = mine[0]!
    latestRow = me
    const ev = eventsByGame.get(g.id) ?? []
    const side = me.side

    let homeScore: number
    let awayScore: number
    if (ev.length > 0) {
      const home = new Set(gp.filter((p) => p.side === 'home').map((p) => p.id))
      const away = new Set(gp.filter((p) => p.side === 'away').map((p) => p.id))
      homeScore = Math.max(0, teamPoints(ev, home))
      awayScore = Math.max(0, teamPoints(ev, away))
    } else {
      // Synced game whose events are not on this device: use the stored final score.
      homeScore = g.home_score ?? 0
      awayScore = g.away_score ?? 0
    }
    const playerSideScore = side === 'home' ? homeScore : awayScore
    const opponentSideScore = side === 'home' ? awayScore : homeScore
    const result: MatchResult = playerSideScore > opponentSideScore ? 'W' : playerSideScore < opponentSideScore ? 'L' : 'T'

    const homeLabel = clean(g.home_label) || 'Home'
    const awayLabel = clean(g.away_label) || 'Away'
    const myLabel = side === 'home' ? clean(g.home_label) : clean(g.away_label)
    if (myLabel) latestNamedSide = myLabel

    const ids = mine.map((p) => p.id)
    const boxes = boxScores(ev, ids)
    const b = sumBoxScores(ids.map((id) => boxes.get(id)!).filter(Boolean))
    const stats: ProfileStatLine = {
      pts: b.pts, reb: b.reb, ast: b.ast, ft: b.ftm, twoPt: b.fg2m, threePt: b.tpm,
      stl: b.stl, blk: b.blk, tov: b.tov, pf: b.pf,
    }
    const idSet = new Set(ids)
    const loggedEvents = ev.filter((e) => !e.voided && idSet.has(e.game_player_id)).length
    const rating = loggedEvents > 0 ? ratingFromEfficiency(efficiency(stats)) : null

    matchesOldFirst.push({
      gameId: g.id,
      verification_status: g.verification_status ?? 'self_logged',
      playedAt: g.played_at || g.created_at,
      dateLabel: formatDateLabel(g),
      courtName: clean(g.court_name) || UNLISTED_COURT,
      side,
      playerSideLabel: side === 'home' ? homeLabel : awayLabel,
      opponentSideLabel: side === 'home' ? awayLabel : homeLabel,
      playerSideScore,
      opponentSideScore,
      result,
      elapsedLabel: formatElapsed(gameElapsedSeconds(g)),
      stats,
      oreb: b.reb_off,
      dreb: b.reb_def,
      shooting: {
        fgm: b.fgm,
        fga: b.fga,
        fgPct: b.fg_pct,
        fg2m: b.fg2m,
        fg2a: b.fg2a,
        fg2Pct: b.fg2_pct,
        tpm: b.tpm,
        tpa: b.tpa,
        tpPct: b.tp_pct,
        ftm: b.ftm,
        fta: b.fta,
        ftPct: b.ft_pct,
      },
      rating,
      loggedEvents,
    })
  }

  const matches = [...matchesOldFirst].reverse()

  // Career
  const totals = emptyLine()
  const highs = { pts: 0, reb: 0, ast: 0, ft: 0 }
  let wins = 0, losses = 0, ties = 0
  let orebTotal = 0, drebTotal = 0
  let fgm = 0, fga = 0, fg2m = 0, fg2a = 0, tpm = 0, tpa = 0, ftm = 0, fta = 0
  const ratings: number[] = []
  for (const m of matchesOldFirst) {
    for (const k of PROFILE_STAT_KEYS) totals[k] += m.stats[k]
    orebTotal += m.oreb
    drebTotal += m.dreb
    fgm += m.shooting.fgm
    fga += m.shooting.fga
    fg2m += m.shooting.fg2m
    fg2a += m.shooting.fg2a
    tpm += m.shooting.tpm
    tpa += m.shooting.tpa
    ftm += m.shooting.ftm
    fta += m.shooting.fta
    highs.pts = Math.max(highs.pts, m.stats.pts)
    highs.reb = Math.max(highs.reb, m.stats.reb)
    highs.ast = Math.max(highs.ast, m.stats.ast)
    highs.ft = Math.max(highs.ft, m.stats.ft)
    if (m.result === 'W') wins++
    else if (m.result === 'L') losses++
    else ties++
    if (m.rating !== null) ratings.push(m.rating)
  }
  const gp = matchesOldFirst.length
  const averages = emptyLine()
  for (const k of PROFILE_STAT_KEYS) averages[k] = avgOf(totals[k], gp)
  const career: PlayerCareerStats = {
    gamesPlayed: gp, wins, losses, ties,
    winPct: wins + losses === 0 ? 0 : round3(wins / (wins + losses)),
    totals, averages,
    orebTotal,
    drebTotal,
    orpg: avgOf(orebTotal, gp),
    drpg: avgOf(drebTotal, gp),
    shooting: {
      fgm,
      fga,
      fgPct: pctOf(fgm, fga),
      fg2m,
      fg2a,
      fg2Pct: pctOf(fg2m, fg2a),
      tpm,
      tpa,
      tpPct: pctOf(tpm, tpa),
      ftm,
      fta,
      ftPct: pctOf(ftm, fta),
    },
    avgRating: ratings.length ? round1(ratings.reduce((a, x) => a + x, 0) / ratings.length) : null,
    highs,
  }

  // Courts (oldest first so the last write is the most recent game)
  interface CourtAcc extends PlayerCourtBreakdown { pts: number; ast: number; reb: number; key: string; lastTime: number }
  const courtAcc = new Map<string, CourtAcc>()
  for (const m of matchesOldFirst) {
    const k = courtKey(m.courtName === UNLISTED_COURT ? null : m.courtName)
    let c = courtAcc.get(k)
    if (!c) { c = { key: k, courtName: m.courtName, gamesPlayed: 0, wins: 0, losses: 0, ties: 0, ppg: 0, apg: 0, rpg: 0, lastPlayedAt: null, pts: 0, ast: 0, reb: 0, lastTime: 0 }; courtAcc.set(k, c) }
    c.gamesPlayed++
    if (m.result === 'W') c.wins++; else if (m.result === 'L') c.losses++; else c.ties++
    c.pts += m.stats.pts; c.ast += m.stats.ast; c.reb += m.stats.reb
    c.lastPlayedAt = m.playedAt
    c.lastTime = Date.parse(m.playedAt) || 0
  }
  const courts: PlayerCourtBreakdown[] = [...courtAcc.values()]
    .sort((a, b) => b.gamesPlayed - a.gamesPlayed || b.lastTime - a.lastTime || byName(a.courtName, b.courtName))
    .map((c) => ({ courtName: c.courtName, gamesPlayed: c.gamesPlayed, wins: c.wins, losses: c.losses, ties: c.ties, ppg: avgOf(c.pts, c.gamesPlayed), apg: avgOf(c.ast, c.gamesPlayed), rpg: avgOf(c.reb, c.gamesPlayed), lastPlayedAt: c.lastPlayedAt }))
  const homeCourt = courts.length
    ? [...courtAcc.values()].sort((a, b) => b.gamesPlayed - a.gamesPlayed || b.lastTime - a.lastTime)[0]!.courtName
    : null

  // Named teams / sides the player played for
  const teamByName = new Map(teams.map((t) => [norm(t.name), t]))
  interface TeamAcc extends PlayerTeamBreakdown { pts: number }
  const teamAcc = new Map<string, TeamAcc>()
  for (const m of matchesOldFirst) {
    const label = m.playerSideLabel
    if (label === (m.side === 'home' ? 'Home' : 'Away')) {
      // Unnamed side: only count when the label was actually set to "Home"/"Away".
      const g = done.find((x) => x.id === m.gameId)
      const raw = m.side === 'home' ? g?.home_label : g?.away_label
      if (!clean(raw)) continue
    }
    const saved = teamByName.get(norm(label))
    const k = saved ? 't:' + saved.id : 'l:' + norm(label)
    let t = teamAcc.get(k)
    if (!t) { t = { teamName: saved ? saved.name : label, gamesPlayed: 0, wins: 0, losses: 0, ties: 0, ppg: 0, pts: 0 }; teamAcc.set(k, t) }
    t.gamesPlayed++
    if (m.result === 'W') t.wins++; else if (m.result === 'L') t.losses++; else t.ties++
    t.pts += m.stats.pts
  }
  const teamsPlayed: PlayerTeamBreakdown[] = [...teamAcc.values()]
    .sort((a, b) => b.gamesPlayed - a.gamesPlayed || byName(a.teamName, b.teamName))
    .map((t) => ({ teamName: t.teamName, gamesPlayed: t.gamesPlayed, wins: t.wins, losses: t.losses, ties: t.ties, ppg: avgOf(t.pts, t.gamesPlayed) }))

  // Header
  const prof = r.userId ? profiles.find((p) => p.id === r.userId) : undefined
  const rowName = latestRow ? clean(latestRow.guest_name) : ''
  const displayName = rowName || profileName(prof) || (r.userId ? '' : clean((input.playerKey ?? '').replace(/^n:/, ''))) || 'Player'
  const avatarUrl = prof?.avatar_url ?? ([...matchesOldFirst].reverse().map((m) => {
    const rows = (playersByGame.get(m.gameId) ?? []).filter((p) => rowMatches(p, r))
    return rows.find((p) => p.avatar_url)?.avatar_url ?? null
  }).find(Boolean) ?? null)
  const jerseyNumber = prof?.jersey_number ?? ([...matchesOldFirst].reverse().map((m) => {
    const rows = (playersByGame.get(m.gameId) ?? []).filter((p) => rowMatches(p, r))
    return rows.find((p) => p.jersey_number !== null && p.jersey_number !== undefined)?.jersey_number ?? null
  }).find((j) => j !== null) ?? null)

  let currentTeamName: string | null = null
  if (r.userId) {
    const memberOf = members
      .filter((m) => m.user_id === r.userId)
      .sort((a, b) => (Date.parse(b.joined_at) || 0) - (Date.parse(a.joined_at) || 0))
    const owned = teams.filter((t) => t.owner_id === r.userId)
    const savedTeam = memberOf.map((m) => teams.find((t) => t.id === m.team_id)).find(Boolean) ?? owned[0]
    if (savedTeam) currentTeamName = savedTeam.name
  }
  if (!currentTeamName) currentTeamName = latestNamedSide

  return {
    found: anySeen || Boolean(prof),
    header: {
      key: r.key,
      userId: r.userId,
      displayName,
      handle: prof?.handle?.trim() || null,
      avatarUrl,
      position: prof?.position ?? null,
      jerseyNumber,
      homeCourt,
      currentTeamName,
    },
    matches,
    career,
    courts,
    teamsPlayed,
  }
}

export type TrendDirection = 'up' | 'down' | 'flat'

export interface StatTrend {
  /** Recent (last up to 5 games) value minus overall career value. Null when < 2 games or no attempts. */
  delta: number | null
  direction: TrendDirection
  /** Value over the recent window (average or percentage) when computable. */
  recent: number | null
}

export interface PlaystyleTag {
  label: string
  detail: string
}

export interface PlayerShowcase {
  playstyle: PlaystyleTag
  recentWindow: number
  hasTrend: boolean
  trendLabel: string | null
  trends: {
    ppg: StatTrend
    fgPct: StatTrend
    threePct: StatTrend
    ftPct: StatTrend
  }
}

function makeTrend(recent: number | null, career: number | null, threshold: number): StatTrend {
  if (recent === null || career === null) return { delta: null, direction: 'flat', recent }
  const delta = round1(recent - career)
  const direction: TrendDirection = delta >= threshold ? 'up' : delta <= -threshold ? 'down' : 'flat'
  return { delta, direction, recent }
}

/**
 * Computes an auto-earned Playstyle Tag and Last-5 Games form trends vs. career averages.
 * Pure, deterministic, and derived solely from real completed game rows.
 */
export function computePlayerShowcase(data: PlayerProfileStats): PlayerShowcase {
  const { career, matches } = data
  const { gamesPlayed, averages, shooting, orpg } = career

  let playstyle: PlaystyleTag
  if (gamesPlayed === 0) {
    playstyle = { label: 'Rookie', detail: 'No completed games yet' }
  } else if (shooting.tpPct !== null && shooting.tpPct >= 38 && shooting.tpa >= 3) {
    playstyle = { label: 'Sniper', detail: shooting.tpPct.toFixed(1) + '% 3PT' }
  } else if (averages.reb >= 6 || orpg >= 2) {
    playstyle = { label: 'Glass Cleaner', detail: averages.reb.toFixed(1) + ' RPG' }
  } else if (averages.ast >= 4) {
    playstyle = { label: 'Floor General', detail: averages.ast.toFixed(1) + ' APG' }
  } else if (averages.stl + averages.blk >= 2.5) {
    playstyle = { label: '2-Way Lock', detail: (averages.stl + averages.blk).toFixed(1) + ' STL+BLK' }
  } else if (averages.pts >= 15) {
    playstyle = { label: 'Bucket Getter', detail: averages.pts.toFixed(1) + ' PPG' }
  } else if (shooting.fgPct !== null && shooting.fgPct >= 55 && shooting.fga >= 5) {
    playstyle = { label: 'Efficiency King', detail: shooting.fgPct.toFixed(1) + '% FG' }
  } else {
    playstyle = { label: 'All-Around', detail: averages.pts.toFixed(1) + ' PPG · ' + averages.reb.toFixed(1) + ' RPG' }
  }

  // Only compare when there is a real baseline outside the recent window:
  // >5 games: Last 5 vs career; 4-5 games: Last 3 vs prior games; <=3 games: no trend pill.
  const useLast5 = gamesPlayed > 5 && matches.length > 5
  const useLast3 = !useLast5 && gamesPlayed >= 4 && matches.length >= 4
  const hasTrend = useLast5 || useLast3
  const recent = useLast5 ? matches.slice(0, 5) : useLast3 ? matches.slice(0, 3) : matches.slice(0, 5)
  const recentWindow = recent.length

  if (!hasTrend) {
    const empty: StatTrend = { delta: null, direction: 'flat', recent: null }
    return {
      playstyle,
      recentWindow,
      hasTrend: false,
      trendLabel: null,
      trends: { ppg: empty, fgPct: empty, threePct: empty, ftPct: empty },
    }
  }

  const sumWindow = (list: PlayerMatchLogEntry[]) => {
    let pts = 0, fgm = 0, fga = 0, tpm = 0, tpa = 0, ftm = 0, fta = 0
    for (const m of list) {
      pts += m.stats.pts
      fgm += m.shooting.fgm
      fga += m.shooting.fga
      tpm += m.shooting.tpm
      tpa += m.shooting.tpa
      ftm += m.shooting.ftm
      fta += m.shooting.fta
    }
    return {
      ppg: avgOf(pts, list.length),
      fgPct: pctOf(fgm, fga),
      threePct: pctOf(tpm, tpa),
      ftPct: pctOf(ftm, fta),
    }
  }

  const rec = sumWindow(recent)
  const base = useLast5
    ? { ppg: averages.pts, fgPct: shooting.fgPct, threePct: shooting.tpPct, ftPct: shooting.ftPct }
    : sumWindow(matches.slice(3))

  return {
    playstyle,
    recentWindow,
    hasTrend: true,
    trendLabel: useLast5 ? 'Last 5 vs career' : 'Last 3 vs prior',
    trends: {
      ppg: makeTrend(rec.ppg, base.ppg, 0.5),
      fgPct: makeTrend(rec.fgPct, base.fgPct, 1.0),
      threePct: makeTrend(rec.threePct, base.threePct, 1.0),
      ftPct: makeTrend(rec.ftPct, base.ftPct, 1.0),
    },
  }
}
