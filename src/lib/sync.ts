import { trackEvent } from './analytics'
import { db, newId, getMeta, memberKey, setMeta, feedPostSyncPayload, type LocalFeedPost } from '../db/dexie'
import { mergeTicketRedemptionAuthority } from './tickets'
import { preserveLocalGameVerification, stripLocalGameFields } from './gameVerification'
import { dataUrlToBlob, FEED_VIDEO_BUCKET, videoExtension } from './feedVideo'
import { getSupabase } from './supabase'
import type { AnalyticsEventEntry, ErrorLogEntry, SyncQueueItem, SyncTable } from './types'

/**
 * Offline-first incremental sync.
 *
 * Push: queued local writes are sent in batches (one request per table/op),
 *       draining each succeeded batch immediately and applying exponential
 *       backoff to failed batches so partial failures never stall the queue.
 * Pull: each table is fetched with `updated_at > last cursor`, never a full refetch.
 * Observability: local error_logs and analytics_events flush in batches during
 *       normal sync (zero extra polling).
 * Triggers: app start, the browser coming back online, returning to the tab,
 *       and a manual "Sync now". There is NO timer or polling loop.
 */

export const BATCH_SIZE = 200
const EPOCH = '1970-01-01T00:00:00.000Z'
const BASE_BACKOFF_MS = 2_000
const MAX_BACKOFF_MS = 300_000

/** Push order respects foreign keys. */
/** Onboarding fields kept on the local Dexie profile; not columns on public.profiles. */
export const LOCAL_ONLY_PROFILE_KEYS = [
  'role', 'weight_kg', 'state', 'city', 'home_court', 'skill_level', 'goals', 'notifications_enabled', 'onboarding_completed_at',
] as const

export const PUSH_ORDER: SyncTable[] = ['profiles', 'teams', 'games', 'team_invites', 'game_players', 'game_events', 'team_members', 'feedback', 'feed_posts', 'marketplace_listings', 'competition_checkins', 'user_follows', 'competition_alerts', 'events', 'event_registrations', 'event_organizers', 'event_checklist_items', 'stat_claims', 'bracket_matches', 'tickets', 'scan_logs', 'event_staff']
export const PULL_ORDER: SyncTable[] = ['profiles', 'teams', 'team_members', 'team_invites', 'games', 'game_players', 'game_events', 'feed_posts', 'marketplace_listings', 'competition_checkins', 'user_follows', 'competition_alerts', 'events', 'event_registrations', 'event_organizers', 'event_checklist_items', 'stat_claims', 'bracket_matches', 'tickets', 'scan_logs', 'event_staff']

export interface Remote {
  upsert(table: SyncTable, rows: Record<string, unknown>[], onConflict: string): Promise<void>
  voidEvents?(clientIds: string[], audits?: Record<string, unknown>[]): Promise<void>
  rpc(fn: string, args: Record<string, unknown>): Promise<void>
  remove(table: SyncTable, ids: string[], payloads?: Record<string, unknown>[]): Promise<void>
  /** Rows with updated_at strictly greater than `since`, ascending, at most `limit`. */
  pull(table: SyncTable, since: string, limit: number): Promise<Record<string, unknown>[]>
  insertErrorLogs?(rows: ErrorLogEntry[]): Promise<void>
  insertAnalyticsEvents?(rows: AnalyticsEventEntry[]): Promise<void>
}

