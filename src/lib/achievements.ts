// Deterministic, local-only basketball achievement engine.
// Evaluated purely from real completed Dexie games, stats, courts, and leaderboard standings.
import { boxScores, teamPoints } from './stats'
import { ALL_COURTS, computeCourtPlayerStandings, courtKey, isCompleted, listCourts } from './standings'
import type { Game, GameEvent, GamePlayer, Profile, Side } from './types'

export type AchievementCategory =
  | 'milestones'
  | 'scoring'
  | 'defense'
  | 'playmaking'
  | 'efficiency'
  | 'courts'
  | 'leaderboard'

export type AchievementTier = 'bronze' | 'silver' | 'gold' | 'burgundy'

export type AchievementIconName =
  | 'basketball'
  | 'flame'
  | 'trophy'
  | 'target'
  | 'sparkles'
  | 'shield'
  | 'hand'
  | 'zap'
  | 'compass'
  | 'crown'
  | 'medal'
  | 'star'

export interface AchievementDefinition {
  id: string
  title: string
  description: string
  category: AchievementCategory
  tier: AchievementTier
  icon: AchievementIconName
  target: number
  unit: string
}

export interface EvaluatedAchievement extends AchievementDefinition {
  current: number
  percent: number
  unlocked: boolean
  unlockedAt: string | null
}

export const ACHIEVEMENT_CATEGORY_LABELS: Record<AchievementCategory, string> = {
  milestones: 'Milestones',
  scoring: 'Scoring',
  defense: 'Boards & Defense',
  playmaking: 'Playmaking',
  efficiency: 'Efficiency',
  courts: 'Courts & Hustle',
  leaderboard: 'Leaderboard',
}

export const ACHIEVEMENT_TIER_LABELS: Record<AchievementTier, string> = {
  bronze: 'Bronze',
  silver: 'Silver',
  gold: 'Gold',
  burgundy: 'Legend',
}

export const ACHIEVEMENT_TIER_ORDER: Record<AchievementTier, number> = {
  burgundy: 4,
  gold: 3,
  silver: 2,
  bronze: 1,
}

