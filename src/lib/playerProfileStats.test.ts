import { describe, expect, it } from 'vitest'
import {
  computePlayerProfileStats, computePlayerShowcase, efficiency, formatElapsed, ratingFromEfficiency, ratingTier,
} from './playerProfileStats'
import type { EventType, Game, GameEvent, GamePlayer, GameStatus, Profile, Side, Team, TeamMember } from './types'

const ts = (d: number, h = 12) => new Date(2026, 11, d, h, 0, 0).toISOString()

function game(id: string, d: number, opts: Partial<Game> = {}): Game {
  return {
    id, created_by: 'me', team_id: null, title: null, court_name: 'Rowe Park', played_at: ts(d), status: 'completed',
    home_score: 0, away_score: 0, home_label: null, away_label: null, created_at: ts(d), updated_at: ts(d), ...opts,
  }
}
function player(game_id: string, name: string, side: Side, extra: Partial<GamePlayer> = {}): GamePlayer {
  return { id: game_id + '-' + name, game_id, user_id: null, guest_name: name, side, jersey_number: null, created_at: ts(1), updated_at: ts(1), ...extra }
}
let k = 0
function ev(game_id: string, playerId: string, type: EventType, count = 1, voided = false): GameEvent[] {
  return Array.from({ length: count }, () => {
    k++
    return { id: 'e' + k, client_id: 'c' + k, game_id, game_player_id: playerId, recorded_by: 'me', event_type: type, period: 1, voided, occurred_at: ts(1), created_at: ts(1), updated_at: ts(1) }
  })
}
function profile(id: string, extra: Partial<Profile> = {}): Profile {
  return {
    id, handle: null, display_name: null, position: null, height_cm: null, jersey_number: null, bio: null, avatar_url: null,
    plan_tier: 'free', subscription_status: 'free', paystack_customer_code: null, paystack_subscription_code: null,
    subscription_updated_at: null, created_at: ts(1), updated_at: ts(1), ...extra,
  }
}

/** Ann (home) vs Cy (away) base fixture across 3 games. */
function fixture() {
  const games = [
    game('g1', 10, { court_name: 'Rowe Park', home_label: 'Younger Guys', away_label: 'Veterans', period_elapsed_seconds: [600, 640, 0, 638] }),
    game('g2', 12, { court_name: 'lekki   court', home_label: 'Veterans', away_label: 'Younger Guys' }),
    game('g3', 14, { court_name: 'Rowe Park', home_label: 'Younger Guys', away_label: 'Veterans' }),
    game('g4', 15, { status: 'live' as GameStatus }),
  ]
  const players = [
    player('g1', 'Ann', 'home'), player('g1', 'Cy', 'away'),
    player('g2', 'Cy', 'home'), player('g2', 'ann', 'away'),
    player('g3', 'Ann', 'home'), player('g3', 'Cy', 'away'),
    player('g4', 'Ann', 'home'), player('g4', 'Cy', 'away'),
  ]
  const events = [
    // g1: Ann 14 pts (4x2PT, 1x3PT, 3 FT), 5 reb, 3 ast -> EFF 22. Cy 4 pts. Ann wins.
    ...ev('g1', 'g1-Ann', 'fg2_made', 4), ...ev('g1', 'g1-Ann', 'fg3_made'), ...ev('g1', 'g1-Ann', 'ft_made', 3),
    ...ev('g1', 'g1-Ann', 'reb_def', 3), ...ev('g1', 'g1-Ann', 'reb_off', 2), ...ev('g1', 'g1-Ann', 'ast', 3),
    ...ev('g1', 'g1-Cy', 'fg2_made', 2),
    // g2: Ann on away side, 6 pts (2 FT + 2x2PT), 1 tov, 2 pf. Cy 10. Ann loses.
    ...ev('g2', 'g2-ann', 'ft_made', 2), ...ev('g2', 'g2-ann', 'fg2_made', 2), ...ev('g2', 'g2-ann', 'tov'), ...ev('g2', 'g2-ann', 'pf', 2),
    ...ev('g2', 'g2-Cy', 'fg2_made', 5),
    // g3: tie 5-5, Ann has only voided events.
    ...ev('g3', 'g3-Ann', 'fg2_made', 5, true),
    ...ev('g3', 'g3-Ann', 'fg3_made', 1), ...ev('g3', 'g3-Ann', 'fg2_made', 1),
    ...ev('g3', 'g3-Cy', 'fg2_made', 2), ...ev('g3', 'g3-Cy', 'ft_made', 1),
    // live game should be ignored
    ...ev('g4', 'g4-Ann', 'fg3_made', 10),
  ]
  return { games, players, events }
}

