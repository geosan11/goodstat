import { beforeEach, describe, expect, it } from 'vitest'
import {
  ACHIEVEMENT_DEFINITIONS,
  evaluateAchievements,
  readStoredAchievements,
  syncPlayerAchievements,
} from './achievements'
import type { EventType, Game, GameEvent, GamePlayer, GameStatus, Side } from './types'

let seq = 0
const day = (d: number) => '2026-12-' + String(d).padStart(2, '0') + 'T12:00:00.000Z'

function makeGame(id: string, court: string | null, d: number, status: GameStatus = 'completed'): Game {
  return {
    id, created_by: 'me', team_id: null, title: null, court_name: court, played_at: day(d), status,
    home_score: 0, away_score: 0, created_at: day(d), updated_at: day(d),
  }
}
function makePlayer(game_id: string, name: string, side: Side, user_id: string | null = null): GamePlayer {
  return { id: game_id + '-' + name, game_id, user_id, guest_name: name, side, jersey_number: null, created_at: day(1), updated_at: day(1) }
}
function makeEvents(game_id: string, name: string, type: EventType, count = 1, voided = false): GameEvent[] {
  return Array.from({ length: count }, () => {
    seq += 1
    return {
      id: 'ev-' + seq, client_id: 'cl-' + seq, game_id, game_player_id: game_id + '-' + name,
      recorded_by: 'me', event_type: type, period: 1, voided, occurred_at: day(1), created_at: day(1), updated_at: day(1),
    }
  })
}

beforeEach(() => {
  localStorage.clear()
  seq = 0
})

