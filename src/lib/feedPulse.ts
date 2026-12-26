import { boxScores } from './stats'
import type { FeedPost, Game, GameEvent, GamePlayer, Profile } from './types'

export interface HotCourtPulse {
  courtName: string
  runsCount: number
  postsCount: number
}

export interface WeeklyMoverPulse {
  playerKey: string
  name: string
  ppg: number
  fgPct: number | null
  games: number
}

export interface FeedPulseData {
  runsLast7Days: number
  hotCourts: HotCourtPulse[]
  topMover: WeeklyMoverPulse | null
}

const DAY_MS = 86400000

/**
 * Computes compact daily-visit pulse metrics strictly from local Dexie rows.
 * Zero invented data: empty arrays / null when no local games or posts exist.
 */
export function computeFeedPulse(input: {
  games: Game[]
  gamePlayers: GamePlayer[]
  gameEvents: GameEvent[]
  posts: FeedPost[]
  profiles?: Profile[]
  now?: number
}): FeedPulseData {
  const now = input.now ?? Date.now()
  const weekCutoff = now - 7 * DAY_MS

  const completed = input.games.filter((g) => g.status === 'completed' && !g.is_forfeit)
  const recentCompleted = completed.filter((g) => {
    const t = Date.parse(g.played_at)
    return !Number.isNaN(t) && t >= weekCutoff
  })

  const runsLast7Days = recentCompleted.length

  // Hot Courts: rank by recent completed games (fallback to all completed games + non-deleted posts)
  const courtSource = recentCompleted.length > 0 ? recentCompleted : completed
  const courtMap = new Map<string, HotCourtPulse>()
  const ensureCourt = (raw: string | null | undefined) => {
    const name = (raw ?? '').trim()
    if (!name) return null
    const k = name.toLowerCase()
    let entry = courtMap.get(k)
    if (!entry) {
      entry = { courtName: name, runsCount: 0, postsCount: 0 }
      courtMap.set(k, entry)
    }
    return entry
  }

  for (const g of courtSource) {
    const c = ensureCourt(g.venue_name || g.court_name)
    if (c) c.runsCount++
  }
  for (const p of input.posts) {
    if (p.deleted_at) continue
    const t = Date.parse(p.created_at)
    if (!Number.isNaN(t) && t < weekCutoff && recentCompleted.length > 0) continue
    const c = ensureCourt(p.court_name)
    if (c) c.postsCount++
  }

  const hotCourts = [...courtMap.values()]
    .sort((a, b) => (b.runsCount * 2 + b.postsCount) - (a.runsCount * 2 + a.postsCount) || a.courtName.localeCompare(b.courtName))
    .slice(0, 3)

  // Weekly Mover / Top Efficiency from recent completed games (fallback to all completed games)
  const moverGames = recentCompleted.length > 0 ? recentCompleted : completed
  const moverIds = new Set(moverGames.map((g) => g.id))
  const eventsByGame = new Map<string, GameEvent[]>()
  for (const e of input.gameEvents) {
    if (e.voided || !moverIds.has(e.game_id)) continue
    let arr = eventsByGame.get(e.game_id)
    if (!arr) { arr = []; eventsByGame.set(e.game_id, arr) }
    arr.push(e)
  }

  const playersByGame = new Map<string, GamePlayer[]>()
  for (const p of input.gamePlayers) {
    if (!moverIds.has(p.game_id)) continue
    let arr = playersByGame.get(p.game_id)
    if (!arr) { arr = []; playersByGame.set(p.game_id, arr) }
    arr.push(p)
  }

  const acc = new Map<string, { playerKey: string; name: string; pts: number; fgm: number; fga: number; games: Set<string> }>()
  for (const g of moverGames) {
    const gp = playersByGame.get(g.id) ?? []
    const ev = eventsByGame.get(g.id) ?? []
    const boxes = boxScores(ev, gp.map((p) => p.id))
    for (const p of gp) {
      const box = boxes.get(p.id)
      if (!box || (box.pts === 0 && box.fga === 0)) continue
      const profileName = p.user_id
        ? input.profiles?.find((pr) => pr.id === p.user_id)?.display_name?.trim()
        : ''
      const name = p.guest_name?.trim() || profileName || 'Player'
      const playerKey = p.user_id ? 'u:' + p.user_id : 'n:' + name.toLowerCase()
      let row = acc.get(playerKey)
      if (!row) {
        row = { playerKey, name, pts: 0, fgm: 0, fga: 0, games: new Set() }
        acc.set(playerKey, row)
      } else if (row.name === 'Player' && name !== 'Player') {
        row.name = name
      }
      row.pts += box.pts
      row.fgm += box.fgm
      row.fga += box.fga
      row.games.add(g.id)
    }
  }

  let topMover: WeeklyMoverPulse | null = null
  for (const r of acc.values()) {
    const n = r.games.size
    if (n === 0) continue
    const ppg = Math.round((r.pts / n) * 10) / 10
    const fgPct = r.fga > 0 ? Math.round((r.fgm / r.fga) * 1000) / 10 : null
    if (!topMover || ppg > topMover.ppg || (ppg === topMover.ppg && (fgPct ?? 0) > (topMover.fgPct ?? 0))) {
      topMover = { playerKey: r.playerKey, name: r.name, ppg, fgPct, games: n }
    }
  }

  return { runsLast7Days, hotCourts, topMover }
}
