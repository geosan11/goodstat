import { beforeEach, describe, expect, it } from 'vitest'
import {
  boardSnapshotKey,
  diffLeaderboardRanks,
  evaluateSelfAscension,
  readRankSnapshot,
  writeRankSnapshot,
} from './leaderboardRanks'

beforeEach(() => {
  localStorage.clear()
})

describe('leaderboardRanks', () => {
  it('returns same for all rows when there is no previous snapshot', () => {
    const diff = diffLeaderboardRanks(null, [{ id: 'a' }, { id: 'b' }])
    expect(diff.a).toEqual({ direction: 'same', delta: 0, fromRank: 1, toRank: 1 })
    expect(diff.b).toEqual({ direction: 'same', delta: 0, fromRank: 2, toRank: 2 })
  })

  it('detects ascending, descending, unchanged, and new entries accurately', () => {
    const prev = { a: 1, b: 2, c: 3 }
    const diff = diffLeaderboardRanks(prev, [{ id: 'c' }, { id: 'b' }, { id: 'a' }, { id: 'd' }])
    expect(diff.c).toEqual({ direction: 'up', delta: 2, fromRank: 3, toRank: 1 })
    expect(diff.b).toEqual({ direction: 'same', delta: 0, fromRank: 2, toRank: 2 })
    expect(diff.a).toEqual({ direction: 'down', delta: -2, fromRank: 1, toRank: 3 })
    expect(diff.d).toEqual({ direction: 'new', delta: 0, fromRank: null, toRank: 4 })
  })

  it('persists and reads board rank snapshots', () => {
    const key = boardSnapshotKey('players', 'All Courts', 'overall')
    expect(readRankSnapshot(key)).toBeNull()
    writeRankSnapshot(key, [{ id: 'u:1' }, { id: 'u:2' }])
    expect(readRankSnapshot(key)).toEqual({ 'u:1': 1, 'u:2': 2 })
  })

  it('triggers self ascension events only when the player genuinely climbs ranks', () => {
    // First baseline visit: no ascension popup
    const first = evaluateSelfAscension('u:me', [
      { boardKey: 'all', boardLabel: 'All Courts', rows: [{ id: 'u:1' }, { id: 'u:2' }, { id: 'u:me' }] },
    ])
    expect(first).toEqual([])

    // Climbs from #3 -> #1
    const climbed = evaluateSelfAscension('u:me', [
      { boardKey: 'all', boardLabel: 'All Courts', rows: [{ id: 'u:me' }, { id: 'u:1' }, { id: 'u:2' }] },
    ])
    expect(climbed).toHaveLength(1)
    expect(climbed[0]).toMatchObject({ fromRank: 3, toRank: 1, delta: 2, isFirst: true, isTopThree: true })

    // Refresh at #1 does not double-fire
    const repeat = evaluateSelfAscension('u:me', [
      { boardKey: 'all', boardLabel: 'All Courts', rows: [{ id: 'u:me' }, { id: 'u:1' }, { id: 'u:2' }] },
    ])
    expect(repeat).toEqual([])

    // Dropping from #1 -> #2 does not fire rank-up
    const dropped = evaluateSelfAscension('u:me', [
      { boardKey: 'all', boardLabel: 'All Courts', rows: [{ id: 'u:1' }, { id: 'u:me' }, { id: 'u:2' }] },
    ])
    expect(dropped).toEqual([])
  })
})
