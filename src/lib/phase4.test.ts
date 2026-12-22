import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db/dexie'
import { getDeviceId, trackEvent } from './analytics'
import { syncNow, type Remote } from './sync'
import { formatSyncStatus } from '../lib/syncStatus'

beforeEach(async () => {
  await db.delete()
  await db.open()
  localStorage.clear()
})

function remote(opts: { failPush?: boolean; failPull?: boolean } = {}): Remote {
  return {
    async upsert() { if (opts.failPush) throw new Error('network down') },
    async rpc() {},
    async remove() {},
    async pull() { if (opts.failPull) throw new Error('pull timeout'); return [] },
    async voidEvents() {},
    async insertErrorLogs() {},
    async insertAnalyticsEvents() {},
  }
}

describe('Phase 4 metrics readiness', () => {
  it('attaches a stable anonymous device_id to every tracked event', async () => {
    const a = await trackEvent('game_started', { game_id: 'g1' })
    const b = await trackEvent('stat_logged', { game_id: 'g1' })
    expect(a.device_id).toBe(getDeviceId())
    expect(b.properties.device_id).toBe(a.properties.device_id)
    expect(a.properties.game_id).toBe('g1')
  })

  it('does not count idle pull-only syncs as attempts', async () => {
    await syncNow(remote(), { userId: null })
    const names = (await db.analytics_events.toArray()).map((e) => e.event_name)
    expect(names).not.toContain('sync_succeeded')
  })

  it('records sync_failed with reason, stage and retry count, plus an error_logs row in area sync', async () => {
    await db.sync_queue.add({
      table: 'games', op: 'upsert', record_id: 'g1', payload: { id: 'g1' }, attempts: 0, created_at: new Date().toISOString(),
    } as never)
    await syncNow(remote({ failPush: true }), { userId: null })
    const failed = (await db.analytics_events.toArray()).filter((e) => e.event_name === 'sync_failed')
    expect(failed).toHaveLength(1)
    expect(failed[0].properties.reason).toBe('network down')
    expect(failed[0].properties.stage).toBe('push')
    expect(failed[0].properties.retry_count).toBe(1)
    const logs = await db.error_logs.toArray()
    expect(logs.some((l) => l.source === 'client' && l.context.area === 'sync')).toBe(true)
    expect((await db.sync_meta.get('sync_state'))?.value).toBe('paused')
  })

  it('records sync_succeeded on recovery after a failure', async () => {
    await db.sync_meta.put({ key: 'sync_state', value: 'paused' })
    await syncNow(remote(), { userId: null })
    const ok = (await db.analytics_events.toArray()).filter((e) => e.event_name === 'sync_succeeded')
    expect(ok).toHaveLength(1)
    expect(ok[0].properties.recovered).toBe(true)
    expect((await db.sync_meta.get('sync_state'))?.value).toBe('ok')
  })

  it('records pull failures and rethrows', async () => {
    await expect(syncNow(remote({ failPull: true }), { userId: null })).rejects.toThrow('pull timeout')
    const failed = (await db.analytics_events.toArray()).filter((e) => e.event_name === 'sync_failed')
    expect(failed[0]?.properties.stage).toBe('pull')
  })
})

describe('sync status pill wording', () => {
  const base = { configured: true, signedIn: true, online: true, busy: false, pending: 0, paused: false }
  it('shows exact offline counts', () => {
    expect(formatSyncStatus({ ...base, online: false, pending: 12 }).label).toBe('Offline · 12 events saved locally')
    expect(formatSyncStatus({ ...base, online: false, pending: 1 }).label).toBe('Offline · 1 event saved locally')
  })
  it('shows syncing, paused, pending and all synced', () => {
    expect(formatSyncStatus({ ...base, busy: true }).label).toBe('Syncing…')
    expect(formatSyncStatus({ ...base, paused: true, pending: 3 }).label).toBe('Sync paused — tap to retry')
    expect(formatSyncStatus({ ...base, pending: 2 }).label).toBe('2 pending · tap to sync')
    expect(formatSyncStatus({ ...base }).label).toBe('All synced')
  })
  it('does not offer retry when signed out or unconfigured', () => {
    expect(formatSyncStatus({ ...base, signedIn: false, paused: true, pending: 4 }).canRetry).toBe(false)
    expect(formatSyncStatus({ ...base, configured: false, pending: 2 }).label).toBe('Local · 2 events saved')
  })
})
