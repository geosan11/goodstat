// Local leaderboard rank snapshot persistence, diffing, and self-ascension tracking.

export type RankDirection = 'up' | 'down' | 'new' | 'same'

export interface RankDelta {
  direction: RankDirection
  /** Positive for ascending (+2), negative for descending (-1), 0 otherwise. */
  delta: number
  fromRank: number | null
  toRank: number
}

export type RankSnapshot = Record<string, number>

const BOARD_PREFIX = 'goodstat-lb-ranks-v1:'
const SELF_PREFIX = 'goodstat-self-lb-rank-v1:'

export function boardSnapshotKey(variant: string, scope: string, metric: string): string {
  return BOARD_PREFIX + [variant, scope, metric].map((s) => s.trim().toLowerCase()).join(':')
}

export function readRankSnapshot(key: string): RankSnapshot | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object') return null
    return parsed as RankSnapshot
  } catch {
    return null
  }
}

export function writeRankSnapshot(key: string, rows: readonly { id: string }[]): RankSnapshot {
  const snap: RankSnapshot = {}
  rows.forEach((r, idx) => {
    snap[r.id] = idx + 1
  })
  try {
    localStorage.setItem(key, JSON.stringify(snap))
  } catch {
    /* ignore */
  }
  return snap
}

/**
 * Computes per-row rank movement between a previous snapshot and the current ordered rows.
 * If prev is null (first visit to this board), all rows return direction: 'same'.
 */
export function diffLeaderboardRanks(
  prev: RankSnapshot | null,
  currentRows: readonly { id: string }[],
): Record<string, RankDelta> {
  const result: Record<string, RankDelta> = {}
  const prevHasEntries = prev !== null && Object.keys(prev).length > 0

  currentRows.forEach((row, idx) => {
    const toRank = idx + 1
    if (!prevHasEntries) {
      result[row.id] = { direction: 'same', delta: 0, fromRank: toRank, toRank }
      return
    }
    const fromRank = prev[row.id]
    if (typeof fromRank !== 'number') {
      result[row.id] = { direction: 'new', delta: 0, fromRank: null, toRank }
      return
    }
    const delta = fromRank - toRank // positive = moved up (e.g. 4 -> 2 = +2)
    if (delta > 0) {
      result[row.id] = { direction: 'up', delta, fromRank, toRank }
    } else if (delta < 0) {
      result[row.id] = { direction: 'down', delta, fromRank, toRank }
    } else {
      result[row.id] = { direction: 'same', delta: 0, fromRank, toRank }
    }
  })

  return result
}

// ── Signed-in player ascension tracker (triggers global popup notifications) ──

interface StoredSelfRanks {
  initialized: boolean
  ranks: Record<string, { rank: number; total: number }>
}

export interface SelfAscensionEvent {
  boardKey: string
  boardLabel: string
  fromRank: number
  toRank: number
  delta: number
  isFirst: boolean
  isTopThree: boolean
}

function readSelfRanks(playerKey: string): StoredSelfRanks {
  try {
    const raw = localStorage.getItem(SELF_PREFIX + playerKey)
    if (!raw) return { initialized: false, ranks: {} }
    const parsed = JSON.parse(raw) as Partial<StoredSelfRanks>
    return {
      initialized: Boolean(parsed?.initialized),
      ranks: parsed?.ranks && typeof parsed.ranks === 'object' ? parsed.ranks : {},
    }
  } catch {
    return { initialized: false, ranks: {} }
  }
}

function writeSelfRanks(playerKey: string, state: StoredSelfRanks): void {
  try {
    localStorage.setItem(SELF_PREFIX + playerKey, JSON.stringify(state))
  } catch {
    /* ignore */
  }
}

/**
 * Compares the signed-in player's current ranks across one or more boards against
 * their previously recorded ranks and returns any genuine rank-ups (ascensions).
 */
export function evaluateSelfAscension(
  playerKey: string,
  boards: readonly { boardKey: string; boardLabel: string; rows: readonly { id: string }[] }[],
): SelfAscensionEvent[] {
  const prev = readSelfRanks(playerKey)
  const nextRanks: Record<string, { rank: number; total: number }> = { ...prev.ranks }
  const ascensions: SelfAscensionEvent[] = []

  for (const b of boards) {
    const idx = b.rows.findIndex((r) => r.id === playerKey)
    if (idx === -1) continue
    const toRank = idx + 1
    const total = b.rows.length
    const prior = prev.ranks[b.boardKey]

    if (prev.initialized && prior && total >= 2 && toRank < prior.rank) {
      ascensions.push({
        boardKey: b.boardKey,
        boardLabel: b.boardLabel,
        fromRank: prior.rank,
        toRank,
        delta: prior.rank - toRank,
        isFirst: toRank === 1,
        isTopThree: toRank <= 3,
      })
    }

    nextRanks[b.boardKey] = { rank: toRank, total }
  }

  writeSelfRanks(playerKey, { initialized: true, ranks: nextRanks })
  return ascensions
}
