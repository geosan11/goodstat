import type { BracketMatch, BracketRound, EventRegistration } from './types'

export const BRACKET_ROUNDS: readonly BracketRound[] = ['r16', 'qf', 'sf', 'f'] as const

export const ROUND_LABELS: Record<BracketRound, string> = {
  r16: 'Round of 16',
  qf: 'Quarterfinals',
  sf: 'Semifinals',
  f: 'Final',
}

export const ROUND_SHORT_LABELS: Record<BracketRound, string> = {
  r16: 'R16',
  qf: 'QF',
  sf: 'SF',
  f: 'Final',
}

export const ROUND_MATCH_COUNTS: Record<BracketRound, number> = {
  r16: 8,
  qf: 4,
  sf: 2,
  f: 1,
}

/** Standard 16-team single-elimination R16 seed pairings (1 vs 16, 8 vs 9, ..., 2 vs 15). */
export const STANDARD_R16_SEED_PAIRS: readonly [number, number][] = [
  [1, 16],
  [8, 9],
  [5, 12],
  [4, 13],
  [6, 11],
  [3, 14],
  [7, 10],
  [2, 15],
] as const

export const DEFAULT_TIPOFF_SLOTS: Record<BracketRound, readonly string[]> = {
  r16: ['9:00 AM', '9:30 AM', '10:00 AM', '10:30 AM', '11:00 AM', '11:30 AM', '12:00 PM', '12:30 PM'],
  qf: ['1:00 PM', '1:30 PM', '2:00 PM', '2:30 PM'],
  sf: ['3:15 PM', '4:00 PM'],
  f: ['5:00 PM'],
}

export const FORFEIT_WIN_SCORE = 20
export const FORFEIT_LOSS_SCORE = 0

export interface BracketSeedEntry {
  teamId: string
  name: string
  seed: number
}

export interface R16SlotRef {
  matchIndex: number
  side: 'a' | 'b'
}

export interface NextRoundTarget {
  round: BracketRound
  match_index: number
  slot: 'a' | 'b'
}

/** Deterministic target in the next round for a given match (null for final 'f'). */
export function nextRoundTarget(round: BracketRound, matchIndex: number): NextRoundTarget | null {
  if (round === 'f') return null
  const nextRound: BracketRound = round === 'r16' ? 'qf' : round === 'qf' ? 'sf' : 'f'
  return {
    round: nextRound,
    match_index: Math.floor(matchIndex / 2),
    slot: matchIndex % 2 === 0 ? 'a' : 'b',
  }
}

/**
 * Order active registrations by payment order (paid first by paid_at asc, then pending by created_at asc),
 * capped strictly at 16 teams for a 16-team knockout bracket.
 */
export function orderTeamsForSeeding(registrations: readonly EventRegistration[]): BracketSeedEntry[] {
  const active = registrations.filter((r) => !r.deleted_at && r.payment_status !== 'refunded')
  const sorted = [...active].sort((a, b) => {
    const aPaid = a.payment_status === 'paid' ? 0 : 1
    const bPaid = b.payment_status === 'paid' ? 0 : 1
    if (aPaid !== bPaid) return aPaid - bPaid
    const aTs = a.paid_at ?? a.created_at
    const bTs = b.paid_at ?? b.created_at
    const cmp = aTs.localeCompare(bTs)
    if (cmp !== 0) return cmp
    return a.registration_number.localeCompare(b.registration_number)
  })
  return sorted.slice(0, 16).map((r, idx) => ({
    teamId: r.id,
    name: r.player_name.trim() || r.registration_number,
    seed: idx + 1,
  }))
}

/** Fisher-Yates shuffle (supports injectable rng for deterministic tests). */
export function shuffleEntries<T>(items: readonly T[], rng: () => number = Math.random): T[] {
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = out[i]!
    out[i] = out[j]!
    out[j] = tmp
  }
  return out
}

/**
 * Generate a complete 15-match 16-team straight-knockout bracket (r16=8, qf=4, sf=2, f=1).
 * Defaults to registration payment order (1 vs 16, 8 vs 9, etc.); set randomize=true to shuffle.
 */