export function supabaseRemote(): Remote | null {
  const sb = getSupabase()
  if (!sb) return null
  return {
    async upsert(table, rows, onConflict) {
      const { error } = await sb.from(table).upsert(rows, { onConflict, ignoreDuplicates: table === 'game_events' || table === 'feedback' })
      if (error) throw new Error(error.message)
    },
    async voidEvents(clientIds, audits) {
      // Plain Undo keeps the original single update. Corrections / audited voids carry
      // void_reason, voided_at, voided_by (columns from migration 0007), updated per row.
      const audited = (audits ?? []).filter((a) => a.void_reason)
      if (audited.length === 0) {
        const { error } = await sb.from('game_events').update({ voided: true }).in('client_id', clientIds)
        if (error) throw new Error(error.message)
        return
      }
      for (const a of audits ?? []) {
        const patch: Record<string, unknown> = { voided: true }
        if (a.void_reason) {
          patch.void_reason = a.void_reason
          patch.voided_at = a.voided_at ?? null
          if (a.voided_by) patch.voided_by = a.voided_by
        }
        const { error } = await sb.from('game_events').update(patch).eq('client_id', String(a.client_id))
        if (error) throw new Error(error.message)
      }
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
    async insertErrorLogs(rows) {
      const { error } = await sb.from('error_logs').insert(rows)
      if (error) throw new Error(error.message)
    },
    async insertAnalyticsEvents(rows) {
      const { error } = await sb.from('analytics_events').insert(rows)
      if (error) throw new Error(error.message)
    },
  }
}

/**
 * Tables whose server migration may not be applied yet (marketplace: 0009). A
 * "missing table" error for these is skipped silently: queued writes stay local
 * and are retried on the next normal sync trigger, and the sync status is not
 * marked as failed. No polling.
 */
const OPTIONAL_TABLES: ReadonlySet<SyncTable> = new Set<SyncTable>(['marketplace_listings', 'competition_checkins', 'user_follows', 'competition_alerts', 'events', 'event_registrations', 'event_organizers', 'event_checklist_items', 'stat_claims', 'bracket_matches', 'tickets', 'scan_logs', 'event_staff'])

export function isMissingTableError(reason: string): boolean {
  const m = reason.toLowerCase()
  return m.includes('42p01') || m.includes('pgrst205') || m.includes('could not find the table')
    || (m.includes('relation') && m.includes('does not exist')) || m.includes('404')
}

function isDeferredOptional(table: SyncTable, reason: string) {
  return OPTIONAL_TABLES.has(table) && isMissingTableError(reason)
}

const conflictKey = (t: SyncTable) => (t === 'team_members' ? 'team_id,user_id' : t === 'game_events' ? 'client_id' : 'id')

export interface PushResult { pushed: number; failed: number; skippedBackoff: number; requests: number }

export function computeBackoffMs(attempts: number): number {
  return Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * Math.pow(2, Math.max(0, attempts - 1)))
}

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


function isMissingVideoColumnError(reason: string): boolean {
  const m = reason.toLowerCase()
  return m.includes('video_url') || m.includes('video_poster_url') || m.includes('video_duration_sec') || m.includes('pgrst204')
}

/** competition_rules is kept on the local Dexie event; not a column on public.events yet. */
export const LOCAL_ONLY_EVENT_KEYS = ['competition_rules'] as const

function isMissingBannerColumnError(reason: string): boolean {
  const m = reason.toLowerCase()
  return m.includes('banner_url') || m.includes('pgrst204') || m.includes('42703')
}

function stripEventBannerField(row: Record<string, unknown>): Record<string, unknown> {
  const { banner_url: _b, ...rest } = row
  void _b
  return rest
}

function stripLocalEventFields(row: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...row }
  for (const key of LOCAL_ONLY_EVENT_KEYS) delete rest[key]
  // Never push local compressed data URLs to public.events; only sync Storage URLs or null removals.
  if (typeof rest.banner_url === 'string' && rest.banner_url.startsWith('data:')) {
    delete rest.banner_url
  }
  return rest
}

function stripVideoFields(row: Record<string, unknown>): Record<string, unknown> {
  const { video_url: _u, video_poster_url: _p, video_duration_sec: _d, ...rest } = row
  void _u; void _p; void _d
  return rest
}

/**
 * Upload locally stored Feed videos to Supabase Storage when signed in and online.
 * A missing bucket or a failed upload never drops the post: the clip keeps playing
 * from the local blob and the upload is retried on the next normal sync trigger.
 */