describe('achievements engine', () => {
  it('defines at least 20 deterministic achievements across all 7 categories', () => {
    expect(ACHIEVEMENT_DEFINITIONS.length).toBeGreaterThanOrEqual(20)
    const categories = new Set(ACHIEVEMENT_DEFINITIONS.map((a) => a.category))
    expect(categories.size).toBe(7)
  })

  it('evaluates scoring, defense, playmaking, efficiency, courts, and leaderboard achievements from real games', () => {
    const games = [
      makeGame('g1', 'Rowe Park', 1),
      makeGame('g2', 'Lekki Court', 2),
      makeGame('g3', 'National Stadium', 3),
      makeGame('g4', 'Rowe Park', 4, 'live'), // live games must be ignored
    ]
    const players = [
      makePlayer('g1', 'George', 'home', 'u-geo'), makePlayer('g1', 'Rival', 'away'),
      makePlayer('g2', 'George', 'home', 'u-geo'), makePlayer('g2', 'Rival', 'away'),
      makePlayer('g3', 'George', 'home', 'u-geo'), makePlayer('g3', 'Rival', 'away'),
      makePlayer('g4', 'George', 'home', 'u-geo'), makePlayer('g4', 'Rival', 'away'),
    ]
    const events = [
      // g1: George drops 22 pts (3x3PT, 5x2PT, 3/3 FT -> 8/10 FG = 80%), 10 REB, 5 AST, 3 STL, 3 BLK -> Win
      ...makeEvents('g1', 'George', 'fg3_made', 3),
      ...makeEvents('g1', 'George', 'fg2_made', 5),
      ...makeEvents('g1', 'George', 'fg2_miss', 2),
      ...makeEvents('g1', 'George', 'ft_made', 3),
      ...makeEvents('g1', 'George', 'reb_def', 10),
      ...makeEvents('g1', 'George', 'ast', 5),
      ...makeEvents('g1', 'George', 'stl', 3),
      ...makeEvents('g1', 'George', 'blk', 3),
      ...makeEvents('g1', 'George', 'fg3_made', 5, true), // voided must not count
      ...makeEvents('g1', 'Rival', 'fg2_made', 2),
      // g2: Win
      ...makeEvents('g2', 'George', 'fg2_made', 3),
      ...makeEvents('g2', 'Rival', 'fg2_made', 1),
      // g3: Win (3-game win streak + 3 distinct courts)
      ...makeEvents('g3', 'George', 'fg2_made', 3),
      ...makeEvents('g3', 'Rival', 'fg2_made', 1),
      // g4 (live): 35 pts should NOT unlock 30-Bomb
      ...makeEvents('g4', 'George', 'fg3_made', 12),
    ]

    const res = evaluateAchievements({ playerKey: 'u:u-geo', games, players, events })
    const byId = new Map(res.achievements.map((a) => [a.id, a]))

    expect(res.gamesPlayed).toBe(3)
    expect(byId.get('first-run')!.unlocked).toBe(true)
    expect(byId.get('first-win')!.unlocked).toBe(true)
    expect(byId.get('win-streak-3')!.unlocked).toBe(true)
    expect(byId.get('bucket-getter-10')!.unlocked).toBe(true)
    expect(byId.get('scorer-20')!.unlocked).toBe(true)
    expect(byId.get('scorer-30')!.unlocked).toBe(false)
    expect(byId.get('scorer-30')!.current).toBe(22)
    expect(byId.get('splash-3')!.unlocked).toBe(true)
    expect(byId.get('glass-cleaner-8')!.unlocked).toBe(true)
    expect(byId.get('lockdown-3')!.unlocked).toBe(true)
    expect(byId.get('rim-protector-3')!.unlocked).toBe(true)
    expect(byId.get('floor-general-5')!.unlocked).toBe(true)
    expect(byId.get('double-double')!.unlocked).toBe(true)
    expect(byId.get('sharpshooter-60')!.unlocked).toBe(true)
    expect(byId.get('ice-veins-ft')!.unlocked).toBe(true)
    expect(byId.get('court-hopper-3')!.unlocked).toBe(true)
    expect(byId.get('top-three')!.unlocked).toBe(true)
    expect(byId.get('king-of-board')!.unlocked).toBe(true)
    // Each court has only 1 completed game, below the default 3-game ranking minimum.
    expect(byId.get('king-of-court')!.unlocked).toBe(false)
    expect(byId.get('regular-5')!.unlocked).toBe(false)
    expect(byId.get('regular-5')!.percent).toBe(60)
  })

  it('celebrates immediately on a brand-new player first game and never double-fires on refresh', () => {
    const games = [makeGame('g1', 'Rowe Park', 1)]
    const players = [makePlayer('g1', 'George', 'home', 'u-geo'), makePlayer('g1', 'Rival', 'away')]
    const events = [...makeEvents('g1', 'George', 'fg2_made', 6), ...makeEvents('g1', 'Rival', 'fg2_made', 1)]

    const first = syncPlayerAchievements({ playerKey: 'u:u-geo', games, players, events }, '2026-12-26T10:00:00.000Z')
    expect(first.backfilledCount).toBe(0)
    expect(first.newlyUnlocked.map((a) => a.id)).toEqual(expect.arrayContaining(['first-run', 'first-win', 'bucket-getter-10']))

    // Re-running on refresh must not fire again
    const second = syncPlayerAchievements({ playerKey: 'u:u-geo', games, players, events }, '2026-12-26T10:05:00.000Z')
    expect(second.newlyUnlocked).toEqual([])
    expect(readStoredAchievements('u:u-geo').initialized).toBe(true)
  })

  it('silently backfills historical players (>1 games) without popup spam, then celebrates future unlocks', () => {
    const games = [makeGame('g1', 'Rowe Park', 1), makeGame('g2', 'Rowe Park', 2)]
    const players = [
      makePlayer('g1', 'George', 'home', 'u-geo'), makePlayer('g1', 'Rival', 'away'),
      makePlayer('g2', 'George', 'home', 'u-geo'), makePlayer('g2', 'Rival', 'away'),
    ]
    const events = [
      ...makeEvents('g1', 'George', 'fg2_made', 2), ...makeEvents('g1', 'Rival', 'fg2_made', 1),
      ...makeEvents('g2', 'George', 'fg2_made', 2), ...makeEvents('g2', 'Rival', 'fg2_made', 1),
    ]

    const baseline = syncPlayerAchievements({ playerKey: 'u:u-geo', games, players, events })
    expect(baseline.backfilledCount).toBeGreaterThan(0)
    expect(baseline.newlyUnlocked).toEqual([])

    // Now George logs a 3rd game and drops 12 pts -> celebrates Double Digits & Heating Up!
    const g3 = makeGame('g3', 'Rowe Park', 3)
    const next = syncPlayerAchievements({
      playerKey: 'u:u-geo',
      games: [...games, g3],
      players: [...players, makePlayer('g3', 'George', 'home', 'u-geo'), makePlayer('g3', 'Rival', 'away')],
      events: [...events, ...makeEvents('g3', 'George', 'fg2_made', 6), ...makeEvents('g3', 'Rival', 'fg2_made', 1)],
    })
    expect(next.newlyUnlocked.map((a) => a.id)).toEqual(expect.arrayContaining(['bucket-getter-10', 'win-streak-3']))
    expect(next.newlyUnlocked.map((a) => a.id)).not.toContain('first-run')
  })
})