export function generate16TeamBracket(input: {
  eventId: string
  registrations: readonly EventRegistration[]
  randomize?: boolean
  rng?: () => number
  existingMatches?: readonly BracketMatch[]
  nowIso?: string
  makeId?: () => string
}): BracketMatch[] {
  const ts = input.nowIso ?? new Date().toISOString()
  const makeId = input.makeId ?? (() => crypto.randomUUID())

  const baseSeeds = orderTeamsForSeeding(input.registrations)
  const seedOrder = input.randomize
    ? shuffleEntries(baseSeeds, input.rng).map((entry, idx) => ({ ...entry, seed: idx + 1 }))
    : baseSeeds
  const placed: (BracketSeedEntry | null)[] = Array.from({ length: 16 }, (_, i) => seedOrder[i] ?? null)

  const existingByKey = new Map<string, BracketMatch>()
  for (const m of input.existingMatches ?? []) {
    if (!m.deleted_at) existingByKey.set(m.round + ':' + m.match_index, m)
  }

  const matches: BracketMatch[] = []

  for (let i = 0; i < 8; i++) {
    const [seedA, seedB] = STANDARD_R16_SEED_PAIRS[i]!
    const entryA = placed[seedA - 1] ?? null
    const entryB = placed[seedB - 1] ?? null
    const prev = existingByKey.get('r16:' + i)
    matches.push({
      id: prev?.id ?? makeId(),
      event_id: input.eventId,
      round: 'r16',
      match_index: i,
      tipoff_slot: prev?.tipoff_slot ?? DEFAULT_TIPOFF_SLOTS.r16[i] ?? null,
      team_a_id: entryA?.teamId ?? null,
      team_a_name: entryA?.name ?? null,
      team_a_seed: entryA ? seedA : null,
      team_b_id: entryB?.teamId ?? null,
      team_b_name: entryB?.name ?? null,
      team_b_seed: entryB ? seedB : null,
      score_a: null,
      score_b: null,
      status: 'scheduled',
      winner_side: null,
      winner_team_id: null,
      winner_name: null,
      forfeited_side: null,
      linked_game_id: null,
      deleted_at: null,
      created_at: prev?.created_at ?? ts,
      updated_at: ts,
    })
  }

  for (const round of ['qf', 'sf', 'f'] as const) {
    const count = ROUND_MATCH_COUNTS[round]
    for (let i = 0; i < count; i++) {
      const prev = existingByKey.get(round + ':' + i)
      matches.push({
        id: prev?.id ?? makeId(),
        event_id: input.eventId,
        round,
        match_index: i,
        tipoff_slot: prev?.tipoff_slot ?? DEFAULT_TIPOFF_SLOTS[round][i] ?? null,
        team_a_id: null,
        team_a_name: null,
        team_a_seed: null,
        team_b_id: null,
        team_b_name: null,
        team_b_seed: null,
        score_a: null,
        score_b: null,
        status: 'scheduled',
        winner_side: null,
        winner_team_id: null,
        winner_name: null,
        forfeited_side: null,
        linked_game_id: null,
        deleted_at: null,
        created_at: prev?.created_at ?? ts,
        updated_at: ts,
      })
    }
  }

  return matches
}

/** True once any bracket match has tipped off (live, final, forfeit, or linked to a game). */
export function isBracketLockedForSwap(matches: readonly BracketMatch[]): boolean {
  return matches.some((m) => !m.deleted_at && (m.status !== 'scheduled' || m.linked_game_id !== null))
}

/** Swap two Round-of-16 slots before the first game tips off. */
export function swapBracketR16Slots(
  matches: readonly BracketMatch[],
  first: R16SlotRef,
  second: R16SlotRef,
  nowIso: string = new Date().toISOString(),
): BracketMatch[] {
  if (isBracketLockedForSwap(matches)) {
    throw new Error('Bracket slots are locked once the first game has tipped off.')
  }
  if (first.matchIndex === second.matchIndex && first.side === second.side) {
    return [...matches]
  }
  const cloned = matches.map((m) => ({ ...m }))
  const m1 = cloned.find((m) => !m.deleted_at && m.round === 'r16' && m.match_index === first.matchIndex)
  const m2 = cloned.find((m) => !m.deleted_at && m.round === 'r16' && m.match_index === second.matchIndex)
  if (!m1 || !m2) {
    throw new Error('Round-of-16 match slot not found.')
  }

  const readSlot = (m: BracketMatch, side: 'a' | 'b') =>
    side === 'a'
      ? { id: m.team_a_id, name: m.team_a_name, seed: m.team_a_seed }
      : { id: m.team_b_id, name: m.team_b_name, seed: m.team_b_seed }

  const writeSlot = (m: BracketMatch, side: 'a' | 'b', val: { id: string | null; name: string | null; seed: number | null }) => {
    if (side === 'a') {
      m.team_a_id = val.id
      m.team_a_name = val.name
      m.team_a_seed = val.seed
    } else {
      m.team_b_id = val.id
      m.team_b_name = val.name
      m.team_b_seed = val.seed
    }
    m.updated_at = nowIso
  }

  const s1 = readSlot(m1, first.side)
  const s2 = readSlot(m2, second.side)
  writeSlot(m1, first.side, s2)
  writeSlot(m2, second.side, s1)
  return cloned
}