export const ACHIEVEMENT_DEFINITIONS: readonly AchievementDefinition[] = [
  // Milestones
  { id: 'first-run', title: 'First Run', description: 'Complete your first logged game.', category: 'milestones', tier: 'bronze', icon: 'basketball', target: 1, unit: 'GP' },
  { id: 'regular-5', title: 'Court Regular', description: 'Complete 5 games on goodStat.', category: 'milestones', tier: 'silver', icon: 'basketball', target: 5, unit: 'GP' },
  { id: 'iron-hooper-15', title: 'Iron Hooper', description: 'Complete 15 games on goodStat.', category: 'milestones', tier: 'gold', icon: 'star', target: 15, unit: 'GP' },
  { id: 'first-win', title: 'In the Win Column', description: 'Record your first completed win.', category: 'milestones', tier: 'bronze', icon: 'trophy', target: 1, unit: 'W' },
  { id: 'win-streak-3', title: 'Heating Up', description: 'Win 3 consecutive decided games.', category: 'milestones', tier: 'silver', icon: 'flame', target: 3, unit: 'W streak' },
  { id: 'win-streak-5', title: 'Unstoppable', description: 'Win 5 consecutive decided games.', category: 'milestones', tier: 'gold', icon: 'flame', target: 5, unit: 'W streak' },

  // Scoring
  { id: 'bucket-getter-10', title: 'Double Digits', description: 'Score 10+ points in a single game.', category: 'scoring', tier: 'bronze', icon: 'target', target: 10, unit: 'PTS' },
  { id: 'scorer-20', title: '20-Piece', description: 'Drop 20+ points in a single game.', category: 'scoring', tier: 'silver', icon: 'flame', target: 20, unit: 'PTS' },
  { id: 'scorer-30', title: '30-Bomb', description: 'Erupt for 30+ points in a single game.', category: 'scoring', tier: 'gold', icon: 'sparkles', target: 30, unit: 'PTS' },
  { id: 'century-club', title: 'Century Club', description: 'Reach 100 career points.', category: 'scoring', tier: 'gold', icon: 'trophy', target: 100, unit: 'PTS' },
  { id: 'splash-3', title: 'From Downtown', description: 'Drain 3+ three-pointers in a single game.', category: 'scoring', tier: 'silver', icon: 'zap', target: 3, unit: '3PM' },

  // Boards & Defense
  { id: 'glass-cleaner-8', title: 'Glass Cleaner', description: 'Pull down 8+ rebounds in a single game.', category: 'defense', tier: 'bronze', icon: 'shield', target: 8, unit: 'REB' },
  { id: 'lockdown-3', title: 'Lockdown', description: 'Swipe 3+ steals in a single game.', category: 'defense', tier: 'silver', icon: 'hand', target: 3, unit: 'STL' },
  { id: 'rim-protector-3', title: 'Rim Protector', description: 'Reject 3+ shots in a single game.', category: 'defense', tier: 'silver', icon: 'shield', target: 3, unit: 'BLK' },

  // Playmaking
  { id: 'floor-general-5', title: 'Floor General', description: 'Dish 5+ assists in a single game.', category: 'playmaking', tier: 'bronze', icon: 'sparkles', target: 5, unit: 'AST' },
  { id: 'double-double', title: 'Double-Double', description: 'Post 10+ in two stat categories in one game.', category: 'playmaking', tier: 'gold', icon: 'medal', target: 2, unit: '10+ cats' },

  // Efficiency
  { id: 'sharpshooter-60', title: 'Sharpshooter', description: 'Shoot 60%+ FG in a game (min. 5 FGA).', category: 'efficiency', tier: 'silver', icon: 'target', target: 60, unit: '% FG' },
  { id: 'ice-veins-ft', title: 'Ice in the Veins', description: 'Shoot 100% on free throws in a game (min. 3 FTA).', category: 'efficiency', tier: 'bronze', icon: 'zap', target: 3, unit: 'FTM' },

  // Courts & Hustle
  { id: 'court-hopper-3', title: 'Court Hopper', description: 'Complete games at 3 different courts.', category: 'courts', tier: 'silver', icon: 'compass', target: 3, unit: 'courts' },

  // Leaderboard
  { id: 'top-three', title: 'Podium Finish', description: 'Reach Top 3 on the All Courts leaderboard (2+ players).', category: 'leaderboard', tier: 'gold', icon: 'medal', target: 1, unit: 'Top 3' },
  { id: 'king-of-board', title: '#1 Overall', description: 'Claim #1 on the All Courts leaderboard (2+ players).', category: 'leaderboard', tier: 'burgundy', icon: 'crown', target: 1, unit: '#1' },
  { id: 'king-of-court', title: 'King of the Court', description: 'Hold #1 on any court leaderboard (2+ players).', category: 'leaderboard', tier: 'burgundy', icon: 'crown', target: 1, unit: 'Court #1' },
]

export interface AchievementEvalInput {
  playerKey: string
  games: Pick<Game, 'id' | 'status' | 'court_name' | 'team_id' | 'played_at' | 'home_score' | 'away_score' | 'created_at'>[]
  players: Pick<GamePlayer, 'id' | 'game_id' | 'user_id' | 'guest_name' | 'side' | 'avatar_url'>[]
  events: Pick<GameEvent, 'game_id' | 'game_player_id' | 'event_type' | 'voided'>[]
  profiles?: Pick<Profile, 'id' | 'display_name' | 'handle' | 'avatar_url'>[]
  storedUnlocks?: Record<string, string>
}

interface PlayerMetrics {
  gamesPlayed: number
  wins: number
  bestWinStreak: number
  careerPts: number
  maxGamePts: number
  maxGameReb: number
  maxGameAst: number
  maxGameStl: number
  maxGameBlk: number
  maxGameThreePm: number
  maxDoubleDigitCats: number
  bestQualifiedFgPct: number
  bestPerfectFtMade: number
  distinctCourts: number
  inAllCourtsTopThree: boolean
  isAllCourtsFirst: boolean
  isAnyCourtFirst: boolean
}

function rowKey(p: Pick<GamePlayer, 'user_id' | 'guest_name'>): string | null {
  const n = (p.guest_name ?? '').trim()
  return p.user_id ? 'u:' + p.user_id : n ? 'n:' + n.toLowerCase() : null
}