export async function uploadPendingFeedVideos(userId: string | null): Promise<number> {
  const sb = getSupabase()
  if (!sb || !userId) return 0
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0
  const pending = await db.feed_video_blobs.filter((b) => b.uploaded === 0).toArray()
  let uploaded = 0
  for (const rec of pending) {
    const post = await db.feed_posts.get(rec.post_id)
    if (!post || post.deleted_at) {
      await db.feed_video_blobs.delete(rec.post_id)
      continue
    }
    try {
      const ext = videoExtension(rec.mime || rec.blob.type || 'video/mp4')
      const path = userId + '/' + rec.post_id + '.' + ext
      const up = await sb.storage.from(FEED_VIDEO_BUCKET).upload(path, rec.blob, {
        contentType: rec.mime || rec.blob.type || 'video/mp4',
        upsert: true,
      })
      if (up.error) continue
      const publicUrl = sb.storage.from(FEED_VIDEO_BUCKET).getPublicUrl(path).data.publicUrl
      let posterUrl = post.video_poster_url ?? rec.poster_data_url ?? null
      if (rec.poster_data_url?.startsWith('data:')) {
        const poster = dataUrlToBlob(rec.poster_data_url)
        if (poster) {
          const ppath = userId + '/' + rec.post_id + '.jpg'
          const pup = await sb.storage.from(FEED_VIDEO_BUCKET).upload(ppath, poster, {
            contentType: 'image/jpeg',
            upsert: true,
          })
          if (!pup.error) posterUrl = sb.storage.from(FEED_VIDEO_BUCKET).getPublicUrl(ppath).data.publicUrl
        }
      }
      const next: LocalFeedPost = {
        ...post,
        video_url: publicUrl,
        video_poster_url: posterUrl,
        updated_at: new Date().toISOString(),
        _dirty: 1,
      }
      await db.feed_posts.put(next)
      await db.feed_video_blobs.update(rec.post_id, { uploaded: 1 })
      await db.sync_queue.add({
        table: 'feed_posts',
        op: 'upsert',
        record_id: rec.post_id,
        payload: feedPostSyncPayload(next),
        created_at: next.updated_at,
        attempts: 0,
        last_error: null,
        next_retry_at: null,
      })
      uploaded++
    } catch {
      // Keep the local blob. The post is already saved on this device.
    }
  }
  return uploaded
}

export async function pushQueue(remote: Remote, batchSize = BATCH_SIZE, force = false, pushUserId: string | null = null): Promise<PushResult> {
  await uploadPendingFeedVideos(pushUserId)
  const items = await db.sync_queue.orderBy('seq').toArray()
  const result: PushResult = { pushed: 0, failed: 0, skippedBackoff: 0, requests: 0 }
  if (items.length === 0) return result

  const nowMs = Date.now()
  // Map each compacted key to all raw seqs that it supersedes so succeeded batches drain cleanly.
  const seqsByKey = new Map<string, number[]>()
  for (const it of items) {
    const k = it.table + '|' + it.op + '|' + it.record_id
    const list = seqsByKey.get(k) ?? []
    if (it.seq != null) list.push(it.seq)
    seqsByKey.set(k, list)
  }

  const compacted = compactQueue(items).filter((it) => {
    if (!force && it.next_retry_at && Date.parse(it.next_retry_at) > nowMs) {
      result.skippedBackoff++
      return false
    }
    return true
  })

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
            await drainBatch([it], seqsByKey)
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
            const rows = batch.map((b) => (table === 'events' ? stripLocalEventFields(b.payload) : table === 'games' ? stripLocalGameFields(b.payload) : b.payload))
            await remote.upsert(table, table === 'feedback' && pushUserId ? rows.map((r) => ({ ...r, user_id: pushUserId }))
              : table === 'feed_posts' && pushUserId ? rows.map((r) => ({ ...r, author_id: pushUserId }))
              : table === 'marketplace_listings' && pushUserId ? rows.map((r) => ({ ...r, seller_user_id: pushUserId }))
              : table === 'user_follows' && pushUserId ? rows.map((r) => ({ ...r, follower_user_id: pushUserId }))
              : table === 'competition_alerts' && pushUserId ? rows.map((r) => ({ ...r, organizer_user_id: pushUserId }))
              : table === 'stat_claims' && pushUserId ? rows.map((r) => ({ ...r, created_by: pushUserId })) : rows, conflictKey(table))
          } else if (op === 'void') {
            const clientIds = batch.map((b) => String(b.payload.client_id))
            if (remote.voidEvents) await remote.voidEvents(clientIds, batch.map((b) => b.payload))
          } else {
            await remote.remove(table, batch.map((b) => b.record_id), batch.map((b) => b.payload))
          }
          result.pushed += batch.length
          await drainBatch(batch, seqsByKey)
        } catch (e) {
          const reason = e instanceof Error ? e.message : String(e)
          if (table === 'events' && op === 'upsert' && isMissingBannerColumnError(reason)) {
            try {
              const rows = batch.map((b) => stripEventBannerField(stripLocalEventFields(b.payload)))
              await remote.upsert(table, rows, conflictKey(table))
              const plain = batch.filter((b) => !(typeof b.payload.banner_url === 'string' && /^https?:\/\//.test(b.payload.banner_url)))
              result.pushed += plain.length
              if (plain.length) await drainBatch(plain, seqsByKey)
              // banner_url is not on the server yet: keep events with uploaded Storage URLs queued
              // so their banner syncs automatically once migration 0018 is applied.
              continue
            } catch (retryErr) {
              result.failed += batch.length
              for (const it of batch) await markFailed(table, it, retryErr)
              continue
            }
          }
          if (table === 'feed_posts' && op === 'upsert' && isMissingVideoColumnError(reason)) {
            try {
              const rows = batch.map((b) => stripVideoFields(b.payload))
              await remote.upsert(table, pushUserId ? rows.map((r) => ({ ...r, author_id: pushUserId })) : rows, conflictKey(table))
              const plain = batch.filter((b) => b.payload.video_duration_sec == null && b.payload.video_url == null)
              const held = batch.filter((b) => !plain.includes(b))
              result.pushed += plain.length
              if (plain.length) await drainBatch(plain, seqsByKey)
              // Video columns are not on the server yet: keep those posts queued so the
              // video metadata syncs after migration 0013, without marking sync failed.
              void held
              continue
            } catch (retryErr) {
              result.failed += batch.length
              for (const it of batch) await markFailed(table, it, retryErr)
              continue
            }
          }
          if (isDeferredOptional(table, reason)) continue
          result.failed += batch.length
          for (const it of batch) await markFailed(table, it, e)
        }
      }
    }
  }

  return result
}

