import { useEffect, useState } from 'react'
import { browserAlertsEnabled, onAlertPrefsChange, setBrowserAlertsEnabled } from '../lib/followsAndAlerts'

/** Opt-in toggle for system notifications. Asks for permission only when the user turns it on. */
export function LiveAlertsOptIn() {
  const supported = typeof Notification !== 'undefined'
  const [on, setOn] = useState(() => browserAlertsEnabled() && supported && Notification.permission === 'granted')
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => onAlertPrefsChange(() => setOn(browserAlertsEnabled() && typeof Notification !== 'undefined' && Notification.permission === 'granted')), [])

  async function toggle() {
    if (on) { setBrowserAlertsEnabled(false); setNote(null); return }
    if (!supported) { setNote('This browser does not support notifications. In-app live alerts still work.'); return }
    let perm = Notification.permission
    if (perm === 'default') {
      try { perm = await Notification.requestPermission() } catch { perm = Notification.permission }
    }
    if (perm === 'granted') { setBrowserAlertsEnabled(true); setNote(null) }
    else { setBrowserAlertsEnabled(false); setNote('Notifications are blocked in your browser settings. In-app live alerts still work.') }
  }

  return (
    <div className="card flex items-center justify-between gap-3" data-testid="live-alerts-optin">
      <div className="min-w-0">
        <p className="text-sm font-bold">Enable live alerts</p>
        <p className="text-xs text-muted">Get a notification when a competition you follow or play in starts.</p>
        {note && <p role="status" className="mt-1 text-xs text-warn">{note}</p>}
      </div>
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
    </div>
  )
}
