import { db, getMeta, memberKey, setMeta } from '../db/dexie'
import { getSupabase } from './supabase'
import type { SyncQueueItem, SyncTable } from './types'

/**
 * Offline-first incremental sync.
 *
 * Push: queued local writes are sent in batches (one request per table/op),
 *       never row by row.
 * Pull: each table is fetched with `updated_at > last cursor`, never a full refetch.
 * Triggers: app start, the browser coming back online, returning to the tab,
 *       and a manual "Sync now". There is NO timer or polling loop.
 */

export const BATCH_SIZE = 200
const EPOCH = '1970-01-01T00:00:00.000Z'

/** Push order respects foreign keys. */
export const PUSH_ORDER: SyncTable[] = ['profiles', 'teams', 'games', 'team_invites', 'game_players', 'game_events', 'team_members']
export const PULL_ORDER: SyncTable[] = ['profiles', 'teams', 'team_members', 'team_invites', 'games', 'game_players', 'game_events']

export interface Remote {
  upsert(table: SyncTable, rows: Record<string, unknown>[], onConflict: string): Promise<void>
  voidEvents?(clientIds: string[]): Promise<void>
  rpc(fn: string, args: Record<string, unknown>): Promise<void>
  remove(table: SyncTable, ids: string[], payloads?: Record<string, unknown>[]): Promise<void>
  /** Rows with updated_at strictly greater than `since`, ascending, at most `limit`. */
  pull(table: SyncTable, since: string, limit: number): Promise<Record<string, unknown>[]>
}

export function supabaseRemote(): Remote | null {
  const sb = getSupabase()
  if (!sb) return null
  return {
    async upsert(table, rows, onConflict) {
      const { error } = await sb.from(table).upsert(rows, { onConflict, ignoreDuplicates: table === 'game_events' })
      if (error) throw new Error(error.message)
    },
    async voidEvents(clientIds) {
      const { error } = await sb.from('game_events').update({ voided: true }).in('client_id', clientIds)
      if (error) throw new Error(error.message)
    },
    async rpc(fn, args) {
      const { error } = await sb.rpc(fn, args)
      if (error) throw new Error(error.message)
    },
    async remove(table, ids, payloads) {
      if (table === 'team_members' && payloads) {
        for (const p of payloads) {
          const { error } = await sb
            .from('team_members')
            .delete()
            .eq('team_id', String(p.team_id))
            .eq('user_id', String(p.user_id))
          if (error) throw new Error(error.message)
        }
        return
      }
      const { error } = await sb.from(table).delete().in('id', ids)
      if (error) throw new Error(error.message)
    },
    async pull(table, since, limit) {
      const { data, error } = await sb.from(table).select('*').gt('updated_at', since).order('updated_at', { ascending: true }).limit(limit)
      if (error) throw new Error(error.message)
      return (data ?? []) as Record<string, unknown>[]
    },
  }
}

const conflictKey = (t: SyncTable) => (t === 'team_members' ? 'team_id,user_id' : t === 'game_events' ? 'client_id' : 'id')

export interface PushResult { pushed: number; failed: number; requests: number }

/** Collapse the queue: keep only the latest queued state per record+op. */
export function compactQueue(items: SyncQueueItem[]): SyncQueueItem[] {
  const latest = new Map<string, SyncQueueItem>()
  for (const it of [...items].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))) {
    latest.set(it.table + '|' + it.op + '|' + it.record_id, it)
  }
  return [...latest.values()]
}

export function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
  return out
}

export async function pushQueue(remote: Remote, batchSize = BATCH_SIZE): Promise<PushResult> {
  const items = await db.sync_queue.orderBy('seq').toArray()
  const result: PushResult = { pushed: 0, failed: 0, requests: 0 }
  if (items.length === 0) return result

  const compacted = compactQueue(items)
  for (const table of PUSH_ORDER) {
    const mine = compacted.filter((i) => i.table === table)
    for (const op of ['upsert', 'void', 'delete', 'rpc'] as const) {
      const group = mine.filter((i) => i.op === op)
      if (op === 'rpc') {
        for (const it of group) {
          result.requests++
          try {
            await remote.rpc(String(it.payload.fn), (it.payload.args ?? {}) as Record<string, unknown>)
            result.pushed++
          } catch (e) {
            result.failed++
            await markFailed(table, it, e)
          }
        }
        continue
      }
      for (const batch of chunk(group, batchSize)) {
        result.requests++
        try {
          if (op === 'upsert') {
            await remote.upsert(table, batch.map((b) => b.payload), conflictKey(table))
          } else if (op === 'void') {
            const clientIds = batch.map((b) => String(b.payload.client_id))
            if (remote.voidEvents) await remote.voidEvents(clientIds)
          } else {
            await remote.remove(table, batch.map((b) => b.record_id), batch.map((b) => b.payload))
          }
          result.pushed += batch.length
        } catch (e) {
          result.failed += batch.length
          for (const it of batch) await markFailed(table, it, e)
        }
      }
    }
  }

  if (result.failed === 0) {
    const maxSeq = Math.max(...items.map((i) => i.seq ?? 0))
    await db.sync_queue.where('seq').belowOrEqual(maxSeq).delete()
    await clearDirty(compacted)
  }
  return result
}

