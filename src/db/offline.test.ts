import { beforeEach, describe, expect, it } from 'vitest'
import {
  addGamePlayerLocal,
  createGameLocal,
  createTeamLocal,
  db,
  memberKey,
  recordEventLocal,
  removeTeamMemberLocal,
  saveProfileLocal,
  voidEventLocal,
} from './dexie'
import { chunk, compactQueue, installSyncTriggers, pullIncremental, pushQueue, type Remote } from '../lib/sync'
import type { SyncTable } from '../lib/types'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

function fakeRemote(server: Partial<Record<SyncTable, Record<string, unknown>[]>> = {}) {
  const calls = {
    upserts: [] as { table: SyncTable; n: number }[],
    voids: [] as string[],
    removes: [] as { table: SyncTable; ids: string[] }[],
    pulls: [] as { table: SyncTable; since: string }[],
  }
  const remote: Remote = {
    async upsert(table, rows) { calls.upserts.push({ table, n: rows.length }) },
    async voidEvents(clientIds) { calls.voids.push(...clientIds) },
    async rpc() {},
    async remove(table, ids) { calls.removes.push({ table, ids }) },
    async pull(table, since, limit) {
      calls.pulls.push({ table, since })
      return (server[table] ?? []).filter((r) => String(r.updated_at) > since).slice(0, limit)
    },
  }
  return { remote, calls }
}

describe('Dexie offline writes + sync queue', () => {
  it('writes locally first, strips billing fields from profile sync, and queues each change', async () => {
    const ts = new Date().toISOString()
    await saveProfileLocal({
      id: 'u1', handle: 'george', display_name: 'George', position: 'SG',
      height_cm: 185, jersey_number: 23, bio: null, avatar_url: null,
      plan_tier: 'free', subscription_status: 'free',
      paystack_customer_code: null, paystack_subscription_code: null, subscription_updated_at: null,
      created_at: ts, updated_at: ts,
    })
    const game = await createGameLocal({ created_by: 'u1', title: 'Saturday run' })
    expect(game.team_id).toBeNull() // pickup game
    const p = await addGamePlayerLocal({ game_id: game.id, guest_name: 'Guest 1' })
    const ev = await recordEventLocal({ game_id: game.id, game_player_id: p.id, recorded_by: 'u1', event_type: 'fg3_made' })
    expect(ev.client_id).toMatch(/^[0-9a-f-]{36}$/i)

    const q = await db.sync_queue.toArray()
    expect(q.map((i) => i.table)).toEqual(['profiles', 'games', 'game_players', 'game_events'])
    expect(q[0].payload).not.toHaveProperty('subscription_status')
    expect(q[0].payload).not.toHaveProperty('plan_tier')
  })

  it('voids an event locally (instant Undo) and syncs the void tombstone', async () => {
    const game = await createGameLocal({ created_by: 'u1' })
    const p = await addGamePlayerLocal({ game_id: game.id, guest_name: 'G' })
    const ev = await recordEventLocal({ game_id: game.id, game_player_id: p.id, recorded_by: 'u1', event_type: 'fg2_made' })
    const voided = await voidEventLocal(ev.id)
    expect(voided?.voided).toBe(true)

    const { remote, calls } = fakeRemote()
    const res = await pushQueue(remote)
    expect(res.failed).toBe(0)
    expect(calls.voids).toEqual([ev.client_id])
  })

  it('removes a team member locally and queues delete for sync', async () => {
    const ts = new Date().toISOString()
    await db.team_members.put({ key: memberKey('t1', 'u2'), team_id: 't1', user_id: 'u2', role: 'member', joined_at: ts, updated_at: ts })
    await removeTeamMemberLocal('t1', 'u2')
    expect(await db.team_members.get(memberKey('t1', 'u2'))).toBeUndefined()
    const { remote, calls } = fakeRemote()
    await pushQueue(remote)
    expect(calls.removes).toEqual([{ table: 'team_members', ids: ['t1:u2'] }])
  })

  it('pushes queued writes in batches, one request per table, then clears the queue', async () => {
    const game = await createGameLocal({ created_by: 'u1' })
    const p = await addGamePlayerLocal({ game_id: game.id, guest_name: 'G' })
    for (let i = 0; i < 25; i++) await recordEventLocal({ game_id: game.id, game_player_id: p.id, recorded_by: 'u1', event_type: 'fg2_made' })
    const { remote, calls } = fakeRemote()
    const res = await pushQueue(remote)
    expect(res.failed).toBe(0)
    expect(res.requests).toBe(3)
    expect(calls.upserts.find((u) => u.table === 'game_events')?.n).toBe(25)
    expect(await db.sync_queue.count()).toBe(0)
  })

  it('splits large queues into fixed-size batches', () => {
    expect(chunk(Array.from({ length: 450 }), 200).map((c) => c.length)).toEqual([200, 200, 50])
  })

  it('compacts repeated edits of the same record to the latest state', async () => {
    await createTeamLocal({ owner_id: 'u1', name: 'A' })
    const items = await db.sync_queue.toArray()
    const dup = [...items, { ...items[0], seq: 99, payload: { ...items[0].payload, name: 'B' } }]
    const c = compactQueue(dup)
    expect(c).toHaveLength(1)
    expect(c[0].payload.name).toBe('B')
  })

  it('keeps failed items queued for the next sync', async () => {
    await createGameLocal({ created_by: 'u1' })
    const remote: Remote = { async upsert() { throw new Error('network') }, async rpc() {}, async remove() {}, async pull() { return [] } }
    const res = await pushQueue(remote)
    expect(res.failed).toBe(1)
    const q = await db.sync_queue.toArray()
    expect(q).toHaveLength(1)
    expect(q[0].attempts).toBe(1)
  })

  it('pulls incrementally using the stored cursor', async () => {
    const server = { games: [
      { id: 'g1', updated_at: '2026-01-01T00:00:00.000Z' },
      { id: 'g2', updated_at: '2026-02-01T00:00:00.000Z' },
    ] }
    const { remote, calls } = fakeRemote(server)
    await pullIncremental(remote)
    expect(await db.games.count()).toBe(2)
    server.games.push({ id: 'g3', updated_at: '2026-03-01T00:00:00.000Z' })
    calls.pulls.length = 0
    const second = await pullIncremental(remote)
    const gamesPull = calls.pulls.find((p) => p.table === 'games')!
    expect(gamesPull.since).toBe('2026-02-01T00:00:00.000Z')
    expect(second.pulled).toBe(1)
    expect(await db.games.count()).toBe(3)
  })

  it('does not start any polling timer', () => {
    const orig = globalThis.setInterval
    let timers = 0
    globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => { timers++; return orig(...args) }) as typeof setInterval
    try {
      const stop = installSyncTriggers(() => false)
      stop()
    } finally {
      globalThis.setInterval = orig
    }
    expect(timers).toBe(0)
  })
})
