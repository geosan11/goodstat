// "Most improved" form indicator: recent PPG vs earlier PPG, chronological.
// Form only, never an official ranking.
import { boxScores } from './stats'
import {
  ALL_COURTS, courtKey, isCompleted, normalizeMinGames, DEFAULT_MIN_GAMES,
} from './standings'
import type { Game, GameEvent, GamePlayer, Profile } from './types'

type MIGame = Pick<Game, 'id' | 'status' | 'court_name' | 'played_at'> & Partial<Pick<Game, 'created_at' | 'is_forfeit'>>
type MIPlayer = Pick<GamePlayer, 'id' | 'game_id' | 'user_id' | 'guest_name'> & Partial<Pick<GamePlayer, 'avatar_url'>>
type MIEvent = Pick<GameEvent, 'game_id' | 'game_player_id' | 'event_type' | 'voided'>

export interface MostImprovedRow {
  key: string
  userId: string | null
  name: string
  avatarUrl: string | null
  games: number
  recentGames: number
  earlierGames: number
  recentPpg: number
  earlierPpg: number
  /** recentPpg - earlierPpg, 1 decimal, always > 0 for listed rows. */
  delta: number
}

export interface MostImprovedOptions {
  profiles?: Pick<Profile, 'id' | 'display_name' | 'handle' | 'avatar_url'>[]
  minGames?: number
}

const round1 = (n: number) => Math.round(n * 10) / 10

/**
 * Split sizes for n chronological games:
 * - n >= 16: last 10 recent vs everything earlier
 * - 6 <= n <= 15: last 5 recent vs everything earlier
 * - minGames <= n <= 5: newer half (ceil(n/2)) vs older half (floor(n/2))
 */
export function improvementSplit(n: number): { recent: number; earlier: number } {
  if (n >= 16) return { recent: 10, earlier: n - 10 }
  if (n >= 6) return { recent: 5, earlier: n - 5 }
  const recent = Math.ceil(n / 2)
  return { recent, earlier: n - recent }
}

const playedTime = (g: MIGame) => {
  const t = Date.parse(g.played_at || g.created_at || '')
  return Number.isFinite(t) ? t : 0
}

function keyOf(p: MIPlayer): string | null {
  const name = (p.guest_name ?? '').trim()
  return p.user_id ? 'u:' + p.user_id : name ? 'n:' + name.toLowerCase() : null
}

export function computeMostImproved(
  games: MIGame[],
  gamePlayers: MIPlayer[],
  events: MIEvent[],
  courtName?: string | null,
  options: MostImprovedOptions = {},
): MostImprovedRow[] {
  const minGames = normalizeMinGames(options.minGames ?? DEFAULT_MIN_GAMES)
  const filterAll = !courtName || courtName.trim() === '' || courtName.trim().toLowerCase() === ALL_COURTS.toLowerCase()
  const wanted = filterAll ? null : courtKey(courtName)
  const done = games
    .filter((g) => isCompleted(g) && (wanted === null || courtKey(g.court_name) === wanted))
    .sort((a, b) => playedTime(a) - playedTime(b) || a.id.localeCompare(b.id))
  const profiles = new Map((options.profiles ?? []).map((p) => [p.id, p]))

  interface Acc { key: string; userId: string | null; name: string; avatarUrl: string | null; pts: number[] }
  const acc = new Map<string, Acc>()

  for (const g of done) {
    const inGame = gamePlayers.filter((p) => p.game_id === g.id)
    const gameEvents = events.filter((e) => e.game_id === g.id)
    const boxes = boxScores(gameEvents, inGame.map((p) => p.id))
    const seen = new Set<string>()
    for (const p of inGame) {
      const key = keyOf(p)
      if (!key || seen.has(key)) continue
      seen.add(key)
      const prof = p.user_id ? profiles.get(p.user_id) : undefined
      const guest = (p.guest_name ?? '').trim()
      const profileName = prof ? (prof.display_name?.trim() || (prof.handle ? '@' + prof.handle : '')) : ''
      let a = acc.get(key)
      if (!a) {
        a = { key, userId: p.user_id ?? null, name: guest || profileName || 'Player', avatarUrl: p.avatar_url ?? prof?.avatar_url ?? null, pts: [] }
        acc.set(key, a)
      }
      const pts = inGame.filter((x) => keyOf(x) === key).reduce((s, x) => s + (boxes.get(x.id)?.pts ?? 0), 0)
      a.pts.push(pts)
    }
  }

  const out: MostImprovedRow[] = []
  for (const a of acc.values()) {
    const n = a.pts.length
    if (n < minGames) continue
    const { recent, earlier } = improvementSplit(n)
    if (earlier < 1 || recent < 1) continue
    const recentPts = a.pts.slice(n - recent)
    const earlierPts = a.pts.slice(0, n - recent)
    const recentPpg = round1(recentPts.reduce((s, x) => s + x, 0) / recent)
    const earlierPpg = round1(earlierPts.reduce((s, x) => s + x, 0) / earlier)
    const delta = round1(recentPpg - earlierPpg)
    if (delta <= 0) continue
    out.push({
      key: a.key, userId: a.userId, name: a.name, avatarUrl: a.avatarUrl,
      games: n, recentGames: recent, earlierGames: earlier, recentPpg, earlierPpg, delta,
    })
  }
  return out.sort((x, y) => y.delta - x.delta || y.recentPpg - x.recentPpg || x.name.localeCompare(y.name) || x.key.localeCompare(y.key))
}

export function formatImprovement(row: Pick<MostImprovedRow, 'delta' | 'recentPpg' | 'earlierPpg'>): string {
  return '+' + row.delta.toFixed(1) + ' PPG · ' + row.recentPpg.toFixed(1) + ' vs ' + row.earlierPpg.toFixed(1) + ' earlier'
}
