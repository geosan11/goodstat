import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/dexie'
import { syncNow, SYNC_STATE_KEY } from '../lib/sync'
import { isSupabaseConfigured } from '../lib/supabase'
import { formatSyncStatus } from '../lib/syncStatus'

const TONE_CLASS = { muted: 'bg-muted', warn: 'bg-warn', ok: 'bg-ok', live: 'bg-danger' }

export function SyncStatus({ signedIn, onlyProblems = false }: { signedIn: boolean; onlyProblems?: boolean }) {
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

  // Keep the top bar clean: show sync status only when offline or sync has failed/paused.
  if (onlyProblems && online && view.tone !== 'warn' && view.tone !== 'live') return null

  // Instagram-clean header: a compact cloud icon + status dot. The full status
  // text stays in the DOM (screen readers) and in the tooltip.
  return (
    <button
      type="button"
      disabled={!canSync}
      onClick={async () => {
        setBusy(true)
        try { await syncNow(undefined, { force: view.canRetry }) } catch { /* status pill reflects the result */ } finally { setBusy(false) }
      }}
      className="relative inline-flex h-11 w-11 items-center justify-center rounded-full text-fg transition-colors hover:bg-brand-soft disabled:opacity-90"
      aria-label={'Sync status: ' + view.label}
      aria-live="polite"
      data-testid="sync-status"
      title={canSync ? view.label + ' · Sync now' : view.label}
    >
      <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false">
        <path d="M7 18a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17 8.5a4.25 4.25 0 0 1 .5 8.47" />
        <path d="M9 14.5l2.2 2.2L15.5 12" />
      </svg>
      <span className={'absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full ring-2 ring-bg ' + TONE_CLASS[view.tone]} aria-hidden />
      <span className="sr-only">{view.label}</span>
    </button>
  )
}