describe('rating helpers', () => {
  it('computes EFF and maps a 14/5/3 line to about 7.0', () => {
    expect(efficiency({ pts: 14, reb: 5, ast: 3, stl: 0, blk: 0, tov: 0, pf: 0 })).toBe(22)
    expect(ratingFromEfficiency(22)).toBe(7.0)
    expect(ratingFromEfficiency(0)).toBe(5)
    expect(ratingFromEfficiency(-10)).toBeLessThan(5)
    expect(ratingFromEfficiency(500)).toBeLessThanOrEqual(10)
    expect(ratingFromEfficiency(60)).toBeGreaterThanOrEqual(8)
  })
  it('tiers ratings', () => {
    expect(ratingTier(8)).toBe('elite')
    expect(ratingTier(7.4)).toBe('great')
    expect(ratingTier(6.2)).toBe('good')
    expect(ratingTier(5.1)).toBe('low')
    expect(ratingTier(null)).toBe('none')
  })
  it('formats elapsed time only when > 0', () => {
    expect(formatElapsed(0)).toBeNull()
    expect(formatElapsed(1878)).toBe('31:18')
  })
})

describe('computePlayerProfileStats', () => {
  it('builds the match log newest-first with scores, results, stats, FT and elapsed', () => {
    const { games, players, events } = fixture()
    const r = computePlayerProfileStats({ playerKey: 'n:Ann', games, gamePlayers: players, gameEvents: events })
    expect(r.found).toBe(true)
    expect(r.matches.map((m) => m.gameId)).toEqual(['g3', 'g2', 'g1'])

    const g1 = r.matches.find((m) => m.gameId === 'g1')!
    expect(g1.dateLabel).toBe('10.12.')
    expect(g1.courtName).toBe('Rowe Park')
    expect(g1.playerSideLabel).toBe('Younger Guys')
    expect(g1.opponentSideLabel).toBe('Veterans')
    expect(g1.playerSideScore).toBe(14)
    expect(g1.opponentSideScore).toBe(4)
    expect(g1.result).toBe('W')
    expect(g1.stats).toEqual({ pts: 14, reb: 5, ast: 3, ft: 3, twoPt: 4, threePt: 1, stl: 0, blk: 0, tov: 0, pf: 0 })
    expect(g1.rating).toBe(7.0)
    expect(g1.elapsedLabel).toBe('31:18')

    const g2 = r.matches.find((m) => m.gameId === 'g2')!
    expect(g2.side).toBe('away')
    expect(g2.playerSideLabel).toBe('Younger Guys')
    expect(g2.opponentSideLabel).toBe('Veterans')
    expect([g2.playerSideScore, g2.opponentSideScore, g2.result]).toEqual([6, 10, 'L'])
    expect(g2.stats.ft).toBe(2)
    expect(g2.elapsedLabel).toBeNull()
    // EFF = 6 - 1 - 1 = 4 -> below 7
    expect(g2.rating).toBe(ratingFromEfficiency(4))

    const g3 = r.matches.find((m) => m.gameId === 'g3')!
    expect(g3.result).toBe('T')
    // voided (undone/corrected) events are excluded
    expect(g3.stats.pts).toBe(5)
    expect(g3.stats.twoPt).toBe(1)
  })

  it('returns a null rating when nothing was logged for the player', () => {
    const games = [game('g1', 3)]
    const players = [player('g1', 'Ann', 'home'), player('g1', 'Cy', 'away')]
    const events = [...ev('g1', 'g1-Cy', 'fg2_made', 3), ...ev('g1', 'g1-Ann', 'ast', 2, true)]
    const r = computePlayerProfileStats({ playerKey: 'Ann', games, gamePlayers: players, gameEvents: events })
    expect(r.matches[0]!.rating).toBeNull()
    expect(r.matches[0]!.loggedEvents).toBe(0)
    expect(r.career.avgRating).toBeNull()
  })

  it('uses stored final scores when a completed game has no events on this device', () => {
    const games = [game('g1', 3, { home_score: 21, away_score: 15 })]
    const players = [player('g1', 'Ann', 'away')]
    const r = computePlayerProfileStats({ playerKey: 'n:ann', games, gamePlayers: players, gameEvents: [] })
    expect(r.matches[0]!.result).toBe('L')
    expect(r.matches[0]!.playerSideScore).toBe(15)
    expect(r.matches[0]!.rating).toBeNull()
  })

  it('computes career totals, averages, record, win % and highs', () => {
    const { games, players, events } = fixture()
    const c = computePlayerProfileStats({ playerKey: 'n:ANN', games, gamePlayers: players, gameEvents: events }).career
    expect(c.gamesPlayed).toBe(3)
    expect([c.wins, c.losses, c.ties]).toEqual([1, 1, 1])
    expect(c.winPct).toBe(0.5)
    expect(c.totals.pts).toBe(25)
    expect(c.totals.ft).toBe(5)
    expect(c.averages.pts).toBe(8.3)
    expect(c.averages.reb).toBe(1.7)
    expect(c.highs).toEqual({ pts: 14, reb: 5, ast: 3, ft: 3 })
    expect(c.avgRating).not.toBeNull()
  })

  it('breaks down courts and named teams', () => {
    const { games, players, events } = fixture()
    const r = computePlayerProfileStats({ playerKey: 'n:ann', games, gamePlayers: players, gameEvents: events })
    expect(r.courts.map((c) => [c.courtName, c.gamesPlayed, c.wins, c.losses])).toEqual([
      ['Rowe Park', 2, 1, 0],
      ['lekki court', 1, 0, 1],
    ])
    expect(r.courts[0]!.ppg).toBe(9.5)
    expect(r.courts[0]!.rpg).toBe(2.5)
    expect(r.teamsPlayed).toEqual([{ teamName: 'Younger Guys', gamesPlayed: 3, wins: 1, losses: 1, ties: 1, ppg: 8.3 }])
    expect(r.header.homeCourt).toBe('Rowe Park')
    expect(r.header.currentTeamName).toBe('Younger Guys')
  })

  it('matches linked players by profile id and merges their guest rows by name', () => {
    const games = [game('g1', 3), game('g2', 4)]
    const players = [
      player('g1', 'Brandon Miller', 'home', { user_id: 'u1', guest_name: 'Brandon' }),
      player('g1', 'Cy', 'away'),
      player('g2', 'Brandon', 'away'),
      player('g2', 'Cy', 'home'),
    ]
    const events = [...ev('g1', 'g1-Brandon Miller', 'fg3_made', 2), ...ev('g2', 'g2-Brandon', 'ft_made', 4)]
    const profiles = [profile('u1', { display_name: 'Brandon', position: 'SF', jersey_number: 24 })]
    const teams: Team[] = [{ id: 't1', owner_id: 'x', name: 'Hornets', short_name: null, city: null, created_at: ts(1), updated_at: ts(1) }]
    const teamMembers: TeamMember[] = [{ team_id: 't1', user_id: 'u1', role: 'member', joined_at: ts(1), updated_at: ts(1) }]
    for (const key of ['u:u1', 'u1']) {
      const r = computePlayerProfileStats({ playerKey: key, games, gamePlayers: players, gameEvents: events, profiles, teams, teamMembers })
      expect(r.header.key).toBe('u:u1')
      expect(r.matches.map((m) => m.gameId)).toEqual(['g2', 'g1'])
      expect(r.career.totals.pts).toBe(10)
      expect(r.career.totals.ft).toBe(4)
      expect(r.header.position).toBe('SF')
      expect(r.header.jerseyNumber).toBe(24)
      expect(r.header.currentTeamName).toBe('Hornets')
      expect(r.header.displayName).toBe('Brandon')
    }
  })

  it('does not mix a guest with a different linked player of the same name key mismatch', () => {
    const games = [game('g1', 3)]
    const players = [player('g1', 'Zoe', 'home', { user_id: 'u9' }), player('g1', 'Zoe', 'away')]
    const r = computePlayerProfileStats({ playerKey: 'n:zoe', games, gamePlayers: players, gameEvents: [] })
    expect(r.matches).toHaveLength(1)
    expect(r.matches[0]!.side).toBe('away')
  })

  it('reports not found for unknown players and returns empty structures', () => {
    const r = computePlayerProfileStats({ playerKey: 'n:nobody', games: [], gamePlayers: [], gameEvents: [] })
    expect(r.found).toBe(false)
    expect(r.matches).toEqual([])
    expect(r.career.gamesPlayed).toBe(0)
    expect(r.career.averages.pts).toBe(0)
    expect(r.header.displayName).toBe('nobody')
  })

  it('labels unnamed sides Home/Away and unlisted courts', () => {
    const games = [game('g1', 3, { court_name: null })]
    const players = [player('g1', 'Ann', 'home'), player('g1', 'Cy', 'away')]
    const r = computePlayerProfileStats({ playerKey: 'Ann', games, gamePlayers: players, gameEvents: ev('g1', 'g1-Ann', 'fg2_made') })
    expect(r.matches[0]!.playerSideLabel).toBe('Home')
    expect(r.matches[0]!.opponentSideLabel).toBe('Away')
    expect(r.matches[0]!.courtName).toBe('Unlisted court')
    expect(r.teamsPlayed).toEqual([])
  })
})