function computePlayerMetrics(input: AchievementEvalInput): PlayerMetrics {
  const { playerKey, games, players, events, profiles = [] } = input
  const completed = games
    .filter(isCompleted)
    .sort((a, b) => {
      const ta = Date.parse(a.played_at || a.created_at || '') || 0
      const tb = Date.parse(b.played_at || b.created_at || '') || 0
      return ta - tb || a.id.localeCompare(b.id)
    })

  const playersByGame = new Map<string, typeof players>()
  for (const p of players) {
    const list = playersByGame.get(p.game_id) ?? []
    list.push(p)
    playersByGame.set(p.game_id, list)
  }
  const eventsByGame = new Map<string, typeof events>()
  for (const e of events) {
    const list = eventsByGame.get(e.game_id) ?? []
    list.push(e)
    eventsByGame.set(e.game_id, list)
  }

  let gamesPlayed = 0
  let wins = 0
  let currentStreak = 0
  let bestWinStreak = 0
  let careerPts = 0
  let maxGamePts = 0
  let maxGameReb = 0
  let maxGameAst = 0
  let maxGameStl = 0
  let maxGameBlk = 0
  let maxGameThreePm = 0
  let maxDoubleDigitCats = 0
  let bestQualifiedFgPct = 0
  let bestPerfectFtMade = 0
  const courts = new Set<string>()

  for (const g of completed) {
    const gp = playersByGame.get(g.id) ?? []
    const mine = gp.filter((p) => rowKey(p) === playerKey)
    if (mine.length === 0) continue

    gamesPlayed += 1
    if (g.court_name && g.court_name.trim()) {
      courts.add(courtKey(g.court_name))
    }

    const ge = eventsByGame.get(g.id) ?? []
    const boxes = boxScores(ge, gp.map((p) => p.id))
    let pts = 0
    let reb = 0
    let ast = 0
    let stl = 0
    let blk = 0
    let fgm = 0
    let fga = 0
    let tpm = 0
    let ftm = 0
    let fta = 0

    for (const p of mine) {
      const b = boxes.get(p.id)
      if (!b) continue
      pts += b.pts
      reb += b.reb
      ast += b.ast
      stl += b.stl
      blk += b.blk
      fgm += b.fgm
      fga += b.fga
      tpm += b.tpm
      ftm += b.ftm
      fta += b.fta
    }

    careerPts += pts
    if (pts > maxGamePts) maxGamePts = pts
    if (reb > maxGameReb) maxGameReb = reb
    if (ast > maxGameAst) maxGameAst = ast
    if (stl > maxGameStl) maxGameStl = stl
    if (blk > maxGameBlk) maxGameBlk = blk
    if (tpm > maxGameThreePm) maxGameThreePm = tpm

    const ddCats = [pts, reb, ast, stl, blk].filter((v) => v >= 10).length
    if (ddCats > maxDoubleDigitCats) maxDoubleDigitCats = ddCats

    if (fga >= 5) {
      const pct = Math.round((fgm / fga) * 100)
      if (pct > bestQualifiedFgPct) bestQualifiedFgPct = pct
    }
    if (fta >= 3 && ftm === fta && ftm > bestPerfectFtMade) {
      bestPerfectFtMade = ftm
    }

    // Determine game result for streak & wins
    const side: Side = mine[mine.length - 1]!.side
    let homeScore = g.home_score ?? 0
    let awayScore = g.away_score ?? 0
    if (ge.length > 0) {
      const homeIds = new Set(gp.filter((p) => p.side === 'home').map((p) => p.id))
      const awayIds = new Set(gp.filter((p) => p.side === 'away').map((p) => p.id))
      homeScore = Math.max(0, teamPoints(ge, homeIds))
      awayScore = Math.max(0, teamPoints(ge, awayIds))
    }
    const myScore = side === 'home' ? homeScore : awayScore
    const oppScore = side === 'home' ? awayScore : homeScore
    if (myScore > oppScore) {
      wins += 1
      currentStreak += 1
      if (currentStreak > bestWinStreak) bestWinStreak = currentStreak
    } else if (myScore < oppScore) {
      currentStreak = 0
    }
  }

  // Leaderboard rank evaluation (real local standings, requires >= 2 players on board)
  let inAllCourtsTopThree = false
  let isAllCourtsFirst = false
  let isAnyCourtFirst = false

  if (gamesPlayed > 0) {
    const overallBoard = computeCourtPlayerStandings(completed, players, events, ALL_COURTS, { profiles })
    if (overallBoard.length >= 2) {
      const idx = overallBoard.findIndex((r) => r.key === playerKey)
      if (idx === 0) {
        isAllCourtsFirst = true
        inAllCourtsTopThree = true
      } else if (idx > 0 && idx < 3) {
        inAllCourtsTopThree = true
      }
    }

    const courtNames = listCourts(completed)
    for (const c of courtNames) {
      const board = computeCourtPlayerStandings(completed, players, events, c, { profiles })
      if (board.length >= 2 && board[0]?.key === playerKey) {
        isAnyCourtFirst = true
        break
      }
    }
  }

  return {
    gamesPlayed,
    wins,
    bestWinStreak,
    careerPts,
    maxGamePts,
    maxGameReb,
    maxGameAst,
    maxGameStl,
    maxGameBlk,
    maxGameThreePm,
    maxDoubleDigitCats,
    bestQualifiedFgPct,
    bestPerfectFtMade,
    distinctCourts: courts.size,
    inAllCourtsTopThree,
    isAllCourtsFirst,
    isAnyCourtFirst,
  }
}