async function markFailed(table: SyncTable, it: SyncQueueItem, e: unknown) {
  const msg = e instanceof Error ? e.message : String(e)
  await db.sync_queue.where('table').equals(table).filter((q) => q.record_id === it.record_id)
    .modify((q) => { q.attempts += 1; q.last_error = msg })
}

async function clearDirty(items: SyncQueueItem[]) {
  for (const it of items) {
    if (it.op !== 'upsert' && it.op !== 'void') continue
    switch (it.table) {
      case 'team_members': {
        const key = memberKey(String(it.payload.team_id), String(it.payload.user_id))
        await db.team_members.update(key, { _dirty: 0 })
        break
      }
      case 'profiles': await db.profiles.update(it.record_id, { _dirty: 0 }); break
      case 'teams': await db.teams.update(it.record_id, { _dirty: 0 }); break
      case 'team_invites': await db.team_invites.update(it.record_id, { _dirty: 0 }); break
      case 'games': await db.games.update(it.record_id, { _dirty: 0 }); break
      case 'game_players': await db.game_players.update(it.record_id, { _dirty: 0 }); break
      case 'game_events': await db.game_events.update(it.record_id, { _dirty: 0 }); break
    }
  }
}

export interface PullResult { pulled: number; requests: number }

async function storeRows(table: SyncTable, rows: Record<string, unknown>[]) {
  if (rows.length === 0) return
  switch (table) {
    case 'team_members':
      await db.team_members.bulkPut(rows.map((r) => ({ ...r, key: memberKey(String(r.team_id), String(r.user_id)) })) as never[])
      return
    case 'game_events': {
      for (const r of rows) {
        const local = await db.game_events.where('client_id').equals(String(r.client_id)).first()
        if (local && local._dirty) continue
        await db.game_events.put({ ...(local ? { id: local.id } : {}), ...r, id: local?.id ?? String(r.id) } as never)
      }
      return
    }
    default: {
      const tbl = db.table(table)
      for (const r of rows) {
        const local = await tbl.get(String(r.id))
        if (local && (local as { _dirty?: number })._dirty) continue
        await tbl.put(r as never)
      }
    }
  }
}

export async function pullIncremental(remote: Remote, pageSize = 500): Promise<PullResult> {
  const res: PullResult = { pulled: 0, requests: 0 }
  for (const table of PULL_ORDER) {
    const key = 'cursor:' + table
    let cursor = (await getMeta(key)) ?? EPOCH
    for (;;) {
      res.requests++
      const rows = await remote.pull(table, cursor, pageSize)
      await storeRows(table, rows)
      res.pulled += rows.length
      if (rows.length > 0) {
        cursor = String(rows[rows.length - 1].updated_at)
        await setMeta(key, cursor)
      }
      if (rows.length < pageSize) break
    }
  }
  await setMeta('last_sync_at', new Date().toISOString())
  return res
}

export interface SyncResult { push: PushResult; pull: PullResult }

let inFlight: Promise<SyncResult> | null = null

/** Push queued changes, then pull only what changed since the last cursor. */
export function syncNow(remote: Remote | null = supabaseRemote()): Promise<SyncResult | null> {
  if (!remote) return Promise.resolve(null)
  if (inFlight) return inFlight
  inFlight = (async () => {
    const push = await pushQueue(remote)
    const pull = await pullIncremental(remote)
    return { push, pull }
  })().finally(() => { inFlight = null })
  return inFlight
}

/**
 * Event-driven sync triggers only. Returns a cleanup function.
 * Deliberately no setInterval.
 */
export function installSyncTriggers(canSync: () => boolean, run: () => unknown = () => syncNow()) {
  const maybe = () => { if (canSync() && (typeof navigator === 'undefined' || navigator.onLine)) void run() }
  const onVisible = () => { if (document.visibilityState === 'visible') maybe() }
  window.addEventListener('online', maybe)
  document.addEventListener('visibilitychange', onVisible)
  maybe()
  return () => {
    window.removeEventListener('online', maybe)
    document.removeEventListener('visibilitychange', onVisible)
  }
}

export async function pendingCount(): Promise<number> {
  return db.sync_queue.count()
}
