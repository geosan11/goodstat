import { describe, expect, it } from 'vitest'
import { formatShareDate, buildPlayerCardInput, buildGameRecapInput } from './shareCards'
import { computePlayerProfileStats, computePlayerShowcase } from './playerProfileStats'
import { lineFromBox } from './compare'
import { computeFeedPulse } from './feedPulse'
import { computePostGameHighlights } from './postGameHighlights'
import { boxScores, formatPct } from './stats'
import type { EventType, Game, GameEvent, GamePlayer } from './types'

function mkPlayer(id: string, game_id: string, guest_name: string, user_id: string | null = 'u1'): GamePlayer {
  return {
    id, game_id, user_id, guest_name, side: 'home', position: 'SG', jersey_number: 7,
    created_at: '2026-12-01T00:00:00.000Z',
  } as unknown as GamePlayer
}

function mkEvent(id: string, game_id: string, game_player_id: string, event_type: EventType): GameEvent {
  return {
    id, game_id, game_player_id, event_type, created_at: '2026-12-01T00:00:00.000Z', voided: false, client_id: 'c-' + id,
  } as unknown as GameEvent
}

function mkGamesAndEvents(ptsList: number[]) {
  const games: Game[] = []
  const gamePlayers: GamePlayer[] = []
  const gameEvents: GameEvent[] = []
  ptsList.forEach((pts, idx) => {
    const i = idx + 1
    const gid = 'g-' + i
    const pid = 'p-' + i
    games.push({
      id: gid, title: 'Run ' + i, status: 'completed',
      played_at: new Date(Date.UTC(2026, 11, 1 + i)).toISOString(),
      court_id: null, team_id: null, created_by: 'u1', court_name: 'Rowe Park',
      created_at: '', updated_at: '',
    } as unknown as Game)
    gamePlayers.push(mkPlayer(pid, gid, 'Sanni George', 'u1'))
    const twos = Math.floor(pts / 2)
    for (let k = 0; k < twos; k++) {
      gameEvents.push(mkEvent('e-' + i + '-' + k, gid, pid, 'fg2_made'))
    }
    if (pts % 2 === 1) {
      gameEvents.push(mkEvent('e-' + i + '-ft', gid, pid, 'ft_made'))
    }
  })
  return { games, gamePlayers, gameEvents }
}