function metricValueFor(id: string, m: PlayerMetrics): number {
  switch (id) {
    case 'first-run':
    case 'regular-5':
    case 'iron-hooper-15':
      return m.gamesPlayed
    case 'first-win':
      return m.wins
    case 'win-streak-3':
    case 'win-streak-5':
      return m.bestWinStreak
    case 'bucket-getter-10':
    case 'scorer-20':
    case 'scorer-30':
      return m.maxGamePts
    case 'century-club':
      return m.careerPts
    case 'splash-3':
      return m.maxGameThreePm
    case 'glass-cleaner-8':
      return m.maxGameReb
    case 'lockdown-3':
      return m.maxGameStl
    case 'rim-protector-3':
      return m.maxGameBlk
    case 'floor-general-5':
      return m.maxGameAst
    case 'double-double':
      return m.maxDoubleDigitCats
    case 'sharpshooter-60':
      return m.bestQualifiedFgPct
    case 'ice-veins-ft':
      return m.bestPerfectFtMade
    case 'court-hopper-3':
      return m.distinctCourts
    case 'top-three':
      return m.inAllCourtsTopThree ? 1 : 0
    case 'king-of-board':
      return m.isAllCourtsFirst ? 1 : 0
    case 'king-of-court':
      return m.isAnyCourtFirst ? 1 : 0
    default:
      return 0
  }
}

export function evaluateAchievements(input: AchievementEvalInput): {
  achievements: EvaluatedAchievement[]
  gamesPlayed: number
  unlockedCount: number
  totalCount: number
} {
  const metrics = computePlayerMetrics(input)
  const stored = input.storedUnlocks ?? {}

  const achievements: EvaluatedAchievement[] = ACHIEVEMENT_DEFINITIONS.map((def) => {
    const rawCurrent = metricValueFor(def.id, metrics)
    const current = Math.max(0, rawCurrent)
    const unlocked = current >= def.target || Boolean(stored[def.id])
    const percent = unlocked ? 100 : Math.min(99, Math.round((current / def.target) * 100))
    return {
      ...def,
      current: Math.min(current, def.target),
      percent,
      unlocked,
      unlockedAt: stored[def.id] ?? null,
    }
  })

  const unlockedCount = achievements.filter((a) => a.unlocked).length
  return {
    achievements,
    gamesPlayed: metrics.gamesPlayed,
    unlockedCount,
    totalCount: achievements.length,
  }
}

// ── Local persistence & baseline / deduplication ────────────────────────────

const STORAGE_PREFIX = 'goodstat-achievements-v1:'

export interface StoredAchievementState {
  initialized: boolean
  unlocked: Record<string, string>
}

function storageKey(playerKey: string): string {
  return STORAGE_PREFIX + playerKey
}

export function readStoredAchievements(playerKey: string): StoredAchievementState {
  try {
    const raw = localStorage.getItem(storageKey(playerKey))
    if (!raw) return { initialized: false, unlocked: {} }
    const parsed = JSON.parse(raw) as Partial<StoredAchievementState>
    if (!parsed || typeof parsed !== 'object') return { initialized: false, unlocked: {} }
    return {
      initialized: Boolean(parsed.initialized),
      unlocked: parsed.unlocked && typeof parsed.unlocked === 'object' ? parsed.unlocked : {},
    }
  } catch {
    return { initialized: false, unlocked: {} }
  }
}

export function writeStoredAchievements(playerKey: string, state: StoredAchievementState): void {
  try {
    localStorage.setItem(storageKey(playerKey), JSON.stringify(state))
  } catch {
    /* storage unavailable or full */
  }
}