async function drainBatch(batch: SyncQueueItem[], seqsByKey: Map<string, number[]>) {
  const seqs: number[] = []
  for (const it of batch) {
    const list = seqsByKey.get(it.table + '|' + it.op + '|' + it.record_id)
    if (list) seqs.push(...list)
  }
  if (seqs.length > 0) await db.sync_queue.bulkDelete(seqs)
  await clearDirty(batch)
}

async function markFailed(table: SyncTable, it: SyncQueueItem, e: unknown) {
  const msg = e instanceof Error ? e.message : String(e)
  await db.sync_queue.where('table').equals(table).filter((q) => q.record_id === it.record_id && q.op === it.op)
    .modify((q) => {
      q.attempts += 1
      q.last_error = msg
      q.next_retry_at = new Date(Date.now() + computeBackoffMs(q.attempts)).toISOString()
    })
}

async function clearDirty(items: SyncQueueItem[]) {
  for (const it of items) {
    if (it.op !== 'upsert' && it.op !== 'void' && it.op !== 'rpc') continue
    // Only clear _dirty if no other queued ops remain for this record (e.g., pending void after upsert)
    const remaining = await db.sync_queue.where('table').equals(it.table).filter((q) => q.record_id === it.record_id).count()
    if (remaining > 0) continue
    if (it.op === 'rpc' && it.payload?.fn === 'rename_own_ticket') {
      const { p_ticket_id, p_name } = it.payload.args as { p_ticket_id: string; p_name: string }
      const ticket = await db.tickets.get(p_ticket_id)
      if (ticket) {
        await db.tickets.update(p_ticket_id, {
          attendee_name: p_name,
          updated_at: new Date().toISOString(),
          _dirty: 0,
        })
      }
      continue
    }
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
      case 'feedback': await db.feedback_entries.update(it.record_id, { _dirty: 0 }); break
      case 'feed_posts': await db.feed_posts.update(it.record_id, { _dirty: 0 }); break
      case 'marketplace_listings': await db.marketplace_listings.update(it.record_id, { _dirty: 0, sync_status: 'synced' }); break
      case 'competition_checkins': await db.competition_checkins.update(it.record_id, { _dirty: 0 }); break
      case 'user_follows': await db.user_follows.update(it.record_id, { _dirty: 0 }); break
      case 'competition_alerts': await db.competition_alerts.update(it.record_id, { _dirty: 0 }); break
      case 'events': await db.events.update(it.record_id, { _dirty: 0 }); break
      case 'event_registrations': await db.event_registrations.update(it.record_id, { _dirty: 0 }); break
      case 'event_organizers': await db.event_organizers.update(it.record_id, { _dirty: 0 }); break
      case 'event_checklist_items': await db.event_checklist_items.update(it.record_id, { _dirty: 0 }); break
      case 'stat_claims': await db.stat_claims.update(it.record_id, { _dirty: 0 }); break
      case 'bracket_matches': await db.bracket_matches.update(it.record_id, { _dirty: 0 }); break
      case 'tickets': await db.tickets.update(it.record_id, { _dirty: 0 }); break
      case 'scan_logs': await db.scan_logs.update(it.record_id, { _dirty: 0 }); break
      case 'event_staff': await db.event_staff.update(it.record_id, { _dirty: 0 }); break
    }
  }
}