describe('computePlayerShowcase', () => {
  it('returns Rookie and flat/null trends when the player has 0 completed games', () => {
    const data = computePlayerProfileStats({ playerKey: 'n:fresh', games: [], gamePlayers: [], gameEvents: [] })
    const s = computePlayerShowcase(data)
    expect(s.playstyle.label).toBe('Rookie')
    expect(s.hasTrend).toBe(false)
    expect(s.recentWindow).toBe(0)
    expect(s.trends.ppg).toEqual({ delta: null, direction: 'flat', recent: null })
    expect(s.trends.fgPct).toEqual({ delta: null, direction: 'flat', recent: null })
  })

  it('earns a Playstyle Tag after 1 game without emitting trends', () => {
    const games = [game('g1', 1)]
    const players = [player('g1', 'Klay', 'home'), player('g1', 'Opp', 'away')]
    const events = [...ev('g1', 'g1-Klay', 'fg3_made', 2), ...ev('g1', 'g1-Klay', 'fg3_miss', 1)] // 66.7% 3PT on 3 att
    const data = computePlayerProfileStats({ playerKey: 'Klay', games, gamePlayers: players, gameEvents: events })
    const s = computePlayerShowcase(data)
    expect(s.playstyle.label).toBe('Sniper')
    expect(s.hasTrend).toBe(false)
    expect(s.recentWindow).toBe(1)
  })

  it('assigns Glass Cleaner, Floor General, 2-Way Lock, Bucket Getter, Efficiency King, and All-Around tags', () => {
    const runTag = (eventsForPlayer: (gid: string, pid: string) => GameEvent[]) => {
      const games = [game('g1', 1)]
      const players = [player('g1', 'P', 'home'), player('g1', 'O', 'away')]
      const data = computePlayerProfileStats({ playerKey: 'P', games, gamePlayers: players, gameEvents: eventsForPlayer('g1', 'g1-P') })
      return computePlayerShowcase(data).playstyle.label
    }
    expect(runTag((g, p) => ev(g, p, 'reb_def', 6))).toBe('Glass Cleaner')
    expect(runTag((g, p) => ev(g, p, 'reb_off', 2))).toBe('Glass Cleaner')
    expect(runTag((g, p) => ev(g, p, 'ast', 4))).toBe('Floor General')
    expect(runTag((g, p) => [...ev(g, p, 'stl', 2), ...ev(g, p, 'blk', 1)])).toBe('2-Way Lock')
    expect(runTag((g, p) => [...ev(g, p, 'fg2_made', 8), ...ev(g, p, 'fg2_miss', 8)])).toBe('Bucket Getter')
    expect(runTag((g, p) => [...ev(g, p, 'fg2_made', 3), ...ev(g, p, 'fg2_miss', 2)])).toBe('Efficiency King')
    expect(runTag((g, p) => [...ev(g, p, 'fg2_made', 1), ...ev(g, p, 'ast', 1)])).toBe('All-Around')
  })

  it('computes Last-5 vs career trend directions (up, down, flat) across 6 games', () => {
    // 6 games: oldest game (g1) had cold 2PT/3PT shooting (0/4 3PT, 1/6 2PT, 4/4 FT -> 6 PTS),
    // last 5 games (g2..g6) had hot 3PT/FG shooting (2/3 3PT, 3/4 2PT -> 12 PTS) and cold FT (1/4 FT).
    const games = [1, 2, 3, 4, 5, 6].map((d) => game('g' + d, d))
    const players = games.flatMap((g) => [player(g.id, 'Sanni', 'home'), player(g.id, 'Opp', 'away')])
    const events: GameEvent[] = [
      // g1 (oldest, outside Last 5): 6 pts, 1/10 FG, 0/4 3PT, 4/4 FT
      ...ev('g1', 'g1-Sanni', 'fg2_made', 1),
      ...ev('g1', 'g1-Sanni', 'fg2_miss', 5),
      ...ev('g1', 'g1-Sanni', 'fg3_miss', 4),
      ...ev('g1', 'g1-Sanni', 'ft_made', 4),
      // g2..g6 (Last 5): each 13 pts, 5/7 FG, 2/3 3PT, 1/4 FT
      ...[2, 3, 4, 5, 6].flatMap((d) => [
        ...ev('g' + d, 'g' + d + '-Sanni', 'fg2_made', 3),
        ...ev('g' + d, 'g' + d + '-Sanni', 'fg2_miss', 1),
        ...ev('g' + d, 'g' + d + '-Sanni', 'fg3_made', 2),
        ...ev('g' + d, 'g' + d + '-Sanni', 'fg3_miss', 1),
        ...ev('g' + d, 'g' + d + '-Sanni', 'ft_made', 1),
        ...ev('g' + d, 'g' + d + '-Sanni', 'ft_miss', 3),
      ]),
    ]
    const data = computePlayerProfileStats({ playerKey: 'Sanni', games, gamePlayers: players, gameEvents: events })
    const s = computePlayerShowcase(data)
    expect(s.hasTrend).toBe(true)
    expect(s.recentWindow).toBe(5)
    expect(s.trends.ppg.direction).toBe('up')
    expect(s.trends.fgPct.direction).toBe('up')
    expect(s.trends.threePct.direction).toBe('up')
    expect(s.trends.ftPct.direction).toBe('down')
    expect(s.trends.ppg.delta!).toBeGreaterThan(0.5)
    expect(s.trends.ftPct.delta!).toBeLessThan(-1.0)
  })
})
