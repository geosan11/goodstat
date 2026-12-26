import { useState } from 'react'
import type { PlanGroup } from '../lib/plans'
import { UpgradeSheet } from './UpgradeSheet'

interface UpgradeCardProps {
  title?: string
  description?: string
  compact?: boolean
  initialTab?: PlanGroup
}

/** Compact Freemium upgrade card opening the NGN-first UpgradeSheet (Hooper Pro + Organizer). */
export function UpgradeCard({
  title = 'Hooper Pro & Organizer Plans',
  description = 'Core pickup tracking & full history are Free forever. Unlock Deep Compare, Verified Hooper badge, or Paid Tournament tools via Paystack.',
  compact = false,
  initialTab = 'hooper_pro',
}: UpgradeCardProps) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <div className={'card space-y-2.5 ' + (compact ? 'p-3.5' : 'p-4')} data-testid="upgrade-card">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-sm font-extrabold text-fg">{title}</p>
            <p className="mt-0.5 text-xs text-muted">{description}</p>
          </div>
          <span className="shrink-0 rounded-full border border-brand/30 bg-brand-soft px-2.5 py-0.5 text-[11px] font-extrabold text-brand">
            From ₦1,500
          </span>
        </div>

        <button
          type="button"
          data-testid="open-upgrade-sheet-btn"
          className="btn-brand w-full text-xs font-black"
          onClick={() => setOpen(true)}
        >
          View Plans &amp; Upgrade
        </button>
      </div>

      <UpgradeSheet open={open} onClose={() => setOpen(false)} initialTab={initialTab} />
    </>
  )
}
