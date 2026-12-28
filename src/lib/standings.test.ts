import { describe, expect, it } from 'vitest'
import {
  computeCourtPlayerStandings, computeCourtStandings, computeTeamStandings, formatPct, listCourts,
  ALL_COURTS, ALL_STATES, filterGamesByCourt,
  filterGamesByState, listStates, reconcileCourtSelection, resolveGameState, stateScopeLabel,
  sortPlayerStandingsByStat, UNLISTED_COURT,
} from './standings'
import type { EventType, Game, GameEvent, GamePlayer, GameStatus, Side } from './types'

let n = 0
const ts = '2026-12-01T10:00:00.000Z'

function game(p: Partial<Game> & { id: string }): Game {
  return {
    created_by: 'me', team_id: null, title: null, court_name: null, played_at: ts, status: 'completed',
    home_score: 0, away_score: 0, created_at: ts, updated_at: ts, ...p,
  }
}
function player(game_id: string, name: string, side: Side, user_id: string | null = null): GamePlayer {
  n++
  return { id: game_id + '-' + name, game_id, user_id, guest_name: name, side, jersey_number: null, created_at: ts, updated_at: ts }
}
function ev(game_id: string, playerName: string, event_type: EventType, voided = false): GameEvent {
  n++
  return {
    id: 'e' + n, client_id: 'c' + n, game_id, game_player_id: game_id + '-' + playerName, recorded_by: 'me',
    event_type, period: 1, voided, occurred_at: ts, created_at: ts, updated_at: ts,
  }
}
const many = (g: string, p: string, t: EventType, k: number) => Array.from({ length: k }, () => ev(g, p, t))
const day = (d: number) => '2026-12-' + String(d).padStart(2, '0') + 'T10:00:00.000Z'

// Court A: g1 Ann+Bob (home) beat Cy (away) 5-2 on day 1
// Court A: g2 Cy (home) beat Ann (away) 3-0 on day 2
// Court B: g3 Ann (home) ties Dee (away) 2-2 on day 3
// g4 live at Court A (ignored), g5 completed with no court (Unlisted)
function fixture() {
  const games: Game[] = [
    game({ id: 'g1', court_name: 'Court A', played_at: day(1) }),
    game({ id: 'g2', court_name: 'court  a', played_at: day(2) }),
    game({ id: 'g3', court_name: 'Court B', played_at: day(3) }),
    game({ id: 'g4', court_name: 'Court A', played_at: day(4), status: 'live' as GameStatus }),
    game({ id: 'g5', court_name: null, played_at: day(5) }),
  ]
  const players: GamePlayer[] = [
    player('g1', 'Ann', 'home', 'u-ann'), player('g1', 'Bob', 'home'), player('g1', 'Cy', 'away'),
    player('g2', 'Cy', 'home'), player('g2', 'Ann', 'away', 'u-ann'),
    player('g3', 'Ann', 'home', 'u-ann'), player('g3', 'Dee', 'away'),
    player('g4', 'Zed', 'home'), player('g4', 'Yan', 'away'),
    player('g5', 'Bob', 'home'), player('g5', 'Dee', 'away'),
  ]
  const events: GameEvent[] = [
    ...many('g1', 'Ann', 'fg2_made', 1), ev('g1', 'Ann', 'fg3_made'), ev('g1', 'Bob', 'ft_made'), ev('g1', 'Bob', 'ft_made'),
    ev('g1', 'Cy', 'fg2_made'), ev('g1', 'Cy', 'fg3_made', true), // voided 3 does not count: Cy 2
    ev('g1', 'Ann', 'ast'), ev('g1', 'Ann', 'ast'), ev('g1', 'Bob', 'reb_def'), ev('g1', 'Cy', 'stl'),
    ev('g2', 'Cy', 'fg3_made'), ev('g2', 'Cy', 'ast'), ev('g2', 'Ann', 'reb_off'), ev('g2', 'Ann', 'blk'),
    ev('g3', 'Ann', 'fg2_made'), ev('g3', 'Dee', 'ft_made'), ev('g3', 'Dee', 'ft_made'),
    ...many('g4', 'Zed', 'fg3_made', 5),
    ev('g5', 'Bob', 'fg2_made'),
  ]
  return { games, players, events }
}

