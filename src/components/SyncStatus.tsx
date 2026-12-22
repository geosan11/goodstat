import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/dexie'
import { syncNow, SYNC_STATE_KEY } from '../lib/sync'
import { isSupabaseConfigured } from '../lib/supabase'
import { formatSyncStatus } from '../lib/syncStatus'

const TONE_CLASS = { muted: 'bg-muted', warn: 'bg-warn', ok: 'bg-ok', live: 'bg-live' }

export function SyncStatus({ signedIn }: { signedIn: boolean }) {
  const pending = useLiveQuery(() => db.sync_queue.count(), [], 0)
  const syncState = useLiveQuery(async () => (await db.sync_meta.get(SYNC_STATE_KEY))?.value ?? null, [], null)
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  const view = formatSyncStatus({
    configured: isSupabaseConfigured,
    signedIn,
    online,
    busy,
    pending,
    paused: syncState === 'paused',
  })
  const canSync = isSupabaseConfigured && signedIn && online && !busy

  return (
    <button
      type="button"
      disabled={!canSync}
      onClick={async () => {
        setBusy(true)
        try { await syncNow(undefined, { force: view.canRetry }) } catch { /* status pill reflects the result */ } finally { setBusy(false) }
      }}
      className="inline-flex min-h-11 items-center gap-2 rounded-full border border-line px-3 py-1 text-xs font-semibold disabled:opacity-80"
      aria-label={'Sync status: ' + view.label}
      aria-live="polite"
      data-testid="sync-status"
      title={canSync ? 'Sync now' : view.label}
    >
      <span className={'h-2 w-2 shrink-0 rounded-full ' + TONE_CLASS[view.tone]} aria-hidden />
      <span className="max-w-[11rem] truncate sm:max-w-none">{view.label}</span>
    </button>
  )
}