describe('P0/P1 QA fixes & daily-visit hooks', () => {
  it('formatShareDate guards missing/invalid ISO dates and never outputs undefined', () => {
    expect(formatShareDate(undefined)).toBe('')
    expect(formatShareDate(null)).toBe('')
    expect(formatShareDate('')).toBe('')
    expect(formatShareDate('not-a-date')).toBe('')
    expect(formatShareDate('2026-12-25T10:00:00.000Z')).not.toContain('undefined')
    expect(formatShareDate('2026-12-25T10:00:00.000Z')).toContain('2026')
  })

  it('passes gameStatus into share cards so live games stamp LIVE instead of FINAL', () => {
    const liveGame = {
      id: 'g-live', title: 'Live Run', status: 'live', played_at: '',
      court_id: null, team_id: null, created_by: 'u1', court_name: 'Rowe Park',
      created_at: '', updated_at: '',
    } as unknown as Game
    const players: GamePlayer[] = [mkPlayer('p1', 'g-live', 'Sanni', null)]
    const pCard = buildPlayerCardInput({
      game: liveGame, player: players[0], players, events: [], homeLabel: 'Home', awayLabel: 'Away',
    })
    const rCard = buildGameRecapInput({
      game: liveGame, players, events: [], homeLabel: 'Home', awayLabel: 'Away',
    })
    expect(pCard.gameStatus).toBe('live')
    expect(rCard.gameStatus).toBe('live')
    expect(pCard.gameDate).toBe('')
  })

  it('computePlayerShowcase suppresses empty trend pills for <=3 games and labels 4-5 vs >5 accurately', () => {
    const d3 = mkGamesAndEvents([10, 14, 18])
    const s3 = computePlayerShowcase(computePlayerProfileStats({ playerKey: 'u:u1', games: d3.games, gamePlayers: d3.gamePlayers, gameEvents: d3.gameEvents, profiles: [] }))
    expect(s3.hasTrend).toBe(false)
    expect(s3.trendLabel).toBeNull()

    const d4 = mkGamesAndEvents([8, 18, 20, 22])
    const s4 = computePlayerShowcase(computePlayerProfileStats({ playerKey: 'u:u1', games: d4.games, gamePlayers: d4.gamePlayers, gameEvents: d4.gameEvents, profiles: [] }))
    expect(s4.hasTrend).toBe(true)
    expect(s4.trendLabel).toBe('Last 3 vs prior')
    expect(s4.trends.ppg.delta).toBeGreaterThan(0)

    const d6 = mkGamesAndEvents([6, 14, 16, 18, 20, 22])
    const s6 = computePlayerShowcase(computePlayerProfileStats({ playerKey: 'u:u1', games: d6.games, gamePlayers: d6.gamePlayers, gameEvents: d6.gameEvents, profiles: [] }))
    expect(s6.hasTrend).toBe(true)
    expect(s6.trendLabel).toBe('Last 5 vs career')
  })

  it('lineFromBox populates ft_miss, fg2_miss, fg3_miss and formatPct formats cleanly', () => {
    const boxes = boxScores([
      mkEvent('m1', 'g1', 'p1', 'fg2_made'),
      mkEvent('m2', 'g1', 'p1', 'fg2_miss'),
      mkEvent('m3', 'g1', 'p1', 'fg2_miss'),
      mkEvent('m4', 'g1', 'p1', 'fg3_miss'),
      mkEvent('m5', 'g1', 'p1', 'ft_miss'),
    ], ['p1'])
    const line = lineFromBox(boxes.get('p1')!)
    expect(line.ft_miss).toBe(1)
    expect(line.fg2_miss).toBe(2)
    expect(line.fg3_miss).toBe(1)
    expect(formatPct(66.666)).toBe('66.7%')
    expect(formatPct(null)).toBe('–')
  })

  it('computeFeedPulse aggregates real local completed games, hot courts, and top mover', () => {
    const now = Date.parse('2026-12-26T10:00:00.000Z')
    const games = [
      { id: 'g1', title: 'Run 1', status: 'completed', played_at: '2026-12-25T10:00:00.000Z', court_id: 'c1', court_name: 'Rowe Park' },
      { id: 'g2', title: 'Run 2', status: 'completed', played_at: '2026-12-24T10:00:00.000Z', court_id: 'c1', court_name: 'Rowe Park' },
      { id: 'g3', title: 'Live', status: 'live', played_at: '2026-12-26T09:00:00.000Z', court_id: 'c2', court_name: 'Teslim' },
    ] as unknown as Game[]
    const gamePlayers: GamePlayer[] = [
      mkPlayer('p1', 'g1', 'Sanni George', 'u1'),
      mkPlayer('p2', 'g2', 'Sanni George', 'u1'),
    ]
    const gameEvents: GameEvent[] = [
      mkEvent('e1', 'g1', 'p1', 'fg3_made'),
      mkEvent('e2', 'g1', 'p1', 'fg3_made'),
      mkEvent('e3', 'g2', 'p2', 'fg2_made'),
    ]
    const pulse = computeFeedPulse({ games, gamePlayers, gameEvents, posts: [], now })
    expect(pulse.runsLast7Days).toBe(2)
    expect(pulse.hotCourts[0]?.courtName).toBe('Rowe Park')
    expect(pulse.hotCourts[0]?.runsCount).toBe(2)
    expect(pulse.topMover?.name).toBe('Sanni George')
    expect(pulse.topMover?.ppg).toBe(4)
  })

  it('computePostGameHighlights unlocks Career Highs only against prior completed games', () => {
    const games = [
      { id: 'g-old', title: 'Old Run', status: 'completed', played_at: '2026-12-20T10:00:00.000Z', court_name: 'Rowe Park' },
      { id: 'g-now', title: 'New Run', status: 'completed', played_at: '2026-12-26T10:00:00.000Z', court_name: 'Rowe Park' },
    ] as unknown as Game[]
    const players: GamePlayer[] = [
      mkPlayer('p-old', 'g-old', 'Sanni George', 'u1'),
      mkPlayer('p-now', 'g-now', 'Sanni George', 'u1'),
    ]
    const events: GameEvent[] = [
      mkEvent('e1', 'g-old', 'p-old', 'fg2_made'),
      mkEvent('e2', 'g-now', 'p-now', 'fg3_made'),
      mkEvent('e3', 'g-now', 'p-now', 'fg3_made'),
      mkEvent('e4', 'g-now', 'p-now', 'reb_def'),
    ]
    const summary = computePostGameHighlights({
      game: games[1],
      players: [players[1]],
      events: events.filter((e) => e.game_id === 'g-now'),
      allGames: games,
      allPlayers: players,
      allEvents: events,
      profiles: [],
      currentUserId: 'u1',
    })
    expect(summary?.playerName).toBe('Sanni George')
    expect(summary?.boxLine.pts).toBe(6)
    expect(summary?.careerHighs.some((c) => c.includes('6 PTS'))).toBe(true)
    expect(summary?.careerHighs.some((c) => c.includes('1 REB'))).toBe(true)
  })

  it('resolves a signed-in Top Performer from profile.display_name when guest_name is null', () => {
    const now = Date.parse('2026-12-26T10:00:00.000Z')
    const games = [
      { id: 'g1', title: 'Run 1', status: 'completed', played_at: '2026-12-25T10:00:00.000Z', court_id: 'c1', court_name: 'Rowe Park' },
    ] as unknown as Game[]
    const gamePlayers: GamePlayer[] = [
      { ...mkPlayer('p1', 'g1', '', 'u-signed'), guest_name: null },
    ]
    const gameEvents: GameEvent[] = [
      mkEvent('e1', 'g1', 'p1', 'fg3_made'),
      mkEvent('e2', 'g1', 'p1', 'fg2_made'),
    ]
    const profiles = [{ id: 'u-signed', display_name: 'Sanni George', handle: 'sannigeorge' }] as unknown as import('./types').Profile[]
    const pulse = computeFeedPulse({ games, gamePlayers, gameEvents, posts: [], profiles, now })
    expect(pulse.topMover?.name).toBe('Sanni George')
    expect(pulse.topMover?.playerKey).toBe('u:u-signed')
  })
})