export interface MatchResolutionInput {
  scoreA: number
  scoreB: number
  forfeitedSide?: 'a' | 'b' | null
  nowIso?: string
}

/**
 * Pure, idempotent match resolution & auto-advancement.
 * Writes the winner into the exact next-round slot (team_a or team_b).
 */
export function resolveBracketMatchResult(
  matches: readonly BracketMatch[],
  matchId: string,
  input: MatchResolutionInput,
): { matches: BracketMatch[]; updated: BracketMatch[] } {
  const ts = input.nowIso ?? new Date().toISOString()
  const cloned = matches.map((m) => ({ ...m }))
  const current = cloned.find((m) => m.id === matchId && !m.deleted_at)
  if (!current) return { matches: cloned, updated: [] }

  const isForfeit = input.forfeitedSide === 'a' || input.forfeitedSide === 'b'
  const scoreA = isForfeit
    ? (input.forfeitedSide === 'a' ? FORFEIT_LOSS_SCORE : FORFEIT_WIN_SCORE)
    : Math.max(0, Math.round(input.scoreA))
  const scoreB = isForfeit
    ? (input.forfeitedSide === 'b' ? FORFEIT_LOSS_SCORE : FORFEIT_WIN_SCORE)
    : Math.max(0, Math.round(input.scoreB))

  let winnerSide: 'a' | 'b' | null = null
  if (isForfeit) {
    winnerSide = input.forfeitedSide === 'a' ? 'b' : 'a'
  } else if (scoreA > scoreB) {
    winnerSide = 'a'
  } else if (scoreB > scoreA) {
    winnerSide = 'b'
  }

  const winnerTeamId = winnerSide === 'a'
    ? current.team_a_id
    : winnerSide === 'b'
      ? current.team_b_id
      : null
  const winnerName = winnerSide === 'a'
    ? (current.team_a_name ?? 'Team A')
    : winnerSide === 'b'
      ? (current.team_b_name ?? 'Team B')
      : null
  const winnerSeed = winnerSide === 'a'
    ? current.team_a_seed
    : winnerSide === 'b'
      ? current.team_b_seed
      : null

  current.score_a = scoreA
  current.score_b = scoreB
  current.status = isForfeit ? 'forfeit' : 'final'
  current.forfeited_side = isForfeit ? input.forfeitedSide! : null
  current.winner_side = winnerSide
  current.winner_team_id = winnerTeamId
  current.winner_name = winnerName
  current.updated_at = ts

  const updated: BracketMatch[] = [current]

  if (winnerSide) {
    const target = nextRoundTarget(current.round, current.match_index)
    if (target) {
      const nextMatch = cloned.find(
        (m) => !m.deleted_at && m.round === target.round && m.match_index === target.match_index,
      )
      if (nextMatch) {
        if (target.slot === 'a') {
          nextMatch.team_a_id = winnerTeamId
          nextMatch.team_a_name = winnerName
          nextMatch.team_a_seed = winnerSeed
        } else {
          nextMatch.team_b_id = winnerTeamId
          nextMatch.team_b_name = winnerName
          nextMatch.team_b_seed = winnerSeed
        }
        nextMatch.updated_at = ts
        updated.push(nextMatch)
      }
    }
  }

  return { matches: cloned, updated }
}

export function formatBracketStatusLabel(status: BracketMatch['status']): string {
  switch (status) {
    case 'live': return 'LIVE'
    case 'final': return 'Final'
    case 'forfeit': return 'Final (FF)'
    default: return 'Scheduled'
  }
}

export function formatBracketScoreLine(match: BracketMatch): string {
  if (match.status === 'scheduled' && match.score_a == null && match.score_b == null) {
    return 'vs'
  }
  const a = match.score_a ?? 0
  const b = match.score_b ?? 0
  if (match.status === 'forfeit') {
    return a + '–' + b + ' · W (FF)'
  }
  return a + '–' + b
}

export function sortBracketMatches(matches: readonly BracketMatch[]): BracketMatch[] {
  const rank: Record<BracketRound, number> = { r16: 0, qf: 1, sf: 2, f: 3 }
  return [...matches]
    .filter((m) => !m.deleted_at)
    .sort((a, b) => rank[a.round] - rank[b.round] || a.match_index - b.match_index)
}