describe('court player standings', () => {
  it('groups courts case/space-insensitively and filters by court; ignores live games', () => {
    const { games, players, events } = fixture()
    expect(listCourts(games)).toEqual(['Court A', 'Court B', UNLISTED_COURT])
    const a = computeCourtPlayerStandings(games, players, events, 'COURT A', { minGames: 1 })
    expect(a.map((r) => r.name).sort()).toEqual(['Ann', 'Bob', 'Cy'])
    expect(a.find((r) => r.name === 'Ann')!.mp).toBe(2)
    const all = computeCourtPlayerStandings(games, players, events, 'All Courts', { minGames: 1 })
    expect(all.find((r) => r.name === 'Ann')!.mp).toBe(3)
    expect(all.some((r) => r.name === 'Zed')).toBe(false)
  })

  it('computes W/L/PCT, ties, PPG and form (newest last)', () => {
    const { games, players, events } = fixture()
    const all = computeCourtPlayerStandings(games, players, events, undefined, { minGames: 1 })
    const ann = all.find((r) => r.name === 'Ann')!
    expect(ann).toMatchObject({ mp: 3, w: 1, l: 1, ties: 1, totalPts: 7 })
    expect(ann.pct).toBe(0.5)
    expect(ann.ppg).toBe(2.3)
    expect(ann.form).toEqual(['W', 'L']) // tie on day 3 is not a decided game
    const bob = all.find((r) => r.name === 'Bob')!
    expect(bob).toMatchObject({ mp: 2, w: 2, l: 0, pct: 1, totalPts: 4 })
    const cy = all.find((r) => r.name === 'Cy')!
    expect(cy).toMatchObject({ mp: 2, w: 1, l: 1, totalPts: 5 })
    // Sorted by pct desc, then wins desc
    expect(all[0]!.name).toBe('Bob')
  })

  it('keeps only the last 5 decided results in form', () => {
    const games: Game[] = []
    const players: GamePlayer[] = []
    const events: GameEvent[] = []
    const results = [true, false, true, true, false, true, true] // Ann wins?
    results.forEach((win, i) => {
      const id = 'f' + i
      games.push(game({ id, court_name: 'X', played_at: day(i + 1) }))
      players.push(player(id, 'Ann', 'home'), player(id, 'Opp', 'away'))
      events.push(ev(id, win ? 'Ann' : 'Opp', 'fg2_made'))
    })
    const ann = computeCourtPlayerStandings(games, players, events, 'X', { minGames: 1 }).find((r) => r.name === 'Ann')!
    expect(ann.form).toEqual(['W', 'W', 'L', 'W', 'W'])
    expect(ann.w).toBe(5)
  })

  it('computes totals and per-game averages for every tracked stat, ignoring voided events', () => {
    const { games, players, events } = fixture()
    const a = computeCourtPlayerStandings(games, players, events, 'Court A', { minGames: 1 })
    const ann = a.find((r) => r.name === 'Ann')!
    expect(ann.stats.pts).toEqual({ total: 5, avg: 2.5 })
    expect(ann.stats.ast).toEqual({ total: 2, avg: 1 })
    expect(ann.stats.reb).toEqual({ total: 1, avg: 0.5 })
    expect(ann.stats.threePt).toEqual({ total: 1, avg: 0.5 })
    expect(ann.stats.twoPt).toEqual({ total: 1, avg: 0.5 })
    expect(ann.stats.blk).toEqual({ total: 1, avg: 0.5 })
    const bob = a.find((r) => r.name === 'Bob')!
    expect(bob.stats.ft).toEqual({ total: 2, avg: 2 })
    expect(bob.stats.reb).toEqual({ total: 1, avg: 1 })
    const cy = a.find((r) => r.name === 'Cy')!
    expect(cy.stats.threePt.total).toBe(1) // g1 3PT voided, g2 3PT counts
    expect(cy.stats.stl.total).toBe(1)
  })

  it('sorts by stat category: avg desc, total desc, wins desc, name asc', () => {
    const { games, players, events } = fixture()
    const a = computeCourtPlayerStandings(games, players, events, 'Court A', { minGames: 1 })
    for (const k of ['pts', 'ast', 'reb', 'ft', 'threePt', 'stl', 'blk'] as const) {
      const sorted = sortPlayerStandingsByStat(a, k)
      for (let i = 1; i < sorted.length; i++) expect(sorted[i - 1]!.stats[k].avg).toBeGreaterThanOrEqual(sorted[i]!.stats[k].avg)
    }
    expect(sortPlayerStandingsByStat(a, 'ast')[0]!.name).toBe('Ann') // Ann 1.0, Cy 0.5
    expect(sortPlayerStandingsByStat(a, 'ft')[0]!.name).toBe('Bob')
    expect(sortPlayerStandingsByStat(a, 'pts')[0]!.name).toBe('Ann') // tied avg/total/wins -> name asc
    expect(sortPlayerStandingsByStat(a, 'reb').map((r) => r.name).slice(0, 2)).toEqual(['Bob', 'Ann'])
    expect(sortPlayerStandingsByStat(a, 'stl')[0]!.name).toBe('Cy')
    expect(sortPlayerStandingsByStat(a, 'blk')[0]!.name).toBe('Ann')
    expect(sortPlayerStandingsByStat(a, 'threePt')[0]!.name).toBe('Ann') // Ann .5 vs Cy .5, total 1 = 1, wins 1 = 1, name Ann
  })

  it('uses profile names for linked users without a guest name, and returns empty with no completed games', () => {
    const games = [game({ id: 'p1', court_name: 'Z' })]
    const players = [{ ...player('p1', 'x', 'home', 'u1'), guest_name: null }, player('p1', 'Q', 'away')]
    const rows = computeCourtPlayerStandings(games, players, [ev('p1', 'Q', 'ft_made')], 'Z', {
      profiles: [{ id: 'u1', display_name: 'George', handle: 'geo', avatar_url: null }], minGames: 1 })
    expect(rows.find((r) => r.userId === 'u1')!.name).toBe('George')
    expect(computeCourtPlayerStandings([game({ id: 'l', status: 'live' })], [], [], undefined, { minGames: 1 })).toEqual([])
    expect(formatPct(0.7333)).toBe('0.733')
    expect(formatPct(0)).toBe('0.000')
  })

  it('falls back to stored final scores when a completed game has no local events', () => {
    const games = [game({ id: 's1', court_name: 'S', home_score: 21, away_score: 15 })]
    const players = [player('s1', 'H', 'home'), player('s1', 'A', 'away')]
    const rows = computeCourtPlayerStandings(games, players, [], 'S', { minGames: 1 })
    expect(rows.find((r) => r.name === 'H')).toMatchObject({ w: 1, l: 0 })
    expect(computeCourtStandings(games, players, [])[0]!.avgPts).toBe(36)
  })
})

