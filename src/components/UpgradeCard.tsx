import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth/AuthProvider'
import { startProCheckout } from '../lib/plans'
import { trackEvent } from '../lib/analytics'

interface UpgradeCardProps {
  title?: string
  description?: string
  compact?: boolean
}

export function UpgradeCard({
  title = 'Upgrade to Pro — ₦2,000/month',
  description = 'Log unlimited pickup and team games and unlock your full game history.',
  compact = false,
}: UpgradeCardProps) {
  const { session, configured } = useAuth()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [needsSetup, setNeedsSetup] = useState(false)

  async function handleUpgrade() {
    setBusy(true)
    setMsg(null)
    setNeedsSetup(false)
    void trackEvent('checkout_clicked', { source: compact ? 'history_gate' : 'upgrade_card' })
    const res = await startProCheckout(session?.access_token ?? null)
    setBusy(false)
    if (res.ok && res.authorizationUrl) {
      window.location.assign(res.authorizationUrl)
      return
    }
    if (res.notConfigured) setNeedsSetup(true)
    setMsg(res.error ?? 'Could not start Paystack checkout.')
  }

  return (
    <div className={'card border-fg/25 space-y-2 ' + (compact ? 'p-3' : '')} data-testid="upgrade-card">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-black">{title}</p>
          <p className="text-xs text-muted">{description}</p>
        </div>
        <span className="shrink-0 rounded-full border border-line px-2.5 py-0.5 text-xs font-bold">₦2,000/mo</span>
      </div>
      {configured && !session ? (
        <Link to="/auth" className="btn inline-flex min-h-11 w-full items-center justify-center text-center text-sm">
          Sign in to upgrade
        </Link>
      ) : (
        <button
          type="button"
          className="btn min-h-11 w-full text-sm"
          disabled={busy}
          onClick={() => void handleUpgrade()}
        >
          {busy ? 'Opening Paystack…' : 'Upgrade to Pro (₦2,000/mo)'}
        </button>
      )}
      {msg && (
        <p role="status" className="text-xs text-muted">
          {msg}
          {needsSetup && ' See docs/PAYSTACK_SETUP.md to add PAYSTACK_SECRET_KEY and PAYSTACK_PLAN_CODE in Vercel.'}
        </p>
      )}
    </div>
  )
}
