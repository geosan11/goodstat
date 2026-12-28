import { Link } from 'react-router-dom'
import { useEffect, useRef, useState } from 'react'
import { dismissAlert, alertHeadline, getNotifiedAlerts, markAlertNotified, showBrowserAlert } from '../lib/followsAndAlerts'
import { useVisibleCompetitionAlerts } from '../lib/useCompetitionAlerts'
import { useCompetitionAlertsRealtime } from '../lib/realtime'
import { useAuth } from '../auth/AuthProvider'
import { GameVerificationById } from './GameVerification'

/** Top live alert banner + browser notifications for started competitions. */
export function LiveAlertBanner() {
  const { user } = useAuth()
  useCompetitionAlertsRealtime(Boolean(user))
  const { alerts, banner } = useVisibleCompetitionAlerts()
  const [, force] = useState(0)

  // Browser notifications: only for alerts that are new on this device, only when opted in.
  const seen = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (seen.current === null) {
      // First pass after mount: remember what was already notified; don't replay old alerts.
      seen.current = new Set(getNotifiedAlerts())
    }
    for (const a of alerts) {
      if (seen.current.has(a.id)) continue
      seen.current.add(a.id)
      markAlertNotified(a.id)
      showBrowserAlert(a)
    }
  }, [alerts])

  if (!banner) return null
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="live-alert-banner"
      className="mx-3 mt-2 flex items-center gap-2 rounded-full border border-[#e63d3a] bg-[#e63d3a] py-1 pl-3.5 pr-1 text-white shadow-md"
    >
      <span className="relative flex h-2 w-2 shrink-0" aria-hidden>
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-white opacity-70" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-white" />
      </span>
      <span className="min-w-0 flex-1 truncate text-[12px] font-bold">
        LIVE · {alertHeadline(banner)}
      </span>
      <Link
        to={'/games/' + banner.game_id}
        data-testid="live-alert-watch"
        className="inline-flex min-h-8 shrink-0 items-center rounded-full bg-white px-3 text-[11px] font-black text-[#b3261e]"
      >
        Watch Live
      </Link>
      <button
        type="button"
        aria-label="Dismiss live alert"
        data-testid="live-alert-dismiss"
        onClick={() => { dismissAlert(banner.id); force((n) => n + 1) }}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-base font-bold text-white/90 hover:bg-white/15"
      >
        ×
      </button>
    </div>
  )
}

/** Prominent "LIVE NOW" strip for Feed / Games so players at the venue spot live competitions. */
export function LiveNowStrip() {
  const { alerts } = useVisibleCompetitionAlerts()
  if (alerts.length === 0) return null
  return (
    <div className="space-y-2" data-testid="live-now-strip">
      {alerts.slice(0, 3).map((a) => (
        <Link
          key={a.id}
          to={'/games/' + a.game_id}
          className="flex min-h-12 items-center gap-2.5 rounded-2xl border border-[#e63d3a]/60 bg-[#e63d3a]/10 px-3.5 py-2 transition-colors hover:bg-[#e63d3a]/15"
        >
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#e63d3a] px-2 py-0.5 text-[10px] font-black tracking-wide text-white">
            <span className="h-1.5 w-1.5 rounded-full bg-white" aria-hidden /> LIVE NOW
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-bold text-fg">{alertHeadline(a)}</span>
            <GameVerificationById gameId={a.game_id} className="mt-0.5" />
          </span>
          <span className="shrink-0 text-[11px] font-bold text-brand">Watch ›</span>
        </Link>
      ))}
    </div>
  )
}