/** Flush buffered client error logs and product analytics in batches during sync. */
export async function flushObservability(remote: Remote, userId: string | null): Promise<{ errorsFlushed: number; analyticsFlushed: number }> {
  let errorsFlushed = 0
  let analyticsFlushed = 0
  if (!userId) return { errorsFlushed, analyticsFlushed }

  if (remote.insertErrorLogs) {
    const logs = await db.error_logs.limit(100).toArray()
    if (logs.length > 0) {
      try {
        await remote.insertErrorLogs(logs.map((l) => ({ ...l, user_id: userId, source: 'client' })))
        await db.error_logs.bulkDelete(logs.map((l) => l.id))
        errorsFlushed = logs.length
      } catch {
        // Non-blocking: keep buffered for next sync.
      }
    }
  }

  if (remote.insertAnalyticsEvents) {
    const evs = await db.analytics_events.limit(200).toArray()
    if (evs.length > 0) {
      try {
        await remote.insertAnalyticsEvents(evs.map((e) => ({ ...e, user_id: userId })))
        await db.analytics_events.bulkDelete(evs.map((e) => e.id))
        analyticsFlushed = evs.length
      } catch {
        // Non-blocking: keep buffered for next sync.
      }
    }
  }

  return { errorsFlushed, analyticsFlushed }
}

export interface PullResult { pulled: number; requests: number; errors?: { table: SyncTable; reason: string }[] }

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
        // Tickets always merge (earliest-redemption authority) even when dirty.
        if (local && (local as { _dirty?: number })._dirty && table !== 'tickets') continue
        if (table === 'feed_posts' && local) {
          const prev = local as LocalFeedPost
          const incoming = { ...r } as Record<string, unknown>
          if (!incoming.video_url && prev.video_url) incoming.video_url = prev.video_url
          if (!incoming.video_poster_url && prev.video_poster_url) incoming.video_poster_url = prev.video_poster_url
          if (incoming.video_duration_sec == null && prev.video_duration_sec != null) incoming.video_duration_sec = prev.video_duration_sec
          await tbl.put(incoming as never)
          continue
        }
        if (table === 'marketplace_listings') {
          await tbl.put({ photos: [], status: 'active', deleted_at: null, quantity: 1, ...r, sync_status: 'synced', _dirty: 0 } as never)
          continue
        }
        if (table === 'tickets') {
          const remoteTicket = {
            gate_redemption_synced: false,
            snack_redemption_synced: false,
            gate_conflict: false,
            snack_conflict: false,
            paystack_reference: null,
            issuance_source: 'paystack_verified',
            issued_by: null,
            issued_at: null,
            audit_note: null,
            hmac_secret: '',
            payload_hmac: '',
            ...r,
          } as import('./types').EventTicket
          const localTicket = local as (import('./types').EventTicket & { _dirty?: number }) | undefined
          // Always apply earliest-redemption merge, even when local is dirty.
          const merged = mergeTicketRedemptionAuthority(localTicket, remoteTicket)
          const keepDirty = Boolean(localTicket && localTicket._dirty)
          await tbl.put({ ...merged, _dirty: keepDirty ? 1 : 0 } as never)
          continue
        }
        if (table === 'games' && local) {
          await tbl.put(preserveLocalGameVerification(r, local) as never)
          continue
        }
        if (table === 'events' && local) {
          const prev = local as Record<string, unknown>
          const incoming = { ...r }
          for (const key of LOCAL_ONLY_EVENT_KEYS) {
            if (incoming[key] === undefined && prev[key] !== undefined) incoming[key] = prev[key]
          }
          // Preserve local banner_url if the server row does not expose the column yet (pre-0018).
          if (incoming.banner_url === undefined && prev.banner_url !== undefined) {
            incoming.banner_url = prev.banner_url
          } else if (
            incoming.banner_url == null &&
            typeof prev.banner_url === 'string' &&
            prev.banner_url.startsWith('data:')
          ) {
            incoming.banner_url = prev.banner_url
          }
          await tbl.put(incoming as never)
          continue
        }
        if (table === 'profiles' && local) {
          const prev = local as Record<string, unknown>
          const incoming = { ...r }
          for (const key of LOCAL_ONLY_PROFILE_KEYS) {
            if (incoming[key] === undefined && prev[key] !== undefined) incoming[key] = prev[key]
          }
          await tbl.put(incoming as never)
          continue
        }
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
    try {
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
    } catch (e) {
      // One failing table (e.g. feed_posts not migrated on the server yet) must not
      // abort the other tables or hide a successful push. Its cursor is left as is.
      const reason = e instanceof Error ? e.message : String(e)
      if (isDeferredOptional(table, reason)) continue
      ;(res.errors ??= []).push({ table, reason })
    }
  }
  await setMeta('last_sync_at', new Date().toISOString())
  return res
}