describe('court standings', () => {
  it('ranks courts by completed games, unique players, avg points', () => {
    const { games, players, events } = fixture()
    const rows = computeCourtStandings(games, players, events)
    expect(rows.map((r) => r.court)).toEqual(['Court A', 'Court B', UNLISTED_COURT])
    expect(rows[0]).toMatchObject({ court: 'Court A', mp: 2, players: 3, avgPts: 6 }) // (7+2 + 3+0)/2
    expect(rows[0]!.lastPlayedAt).toBe(day(2))
    expect(rows[1]).toMatchObject({ mp: 1, players: 2, avgPts: 4 })
  })
  it('is empty when nothing is completed', () => {
    expect(computeCourtStandings([game({ id: 'x', status: 'scheduled' })], [], [])).toEqual([])
  })
})

describe('team standings', () => {
  it('ranks named sides with W/L/PCT, points for/against, diff and form; maps saved teams', () => {
    const games = [
      game({ id: 't1', played_at: day(1), home_label: 'Younger Guys', away_label: 'Veterans' }),
      game({ id: 't2', played_at: day(2), home_label: 'veterans', away_label: 'Younger Guys' }),
      game({ id: 't3', played_at: day(3), home_label: 'Lions', away_label: 'Veterans' }),
      game({ id: 't4', played_at: day(4) }), // unlabelled sides are not teams
      game({ id: 't5', played_at: day(5), status: 'live', home_label: 'Lions', away_label: 'Veterans' }),
    ]
    const players = games.flatMap((g) => [player(g.id, 'H', 'home'), player(g.id, 'A', 'away')])
    const events = [
      ...many('t1', 'H', 'fg2_made', 3), ev('t1', 'A', 'fg2_made'), // YG 6-2
      ev('t2', 'H', 'fg2_made'), ...many('t2', 'A', 'fg2_made', 2), // Vet 2-4 -> YG wins
      ev('t3', 'H', 'fg2_made'), ev('t3', 'A', 'fg2_made'), // tie
      ev('t4', 'H', 'fg3_made'),
      ...many('t5', 'H', 'fg3_made', 4),
    ]
    const rows = computeTeamStandings([{ id: 'team-lions', name: 'Lions' }], games, players, events)
    expect(rows.map((r) => r.name)).toEqual(['Younger Guys', 'Lions', 'Veterans'])
    expect(rows[0]).toMatchObject({ mp: 2, w: 2, l: 0, pct: 1, ptsFor: 10, ptsAgainst: 4, diff: 6, form: ['W', 'W'] })
    expect(rows[1]).toMatchObject({ teamId: 'team-lions', mp: 1, w: 0, l: 0, ties: 1, pct: 0, diff: 0, form: [] })
    expect(rows[2]).toMatchObject({ mp: 3, w: 0, l: 2, ties: 1, ptsFor: 6, ptsAgainst: 12, diff: -6, form: ['L', 'L'] })
  })
  it('is empty when no sides are named', () => {
    const games = [game({ id: 'u1' })]
    expect(computeTeamStandings([], games, [player('u1', 'H', 'home')], [])).toEqual([])
  })
})

