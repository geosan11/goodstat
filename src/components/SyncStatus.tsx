import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/dexie'
import { syncNow } from '../lib/sync'
import { isSupabaseConfigured } from '../lib/supabase'

export function SyncStatus({ signedIn }: { signedIn: boolean }) {
  const pending = useLiveQuery(() => db.sync_queue.count(), [], 0)
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])

  const label = !isSupabaseConfigured ? (pending > 0 ? 'Local · ' + pending + ' saved' : 'Local only') : !online ? 'Offline' : pending > 0 ? pending + ' pending' : 'Synced'
  const dot = !isSupabaseConfigured || !online ? 'bg-muted' : pending > 0 ? 'bg-warn' : 'bg-ok'
  const canSync = isSupabaseConfigured && signedIn && online && !busy

  return (
    <button
      type="button"
      disabled={!canSync}
      onClick={async () => { setBusy(true); try { await syncNow() } finally { setBusy(false) } }}
      className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1 text-xs font-semibold disabled:opacity-70"
      aria-label={'Sync status: ' + label}
      title={canSync ? 'Sync now' : label}
    >
      <span className={'h-2 w-2 rounded-full ' + dot} aria-hidden />
      {busy ? 'Syncing…' : label}
    </button>
  )
}