export interface AchievementSyncResult {
  achievements: EvaluatedAchievement[]
  newlyUnlocked: EvaluatedAchievement[]
  backfilledCount: number
  unlockedCount: number
  totalCount: number
}

/**
 * Evaluates and persists achievements for a player.
 * - On first run with historical games (> 1 completed game), silently backfills already-earned
 *   achievements so existing players aren't spammed with 10+ popups at once.
 * - On first run with 0 or 1 completed game (brand new player finishing their very first game),
 *   celebrates any earned achievements immediately.
 * - On subsequent runs, returns only achievements newly unlocked since the last check (never double-fires).
 */
export function syncPlayerAchievements(
  input: Omit<AchievementEvalInput, 'storedUnlocks'>,
  nowIso = new Date().toISOString(),
): AchievementSyncResult {
  const prev = readStoredAchievements(input.playerKey)
  const evaluated = evaluateAchievements({ ...input, storedUnlocks: prev.unlocked })

  const nextUnlocked: Record<string, string> = { ...prev.unlocked }
  const fresh: EvaluatedAchievement[] = []

  for (const a of evaluated.achievements) {
    if (a.unlocked && !nextUnlocked[a.id]) {
      nextUnlocked[a.id] = nowIso
      fresh.push({ ...a, unlockedAt: nowIso })
    }
  }

  let newlyUnlocked: EvaluatedAchievement[] = []
  let backfilledCount = 0

  if (!prev.initialized) {
    if (evaluated.gamesPlayed > 1 && fresh.length > 0) {
      // Historical backfill: record silently without popup spam.
      backfilledCount = fresh.length
      newlyUnlocked = []
    } else {
      // Brand new player (0 or 1 game): celebrate immediately!
      newlyUnlocked = fresh
    }
    writeStoredAchievements(input.playerKey, { initialized: true, unlocked: nextUnlocked })
  } else if (fresh.length > 0) {
    newlyUnlocked = fresh
    writeStoredAchievements(input.playerKey, { initialized: true, unlocked: nextUnlocked })
  }

  const hydrated = evaluated.achievements.map((a) => ({
    ...a,
    unlockedAt: nextUnlocked[a.id] ?? a.unlockedAt,
  }))

  return {
    achievements: hydrated,
    newlyUnlocked,
    backfilledCount,
    unlockedCount: hydrated.filter((a) => a.unlocked).length,
    totalCount: hydrated.length,
  }
}

export function tierStyle(tier: AchievementTier, unlocked: boolean): {
  iconBg: string
  pillBg: string
  border: string
  bar: string
} {
  if (!unlocked) {
    return {
      iconBg: 'bg-surface-2 text-muted',
      pillBg: 'bg-surface-2 text-muted',
      border: 'border-line',
      bar: 'bg-muted/40',
    }
  }
  switch (tier) {
    case 'burgundy':
      return {
        iconBg: 'bg-[#6e0d25] text-white shadow-sm',
        pillBg: 'bg-[#6e0d25] text-white',
        border: 'border-[#6e0d25]/40 dark:border-[#f06586]/45',
        bar: 'bg-[#6e0d25] dark:bg-[#f06586]',
      }
    case 'gold':
      return {
        iconBg: 'bg-amber-500/15 text-amber-700 dark:bg-amber-400/20 dark:text-amber-300',
        pillBg: 'bg-amber-500/15 text-amber-800 dark:bg-amber-400/20 dark:text-amber-300',
        border: 'border-amber-500/35',
        bar: 'bg-amber-500',
      }
    case 'silver':
      return {
        iconBg: 'bg-slate-500/15 text-slate-700 dark:bg-slate-300/20 dark:text-slate-200',
        pillBg: 'bg-slate-500/15 text-slate-700 dark:bg-slate-300/20 dark:text-slate-200',
        border: 'border-slate-400/40',
        bar: 'bg-slate-500 dark:bg-slate-300',
      }
    case 'bronze':
    default:
      return {
        iconBg: 'bg-orange-600/15 text-orange-800 dark:bg-orange-400/20 dark:text-orange-300',
        pillBg: 'bg-orange-600/15 text-orange-800 dark:bg-orange-400/20 dark:text-orange-300',
        border: 'border-orange-500/30',
        bar: 'bg-orange-600 dark:bg-orange-400',
      }
  }
}
