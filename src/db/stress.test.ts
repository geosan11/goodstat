import { beforeEach, describe, expect, it } from 'vitest'
import {
  addGamePlayerLocal,
  clearLocalUserData,
  createGameLocal,
  db,
  recordEventAndUpdateScoreLocal,
  voidLatestGameEventLocal,
} from './dexie'
import { flushObservability, pushQueue, type Remote } from '../lib/sync'
import { logError } from '../lib/errorTracker'
import { trackEvent } from '../lib/analytics'
import { boxScores } from '../lib/stats'
import type { EventType, SyncTable } from '../lib/types'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

describe('Phase 3 stress tests: rapid tapping, Undo spam, 50+ offline sync, partial failure', () => {
  it('handles 60 rapid concurrent stat taps with unique UUIDs, monotonic order, and exact score', async () => {
    const game = await createGameLocal({ created_by: 'u1', title: 'Stress Run' })
    const homeP = await addGamePlayerLocal({ game_id: game.id, guest_name: 'Home 1', side: 'home' })
    const awayP = await addGamePlayerLocal({ game_id: game.id, guest_name: 'Away 1', side: 'away' })

    const pattern: EventType[] = ['ft_made', 'fg2_made', 'fg3_made', 'reb_def', 'ast', 'stl', 'blk', 'pf', 'tov']
    // Fire 60 rapid taps concurrently (30 home, 30 away)
    await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        recordEventAndUpdateScoreLocal({
          game_id: game.id,
          game_player_id: i % 2 === 0 ? homeP.id : awayP.id,
          recorded_by: 'u1',
          event_type: pattern[i % pattern.length],
        }),
      ),
    )

    const events = await db.game_events.where('game_id').equals(game.id).sortBy('occurred_at')
    expect(events).toHaveLength(60)
    // All client_ids must be unique UUIDs
    expect(new Set(events.map((e) => e.client_id)).size).toBe(60)
    // Timestamps strictly monotonic
    for (let i = 1; i < events.length; i++) {
      expect(events[i].occurred_at > events[i - 1].occurred_at).toBe(true)
    }
    // Persisted game score matches client-side box score exactly
    const boxes = boxScores(events, [homeP.id, awayP.id])
    const savedGame = (await db.games.get(game.id))!
    expect(savedGame.home_score).toBe(boxes.get(homeP.id)!.pts)
    expect(savedGame.away_score).toBe(boxes.get(awayP.id)!.pts)
  })

  it('handles Undo spam (concurrent Undo taps beyond empty) with zero double-voids or negative scores', async () => {
    const game = await createGameLocal({ created_by: 'u1', title: 'Undo Spam' })
    const p = await addGamePlayerLocal({ game_id: game.id, guest_name: 'Shooter', side: 'home' })

    for (let i = 0; i < 10; i++) {
      await recordEventAndUpdateScoreLocal({ game_id: game.id, game_player_id: p.id, recorded_by: 'u1', event_type: 'fg3_made' })
    }
    expect((await db.games.get(game.id))!.home_score).toBe(30)

    // Spam 15 concurrent Undos against only 10 events
    const results = await Promise.all(Array.from({ length: 15 }, () => voidLatestGameEventLocal(game.id)))
    const actuallyVoided = results.filter(Boolean)
    expect(actuallyVoided).toHaveLength(10)
    // Every voided event id is distinct (zero double-voids)
    expect(new Set(actuallyVoided.map((e) => e!.id)).size).toBe(10)

    const savedGame = (await db.games.get(game.id))!
    expect(savedGame.home_score).toBe(0)
    expect(savedGame.away_score).toBe(0)
  })

  it('syncs 65 offline events in chunked batches, drains succeeded tables on partial failure, and retries failed ones with backoff', async () => {
    const game = await createGameLocal({ created_by: 'u1', title: 'Offline 65' })
    const p = await addGamePlayerLocal({ game_id: game.id, guest_name: 'Baller', side: 'home' })
    for (let i = 0; i < 65; i++) {
      await recordEventAndUpdateScoreLocal({ game_id: game.id, game_player_id: p.id, recorded_by: 'u1', event_type: 'fg2_made' })
    }
    // Undo 5 of them offline
    for (let i = 0; i < 5; i++) {
      await voidLatestGameEventLocal(game.id)
    }

    let failGameEventsOnce = true
    const seenUpserts: { table: SyncTable; n: number }[] = []
    const seenVoids: string[] = []
    const remote: Remote = {
      async upsert(table, rows) {
        if (table === 'game_events' && failGameEventsOnce) {
          failGameEventsOnce = false
          throw new Error('temporary 503')
        }
        seenUpserts.push({ table, n: rows.length })
      },
      async voidEvents(clientIds) { seenVoids.push(...clientIds) },
      async rpc() {},
      async remove() {},
      async pull() { return [] },
    }

    // Batch size 25 -> 65 events = 3 batches (25, 25, 15). First batch fails, rest succeed.
    const first = await pushQueue(remote, 25)
    expect(first.failed).toBe(25)
    // games & game_players already drained (not stuck behind failed game_events!)
    expect(seenUpserts.some((u) => u.table === 'games')).toBe(true)
    expect(seenUpserts.some((u) => u.table === 'game_players')).toBe(true)
    expect(seenVoids).toHaveLength(5)

    // Immediate non-forced sync skips items in backoff
    const skipped = await pushQueue(remote, 25, false)
    expect(skipped.skippedBackoff).toBe(25)

    // Forced retry drains the remaining 25 events cleanly
    const second = await pushQueue(remote, 25, true)
    expect(second.failed).toBe(0)
    expect(second.pushed).toBe(25)
    expect(await db.sync_queue.count()).toBe(0)
  })

  it('buffers error logs and analytics events offline and flushes them in batches on sync', async () => {
    await logError(new Error('Court crash test'), { screen: 'GameLogPage' })
    await trackEvent('game_started', { is_team_game: false })
    await trackEvent('stat_logged', { event_type: 'fg3_made' })
    await trackEvent('game_completed', { home_score: 21, away_score: 18 })
    await trackEvent('checkout_clicked', { source: 'upgrade_card' })

    expect(await db.error_logs.count()).toBe(1)
    expect(await db.analytics_events.count()).toBe(4)

    const pushedErrors: unknown[] = []
    const pushedAnalytics: unknown[] = []
    const remote: Remote = {
      async upsert() {},
      async rpc() {},
      async remove() {},
      async pull() { return [] },
      async insertErrorLogs(rows) { pushedErrors.push(...rows) },
      async insertAnalyticsEvents(rows) { pushedAnalytics.push(...rows) },
    }

    const res = await flushObservability(remote, 'auth-user-1')
    expect(res).toEqual({ errorsFlushed: 1, analyticsFlushed: 4 })
    expect(pushedErrors).toHaveLength(1)
    expect(pushedAnalytics).toHaveLength(4)
    expect(await db.error_logs.count()).toBe(0)
    expect(await db.analytics_events.count()).toBe(0)
  })

  it('clears all user-scoped local data on sign-out so shared devices never leak data', async () => {
    await createGameLocal({ created_by: 'user-a', title: 'Private Run' })
    expect(await db.games.count()).toBe(1)
    await clearLocalUserData()
    expect(await db.games.count()).toBe(0)
    expect(await db.sync_queue.count()).toBe(0)
  })
})
