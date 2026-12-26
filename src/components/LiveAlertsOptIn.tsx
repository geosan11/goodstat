import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/dexie'
import {
  browserAlertsEnabled,
  dismissLiveAlertsPrompt,
  isActiveFollow,
  onAlertPrefsChange,
  setBrowserAlertsEnabled,
  shouldShowLiveAlertsPrompt,
} from '../lib/followsAndAlerts'

/**
 * Opt-in toggle for system notifications. Asks for permission only when the user turns it on.
 * - mode="settings": always visible (used in Profile settings).
 * - mode="prompt": shown once on Feed after the user first follows something, with Dismiss.
 */
export function LiveAlertsOptIn({ mode = 'settings' }: { mode?: 'settings' | 'prompt' }) {
  const supported = typeof Notification !== 'undefined'
  const [on, setOn] = useState(() => browserAlertsEnabled() && supported && Notification.permission === 'granted')
  const [note, setNote] = useState<string | null>(null)
  const [, setTick] = useState(0)
  const follows = useLiveQuery(() => db.user_follows.toArray(), [], [])

  useEffect(
    () =>
      onAlertPrefsChange(() => {
        setOn(browserAlertsEnabled() && typeof Notification !== 'undefined' && Notification.permission === 'granted')
        setTick((t) => t + 1)
      }),
    [],
  )

  const activeFollowCount = follows.filter(isActiveFollow).length
  if (mode === 'prompt' && !shouldShowLiveAlertsPrompt(activeFollowCount)) {
    return null
  }

  async function toggle() {
    if (on) { setBrowserAlertsEnabled(false); setNote(null); return }
    if (!supported) { setNote('This browser does not support notifications. In-app live alerts still work.'); return }
    let perm = Notification.permission
    if (perm === 'default') {
      try { perm = await Notification.requestPermission() } catch { perm = Notification.permission }
    }
    if (perm === 'granted') {
      setBrowserAlertsEnabled(true)
      if (mode === 'prompt') dismissLiveAlertsPrompt()
      setNote(null)
    } else {
      setBrowserAlertsEnabled(false)
      setNote('Notifications are blocked in your browser settings. In-app live alerts still work.')
    }
  }

  return (
    <div className="card flex items-center justify-between gap-3" data-testid="live-alerts-optin">
      <div className="min-w-0">
        <p className="text-sm font-bold">Enable live alerts</p>
        <p className="type-meta mt-0.5">Get a notification when a competition you follow or play in starts.</p>
        {note && <p role="status" className="mt-1 text-xs text-warn">{note}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Enable live alerts"
          onClick={() => void toggle()}
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full px-1"
        >
          <span className={'relative inline-flex h-7 w-12 items-center rounded-full border transition-colors ' + (on ? 'border-brand-fill bg-brand-fill' : 'border-line bg-surface-2')}>
            <span className={'h-5 w-5 rounded-full bg-white shadow transition-transform duration-150 ease-out ' + (on ? 'translate-x-5' : 'translate-x-0.5')} />
          </span>
        </button>
        {mode === 'prompt' && (
          <button
            type="button"
            aria-label="Dismiss live alerts prompt"
            data-testid="live-alerts-dismiss"
            onClick={() => dismissLiveAlertsPrompt()}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg"
          >
            ✕
          </button>
        )}
      </div>
    </div>
  )
}