export const SYNC_STATE_KEY = 'sync_state'
export const SYNC_STATE_AT_KEY = 'sync_state_at'

/**
 * Record one sync attempt locally (no network) so Sync Reliability can be
 * measured from analytics_events after the next normal flush. Attempts that
 * did no network work and failed nothing are not counted.
 */
async function recordSyncOutcome(
  push: PushResult,
  failure: { stage: 'push' | 'pull'; reason: string } | null,
): Promise<void> {
  try {
    const queue = await db.sync_queue.toArray()
    const retryCount = queue.reduce((m, q) => Math.max(m, q.attempts ?? 0), 0)
    if (failure) {
      await trackEvent('sync_failed', {
        reason: failure.reason.slice(0, 300),
        stage: failure.stage,
        batch_size: push.pushed + push.failed,
        failed_items: push.failed,
        retry_count: retryCount,
      })
      await db.error_logs.add({
        id: newId(),
        user_id: null,
        source: 'client',
        severity: 'warn',
        message: ('Sync ' + failure.stage + ' failed: ' + failure.reason).slice(0, 2000),
        context: { area: 'sync', stage: failure.stage, failed_items: push.failed, retry_count: retryCount },
        app_version: '0.4.0',
        created_at: new Date().toISOString(),
      })
      await setMeta(SYNC_STATE_KEY, 'paused')
      await setMeta(SYNC_STATE_AT_KEY, new Date().toISOString())
    } else {
      // Count pushes that sent at least one batch, and the first clean sync
      // after a failure (recovery). Idle pull-only syncs are not attempts, so
      // measurement never crowds out product events in the local buffer.
      const recovered = (await getMeta(SYNC_STATE_KEY)) === 'paused'
      if (push.requests > 0 || recovered) {
        await trackEvent('sync_succeeded', {
          batch_size: push.pushed,
          retry_count: retryCount,
          recovered,
        })
      }
      await setMeta(SYNC_STATE_KEY, 'ok')
      await setMeta(SYNC_STATE_AT_KEY, new Date().toISOString())
    }
  } catch {
    // Measurement must never break sync.
  }
}

export interface SyncResult { push: PushResult; pull: PullResult }

let inFlight: Promise<SyncResult | null> | null = null
/** One coalesced follow-up run for calls that arrived while a sync was already pushing. */
let followUp: Promise<SyncResult | null> | null = null

