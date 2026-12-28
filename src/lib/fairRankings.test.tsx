import { beforeEach, describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../auth/AuthProvider'
import { StandingsPage } from '../pages/StandingsPage'
import { db } from '../db/dexie'
import {
  DEFAULT_MIN_GAMES, VERIFICATION_WEIGHTS, computeCourtPlayerStandings, confidenceTier,
  filterGamesByCourt, filterGamesByState, sortPlayerStandingsByStat, trackedGameMinutes,
} from './standings'
import type { EventType, Game, GameEvent, GamePlayer, GameVerificationStatus, Side } from './types'

let n = 0
const ts = '2026-12-01T10:00:00.000Z'
const day = (d: number) => '2026-12-' + String(d).padStart(2, '0') + 'T10:00:00.000Z'

function game(p: Partial<Game> & { id: string }): Game {
  return {
    created_by: 'me', team_id: null, title: null, court_name: 'Court A', played_at: ts, status: 'completed',
    home_score: 0, away_score: 0, created_at: ts, updated_at: ts, ...p,
  }
}
function player(game_id: string, name: string, side: Side): GamePlayer {
  return { id: game_id + '-' + name, game_id, user_id: null, guest_name: name, side, jersey_number: null, created_at: ts, updated_at: ts }
}
function pts(game_id: string, name: string, baskets: number): GameEvent[] {
  return Array.from({ length: baskets }, () => {
    n++
    return {
      id: 'e' + n, client_id: 'c' + n, game_id, game_player_id: game_id + '-' + name, recorded_by: 'me',
      event_type: 'fg2_made' as EventType, period: 1, voided: false, occurred_at: ts, created_at: ts, updated_at: ts,
    }
  })
}

/** Build games where each entry lists [name, side, baskets] and an optional verification status. */
function build(specs: { id: string; court?: string; state?: string; status?: GameVerificationStatus; minutes?: number[]; rows: [string, Side, number][] }[]) {
  const games: Game[] = []
  const players: GamePlayer[] = []
  const events: GameEvent[] = []
  specs.forEach((s, i) => {
    games.push(game({
      id: s.id, court_name: s.court ?? 'Court A', played_at: day(i + 1),
      ...(s.state ? { state: s.state } : {}),
      ...(s.status ? { verification_status: s.status } : {}),
      ...(s.minutes ? { period_elapsed_seconds: s.minutes } : {}),
    } as Partial<Game> & { id: string }))
    for (const [name, side, baskets] of s.rows) {
      players.push(player(s.id, name, side))
      events.push(...pts(s.id, name, baskets))
    }
  })
  return { games, players, events }
}

describe('fair rankings: minimum games threshold', () => {
  const data = build([
    { id: 'g1', rows: [['Ann', 'home', 3], ['Bob', 'away', 1]] },
    { id: 'g2', rows: [['Ann', 'home', 3], ['Bob', 'away', 1]] },
    { id: 'g3', rows: [['Ann', 'home', 3], ['Cy', 'away', 5]] },
  ])

  it('defaults to 3 games and hides players below it', () => {
    expect(DEFAULT_MIN_GAMES).toBe(3)
    const rows = computeCourtPlayerStandings(data.games, data.players, data.events)
    expect(rows.map((r) => r.name)).toEqual(['Ann'])
  })

  it('honours a custom threshold override', () => {
    const one = computeCourtPlayerStandings(data.games, data.players, data.events, undefined, { minGames: 1 })
    expect(one.map((r) => r.name).sort()).toEqual(['Ann', 'Bob', 'Cy'])
    const two = computeCourtPlayerStandings(data.games, data.players, data.events, undefined, { minGames: 2 })
    expect(two.map((r) => r.name).sort()).toEqual(['Ann', 'Bob'])
    const five = computeCourtPlayerStandings(data.games, data.players, data.events, undefined, { minGames: 5 })
    expect(five).toEqual([])
  })
})

describe('fair rankings: verification weighting', () => {
  it('uses named multipliers official > coach confirmed > self-logged', () => {
    expect(VERIFICATION_WEIGHTS.official).toBe(1.0)
    expect(VERIFICATION_WEIGHTS.coach_confirmed).toBe(0.8)
    expect(VERIFICATION_WEIGHTS.self_logged).toBe(0.5)
    expect(VERIFICATION_WEIGHTS.official).toBeGreaterThan(VERIFICATION_WEIGHTS.coach_confirmed)
    expect(VERIFICATION_WEIGHTS.coach_confirmed).toBeGreaterThan(VERIFICATION_WEIGHTS.self_logged)
  })

  it('ranks verified scoring above the same raw output from self-logged games', () => {
    // Offa and Selfa both score 6 pts in each of 3 wins; Offa's games are official, Selfa's self-logged.
    const data = build([
      { id: 'o1', status: 'official', rows: [['Offa', 'home', 3], ['Selfa', 'away', 0]] },
      { id: 'o2', status: 'official', rows: [['Offa', 'home', 3], ['Selfa', 'away', 0]] },
      { id: 'o3', status: 'official', rows: [['Offa', 'home', 3], ['Selfa', 'away', 0]] },
      { id: 's1', rows: [['Selfa', 'home', 3], ['Offa', 'away', 0]] },
      { id: 's2', rows: [['Selfa', 'home', 3], ['Offa', 'away', 0]] },
      { id: 's3', rows: [['Selfa', 'home', 3], ['Offa', 'away', 0]] },
    ])
    const rows = computeCourtPlayerStandings(data.games, data.players, data.events)
    const offa = rows.find((r) => r.name === 'Offa')!
    const selfa = rows.find((r) => r.name === 'Selfa')!
    expect(offa.ppg).toBe(selfa.ppg) // displayed averages stay honest and unweighted
    expect(offa.rankPpg).toBeGreaterThan(selfa.rankPpg)
    const byPts = sortPlayerStandingsByStat(rows, 'pts')
    expect(byPts[0]!.name).toBe('Offa')
    expect(offa.confidence).toBe('Medium') // 3 official + 3 self-logged -> avg weight 0.75
    expect(offa.verificationMix).toBe('3 Official · 3 Self-logged')
  })

  it('weights win rate by verification', () => {
    // Wanda wins 3 official games and loses 3 self-logged; Lena does the reverse. Same raw record.
    const data = build([
      { id: 'w1', status: 'official', rows: [['Wanda', 'home', 2], ['Lena', 'away', 0]] },
      { id: 'w2', status: 'official', rows: [['Wanda', 'home', 2], ['Lena', 'away', 0]] },
      { id: 'w3', status: 'official', rows: [['Wanda', 'home', 2], ['Lena', 'away', 0]] },
      { id: 'l1', rows: [['Lena', 'home', 2], ['Wanda', 'away', 0]] },
      { id: 'l2', rows: [['Lena', 'home', 2], ['Wanda', 'away', 0]] },
      { id: 'l3', rows: [['Lena', 'home', 2], ['Wanda', 'away', 0]] },
    ])
    const rows = computeCourtPlayerStandings(data.games, data.players, data.events)
    expect(rows[0]!.name).toBe('Wanda')
    expect(rows[0]!.pct).toBe(rows[1]!.pct)
    expect(rows[0]!.rankPct).toBeGreaterThan(rows[1]!.rankPct)
  })

  it('maps average weight to confidence tiers', () => {
    expect(confidenceTier(1)).toBe('High')
    expect(confidenceTier(0.8)).toBe('High')
    expect(confidenceTier(0.65)).toBe('Medium')
    expect(confidenceTier(0.5)).toBe('Low')
  })
})

describe('fair rankings: rate preference', () => {
  it('ranks by per-game rate rather than raw totals when volume differs', () => {
    // Volume: 10 games x 4 pts = 40 total, 4 ppg. Rate: 3 games x 10 pts = 30 total, 10 ppg.
    const specs: { id: string; rows: [string, Side, number][] }[] = []
    for (let i = 0; i < 10; i++) specs.push({ id: 'v' + i, rows: [['Volume', 'home', 2], ['Filler', 'away', 0]] })
    for (let i = 0; i < 3; i++) specs.push({ id: 'r' + i, rows: [['Rate', 'home', 5], ['Other', 'away', 0]] })
    const data = build(specs)
    const rows = sortPlayerStandingsByStat(computeCourtPlayerStandings(data.games, data.players, data.events), 'pts')
    const volume = rows.find((r) => r.name === 'Volume')!
    const rate = rows.find((r) => r.name === 'Rate')!
    expect(volume.stats.pts.total).toBeGreaterThan(rate.stats.pts.total)
    expect(rows.indexOf(rate)).toBeLessThan(rows.indexOf(volume))
  })

  it('uses per-36 only when every game tracks minutes, and never invents minutes', () => {
    expect(trackedGameMinutes({})).toBeNull()
    expect(trackedGameMinutes({ period_elapsed_seconds: [0, 0] })).toBeNull()
    expect(trackedGameMinutes({ period_elapsed_seconds: [600, 480] })).toBe(18)

    // Quick: 3 short games (12 min) x 8 pts -> 8 ppg, 24 per 36.
    // Long: 3 long games (40 min) x 12 pts -> 12 ppg, 10.8 per 36.
    const specs = (timed: boolean) => [
      ...[1, 2, 3].map((i) => ({ id: 'q' + i, ...(timed ? { minutes: [360, 360] } : {}), rows: [['Quick', 'home', 4], ['Qa', 'away', 0]] as [string, Side, number][] })),
      ...[1, 2, 3].map((i) => ({ id: 'l' + i, minutes: [1200, 1200], rows: [['Long', 'home', 6], ['La', 'away', 0]] as [string, Side, number][] })),
    ]
    const timed = build(specs(true))
    const rows = sortPlayerStandingsByStat(computeCourtPlayerStandings(timed.games, timed.players, timed.events), 'pts')
    expect(rows.every((r) => r.rateBasis === 'per_36')).toBe(true)
    expect(rows.find((r) => r.name === 'Quick')!.rankRates.pts).toBe(24)
    expect(rows.find((r) => r.name === 'Long')!.rankRates.pts).toBe(10.8)
    expect(rows[0]!.name).toBe('Quick')

    const partial = build(specs(false))
    const fallback = sortPlayerStandingsByStat(computeCourtPlayerStandings(partial.games, partial.players, partial.events), 'pts')
    expect(fallback.every((r) => r.rateBasis === 'per_game')).toBe(true)
    expect(fallback[0]!.name).toBe('Long')
  })
})

describe('fair rankings: state and court filters still apply', () => {
  it('applies the threshold within the state and court scope', () => {
    const data = build([
      { id: 'a1', court: 'Lekki Court', rows: [['Bola', 'home', 2], ['Lanre', 'away', 1]] },
      { id: 'a2', court: 'Lekki Court', rows: [['Bola', 'home', 2], ['Lanre', 'away', 1]] },
      { id: 'a3', court: 'Lekki Court', rows: [['Bola', 'home', 2], ['Lanre', 'away', 1]] },
      { id: 'a4', court: 'Rowe Park', rows: [['Tunde', 'home', 2], ['Bola', 'away', 1]] },
      { id: 'b1', court: 'Package B Court', state: 'Abuja (FCT)', rows: [['Amina', 'home', 2], ['Audu', 'away', 1]] },
    ])
    const lagos = filterGamesByState(data.games, 'Lagos')
    const lagosRows = computeCourtPlayerStandings(lagos, data.players, data.events)
    expect(lagosRows.map((r) => r.name).sort()).toEqual(['Bola', 'Lanre'])
    const lekki = filterGamesByCourt(lagos, 'Lekki Court')
    expect(computeCourtPlayerStandings(lekki, data.players, data.events, 'Lekki Court').map((r) => r.name).sort()).toEqual(['Bola', 'Lanre'])
    expect(computeCourtPlayerStandings(lagos, data.players, data.events, undefined, { minGames: 1 }).map((r) => r.name).sort())
      .toEqual(['Bola', 'Lanre', 'Tunde'])
    const abuja = filterGamesByState(data.games, 'Abuja (FCT)')
    expect(computeCourtPlayerStandings(abuja, data.players, data.events, undefined, { minGames: 1 }).map((r) => r.name).sort())
      .toEqual(['Amina', 'Audu'])
  })
})

describe('fair rankings: StandingsPage UI', () => {
  beforeEach(async () => {
    await Promise.all(db.tables.map((t) => t.clear()))
    localStorage.clear()
  })

  async function seed() {
    const data = build([
      { id: 'g1', status: 'official', rows: [['Ann', 'home', 3], ['Bob', 'away', 1]] },
      { id: 'g2', status: 'coach_confirmed', rows: [['Ann', 'home', 3], ['Bob', 'away', 1]] },
      { id: 'g3', rows: [['Ann', 'home', 3], ['Cy', 'away', 5]] },
    ])
    await db.games.bulkAdd(data.games)
    await db.game_players.bulkAdd(data.players)
    await db.game_events.bulkAdd(data.events)
  }

  it('hides players below 3 games by default, shows a note, and lets users lower the threshold', async () => {
    await seed()
    render(<AuthProvider><MemoryRouter><StandingsPage /></MemoryRouter></AuthProvider>)
    const pill3 = await screen.findByTestId('standings-min-games-pill-3')
    expect(pill3).toHaveAttribute('aria-pressed', 'true')
    const rows = await screen.findAllByTestId('standings-row')
    expect(rows).toHaveLength(1)
    expect(screen.getByTestId('standings-min-games-note')).toHaveTextContent('2 players hidden below 3 games')

    const confidence = within(rows[0]!).getByTestId('standings-confidence')
    expect(confidence).toHaveTextContent('1 Official · 1 Coach confirmed · 1 Self-logged')
    expect(confidence).toHaveAttribute('data-confidence', 'Medium')

    await userEvent.click(screen.getByTestId('standings-min-games-pill-1'))
    expect(await screen.findAllByTestId('standings-row')).toHaveLength(3)
    expect(screen.getByTestId('standings-min-games-note')).not.toHaveTextContent('hidden')
  })
})