describe('state-level standings filter', () => {
  type SG = Game & { state?: string }
  const LAGOS_CATALOG_COURT = 'Rowe Park Sports Centre, Yaba'
  function stateFixture() {
    const games: SG[] = [
      game({ id: 'l1', court_name: LAGOS_CATALOG_COURT, played_at: day(1), home_label: 'Lagos A', away_label: 'Lagos B' }),
      game({ id: 'l2', court_name: 'Lekki Court', played_at: day(2), home_label: 'Lagos A', away_label: 'Lagos B' }), // custom name -> Lagos
      { ...game({ id: 'a1', court_name: 'Package B Court', played_at: day(3), home_label: 'Abuja A', away_label: 'Abuja B' }), state: 'Abuja (FCT)' },
      game({ id: 'r1', court_name: 'PH Court', played_at: day(4), home_label: 'Rivers A', away_label: 'Rivers B' }), // state via stored court record
      game({ id: 'r2', court_name: 'ph  court', played_at: day(5), home_label: 'Rivers A', away_label: 'Rivers B' }),
    ]
    const players: GamePlayer[] = [
      player('l1', 'Lanre', 'home'), player('l1', 'Bola', 'away'),
      player('l2', 'Lanre', 'home'), player('l2', 'Bola', 'away'),
      player('a1', 'Amina', 'home'), player('a1', 'Audu', 'away'),
      player('r1', 'Rume', 'home'), player('r1', 'Tammy', 'away'),
      player('r2', 'Rume', 'home'), player('r2', 'Tammy', 'away'),
    ]
    const events: GameEvent[] = [
      ev('l1', 'Lanre', 'fg2_made'), ev('l2', 'Bola', 'fg2_made'),
      ev('a1', 'Amina', 'fg3_made'),
      ev('r1', 'Rume', 'fg2_made'), ev('r2', 'Tammy', 'fg2_made'),
    ]
    const courtRecords = [{ name: 'PH Court', state: 'Rivers' }]
    return { games, players, events, courtRecords }
  }
  const names = (rows: { name: string }[]) => rows.map((r) => r.name).sort()

  it('resolves state from game state, stored court records, the seeded catalog, else Lagos', () => {
    const { courtRecords } = stateFixture()
    expect(resolveGameState({ court_name: 'Package B Court', state: 'Abuja (FCT)' })).toBe('Abuja (FCT)')
    expect(resolveGameState({ court_name: 'ph court' }, { courtRecords })).toBe('Rivers')
    expect(resolveGameState({ court_name: '  rowe park sports centre,  yaba ' })).toBe('Lagos')
    expect(resolveGameState({ court_name: 'Lekki Court' })).toBe('Lagos')
    expect(resolveGameState({ court_name: null })).toBe('Lagos')
  })

  it('lists Lagos plus every distinct state from games and court records', () => {
    const { games, courtRecords } = stateFixture()
    expect(listStates(games, { courtRecords })).toEqual(['Abuja (FCT)', 'Lagos', 'Rivers'])
    expect(listStates([])).toEqual(['Lagos'])
  })

  it('ALL_STATES + ALL_COURTS keeps every completed game (default behaviour)', () => {
    const { games, players, events, courtRecords } = stateFixture()
    const scoped = filterGamesByCourt(filterGamesByState(games, ALL_STATES, { courtRecords }), ALL_COURTS)
    expect(scoped).toHaveLength(games.length)
    expect(names(computeCourtPlayerStandings(scoped, players, events, undefined, { minGames: 1 }))).toEqual(['Amina', 'Audu', 'Bola', 'Lanre', 'Rume', 'Tammy'])
    expect(computeCourtStandings(scoped, players, events)).toHaveLength(4)
    expect(computeTeamStandings([], scoped, players, events)).toHaveLength(6)
  })

  it('filters Players, Courts and Teams leaderboards by state', () => {
    const { games, players, events, courtRecords } = stateFixture()
    const opts = { courtRecords }
    const lagos = filterGamesByState(games, 'Lagos', opts)
    expect(lagos.map((g) => g.id)).toEqual(['l1', 'l2'])
    expect(names(computeCourtPlayerStandings(lagos, players, events, undefined, { minGames: 1 }))).toEqual(['Bola', 'Lanre'])
    expect(computeCourtStandings(lagos, players, events).map((c) => c.court).sort()).toEqual([LAGOS_CATALOG_COURT, 'Lekki Court'].sort())
    expect(computeTeamStandings([], lagos, players, events).map((t) => t.name).sort()).toEqual(['Lagos A', 'Lagos B'])

    const abuja = filterGamesByState(games, 'abuja (fct)', opts)
    expect(names(computeCourtPlayerStandings(abuja, players, events, undefined, { minGames: 1 }))).toEqual(['Amina', 'Audu'])
    expect(computeTeamStandings([], abuja, players, events).map((t) => t.name).sort()).toEqual(['Abuja A', 'Abuja B'])

    const rivers = filterGamesByState(games, 'Rivers', opts)
    expect(rivers.map((g) => g.id)).toEqual(['r1', 'r2'])
    expect(computeCourtStandings(rivers, players, events).map((c) => c.court)).toEqual(['PH Court'])
    expect(computeCourtPlayerStandings(rivers, players, events, undefined, { minGames: 1 }).find((r) => r.name === 'Rume')!.mp).toBe(2)
  })

  it('narrows court options to the selected state and filters by court within that state', () => {
    const { games, players, events, courtRecords } = stateFixture()
    const opts = { courtRecords }
    expect(listCourts(filterGamesByState(games, ALL_STATES, opts)).sort()).toEqual(['Lekki Court', 'PH Court', 'Package B Court', LAGOS_CATALOG_COURT].sort())
    const lagosCourts = listCourts(filterGamesByState(games, 'Lagos', opts))
    expect(lagosCourts).toEqual(['Lekki Court', LAGOS_CATALOG_COURT])
    expect(listCourts(filterGamesByState(games, 'Rivers', opts))).toEqual(['PH Court'])

    const lekki = filterGamesByCourt(filterGamesByState(games, 'Lagos', opts), 'lekki court')
    expect(names(computeCourtPlayerStandings(lekki, players, events, 'Lekki Court', { minGames: 1 }))).toEqual(['Bola', 'Lanre'])
    expect(computeCourtPlayerStandings(lekki, players, events, 'Lekki Court', { minGames: 1 }).find((r) => r.name === 'Bola')).toMatchObject({ w: 1, l: 0 })

    // Switching state drops a court that is not in the new state, keeps one that is.
    expect(reconcileCourtSelection('Lekki Court', listCourts(filterGamesByState(games, 'Rivers', opts)))).toBe(ALL_COURTS)
    expect(reconcileCourtSelection('PH Court', listCourts(filterGamesByState(games, 'Rivers', opts)))).toBe('PH Court')
    expect(reconcileCourtSelection(ALL_COURTS, [])).toBe(ALL_COURTS)
  })

  it('labels a state scope', () => {
    expect(stateScopeLabel('Lagos')).toBe('Lagos State')
    expect(stateScopeLabel('Rivers')).toBe('Rivers State')
    expect(stateScopeLabel('Abuja (FCT)')).toBe('Abuja (FCT)')
    expect(stateScopeLabel(ALL_STATES)).toBe(ALL_STATES)
  })
})