/** Push queued changes, pull only what changed since the last cursor, and flush observability. */
export function syncNow(remote: Remote | null = supabaseRemote(), opts?: { force?: boolean; userId?: string | null }): Promise<SyncResult | null> {
  if (!remote) return Promise.resolve(null)
  if (inFlight) {
    // The running sync may already have read the queue before this caller's local
    // write was queued (e.g. profile save right after sign-in sync). Returning it
    // would report success without pushing the new write, so run once more after it.
    if (!followUp) {
      const current = inFlight
      followUp = current.catch(() => null).then(() => {
        followUp = null
        return syncNow(remote, opts)
      })
    }
    return followUp
  }
  inFlight = (async (): Promise<SyncResult | null> => {
    let push: PushResult = { pushed: 0, failed: 0, skippedBackoff: 0, requests: 0 }
    let pull: PullResult = { pulled: 0, requests: 0 }
    let failure: { stage: 'push' | 'pull'; reason: string } | null = null
    try {
      push = await pushQueue(remote, BATCH_SIZE, opts?.force ?? false, opts?.userId ?? null)
      if (push.failed > 0) {
        const errored = await db.sync_queue.filter((q) => Boolean(q.last_error)).first()
        failure = { stage: 'push', reason: errored?.last_error ?? 'push_failed' }
      }
      try {
        pull = await pullIncremental(remote)
        if (pull.errors?.length && !failure) failure = { stage: 'pull', reason: pull.errors[0]!.reason }
      } catch (e) {
        failure = { stage: 'pull', reason: e instanceof Error ? e.message : String(e) }
      }
    } catch (e) {
      failure = { stage: 'push', reason: e instanceof Error ? e.message : String(e) }
    }
    await recordSyncOutcome(push, failure)
    await flushObservability(remote, opts?.userId ?? null)
    if (failure && failure.stage === 'pull') {
      throw new Error(failure.reason)
    }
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

async function pullEventStaffForEvent(eventId: string) {
  const sb = getSupabase()
  if (!sb) return
  const { data, error } = await sb
    .from('event_staff')
    .select('*')
    .eq('event_id', eventId)
  if (error) throw error
  if (!data?.length) return
  await storeRows('event_staff', data as Record<string, unknown>[])
}

const inFlightClaim = new Map<string, Promise<void>>()

export async function claimAndRefreshStaff(eventId: string, userId: string) {
  const key = `${eventId}:${userId}`
  const existing = inFlightClaim.get(key)
  if (existing) return existing

  const promise = (async () => {
    const sb = getSupabase()
    if (!sb) throw new Error('Supabase not available')
    const claimed = await sb.rpc('claim_event_staff', { p_event_id: eventId })
    if (claimed.error) throw claimed.error

    const localHasClaim = await db.event_staff
      .where('event_id').equals(eventId)
      .and((r) => r.staff_user_id === userId && !r.deleted_at)
      .count()

    if ((claimed.data as number) > 0 || !localHasClaim) {
      const remote = supabaseRemote()
      if (remote) await pushQueue(remote, BATCH_SIZE, true, userId)
      await pullEventStaffForEvent(eventId)
      await syncEventPassesNow(eventId, userId)
    }
  })()

  inFlightClaim.set(key, promise)
  try { await promise } finally { inFlightClaim.delete(key) }
}


/**
 * 1-tap "Sync / Refresh Passes" helper for the offline QR scanner.
 * Pushes any pending local check-ins/redemptions and pulls the latest tickets for the event.
 */
export async function syncEventPassesNow(
  eventId: string,
  userId: string | null = null,
): Promise<{ ok: boolean; pulled: number; cachedCount: number; message: string }> {
  const remote = supabaseRemote()
  if (!remote) {
    const cachedCount = await db.tickets.where('event_id').equals(eventId).filter((t) => !t.deleted_at && t.payment_status === 'paid').count()
    return { ok: false, pulled: 0, cachedCount, message: 'Offline / local mode — using cached passes on this device.' }
  }
  try {
    await pushQueue(remote, BATCH_SIZE, true, userId)
    const sb = getSupabase()
    let pulled = 0
    if (sb) {
      const { data, error } = await sb
        .from('tickets')
        .select('*')
        .eq('event_id', eventId)
        .order('updated_at', { ascending: true })
        .limit(1000)
      if (error) throw new Error(error.message)
      if (data && data.length > 0) {
        await storeRows('tickets', data as Record<string, unknown>[])
        pulled = data.length
      }
    }
    const cachedCount = await db.tickets.where('event_id').equals(eventId).filter((t) => !t.deleted_at && t.payment_status === 'paid').count()
    await setMeta('passes_sync_at:' + eventId, new Date().toISOString())
    return { ok: true, pulled, cachedCount, message: 'Passes synced (' + cachedCount + ' ready offline).' }
  } catch (err) {
    const cachedCount = await db.tickets.where('event_id').equals(eventId).filter((t) => !t.deleted_at && t.payment_status === 'paid').count()
    const msg = err instanceof Error ? err.message : 'Sync failed'
    return { ok: false, pulled: 0, cachedCount, message: 'Using ' + cachedCount + ' cached passes (' + msg + ')' }
  }
}
