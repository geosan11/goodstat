import { useEffect, useState } from 'react'
import { useAuth } from '../auth/AuthProvider'
import {
  PLAN_OFFERS,
  getPlanOffer,
  startPlanCheckout,
  type PlanGroup,
} from '../lib/plans'
import type { PlanOfferCode } from '../lib/types'
import { trackEvent } from '../lib/analytics'
import { SheetModal } from './SheetModal'

interface UpgradeSheetProps {
  open: boolean
  onClose: () => void
  initialTab?: PlanGroup
}

const HOOPER_OFFERS = PLAN_OFFERS.filter((o) => o.group === 'hooper_pro')
const ORGANIZER_OFFERS = PLAN_OFFERS.filter((o) => o.group === 'organizer')

/** Compact NGN-first Freemium upgrade sheet (Hooper Pro + Organizer Pass/Pro via Paystack). */
export function UpgradeSheet({ open, onClose, initialTab = 'hooper_pro' }: UpgradeSheetProps) {
  const { session } = useAuth()
  const [tab, setTab] = useState<PlanGroup>(initialTab)
  const [hooperCode, setHooperCode] = useState<PlanOfferCode>('hooper_pro_quarterly')
  const [organizerCode, setOrganizerCode] = useState<PlanOfferCode>('organizer_event_pass')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notConfigured, setNotConfigured] = useState(false)

  useEffect(() => {
    if (open) {
      setTab(initialTab)
      setError(null)
      setNotConfigured(false)
    }
  }, [open, initialTab])

  if (!open) return null

  const activeCode = tab === 'hooper_pro' ? hooperCode : organizerCode
  const selectedOffer = getPlanOffer(activeCode)
  const offers = tab === 'hooper_pro' ? HOOPER_OFFERS : ORGANIZER_OFFERS

  function switchTab(next: PlanGroup) {
    setTab(next)
    setError(null)
    setNotConfigured(false)
  }

  async function handleCheckout() {
    setBusy(true)
    setError(null)
    setNotConfigured(false)
    void trackEvent('checkout_clicked', {
      source: 'upgrade_sheet',
      plan_code: selectedOffer.code,
      amount_kobo: selectedOffer.amountKobo,
    })
    const res = await startPlanCheckout(session?.access_token ?? null, selectedOffer.code)
    setBusy(false)
    if (res.ok && res.authorizationUrl) {
      window.location.assign(res.authorizationUrl)
      return
    }
    if (res.notConfigured) {
      setNotConfigured(true)
      setError("Live Paystack checkout isn't enabled on this server yet — all core tracking is free while billing is being activated.")
      return
    }
    setError(res.error ?? 'Could not start Paystack checkout.')
  }

  return (
    <SheetModal
      open={open}
      onClose={onClose}
      ariaLabel="goodStat plans and upgrades"
      testId="upgrade-sheet"
      containerClassName="flex items-end justify-center sm:items-center sm:p-4"
      panelClassName="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-line bg-surface shadow-2xl sm:rounded-3xl"
    >
      <div className="h-1.5 w-full bg-gradient-to-r from-[#6e0d25] via-[#b51d40] to-[#6e0d25] dark:from-[#9e1f3f] dark:via-[#f06586] dark:to-[#9e1f3f]" />
      <div className="space-y-3.5 p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:p-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="overline text-brand">goodStat Plans · NGN</p>
            <h2 className="mt-0.5 text-lg font-black tracking-tight text-fg">
              {tab === 'hooper_pro' ? 'Hooper Pro' : 'Organizer Pass & Pro'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upgrade sheet"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-xs font-black text-fg"
          >
            ✕
          </button>
        </div>

        {/* Tier Tab Switcher */}
        <div role="tablist" aria-label="Plan category" className="grid grid-cols-2 gap-1 rounded-full border border-line bg-surface-2 p-1">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'hooper_pro'}
            data-testid="upgrade-tab-hooper"
            onClick={() => switchTab('hooper_pro')}
            className={
              'min-h-9 rounded-full px-3 text-xs font-extrabold transition-colors ' +
              (tab === 'hooper_pro' ? 'bg-brand-fill text-white shadow-sm' : 'text-muted hover:text-fg')
            }
          >
            Hooper Pro
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'organizer'}
            data-testid="upgrade-tab-organizer"
            onClick={() => switchTab('organizer')}
            className={
              'min-h-9 rounded-full px-3 text-xs font-extrabold transition-colors ' +
              (tab === 'organizer' ? 'bg-brand-fill text-white shadow-sm' : 'text-muted hover:text-fg')
            }
          >
            Organizer
          </button>
        </div>

        {/* Cycle / Pass Selector */}
        <div className={tab === 'hooper_pro' ? 'grid grid-cols-3 gap-2' : 'grid grid-cols-2 gap-2'} data-testid="upgrade-offer-grid">
          {offers.map((offer) => {
            const active = offer.code === activeCode
            return (
              <button
                key={offer.code}
                type="button"
                data-testid={'offer-' + offer.code}
                aria-pressed={active}
                onClick={() => {
                  if (tab === 'hooper_pro') setHooperCode(offer.code)
                  else setOrganizerCode(offer.code)
                  setError(null)
                  setNotConfigured(false)
                }}
                className={
                  'flex flex-col items-start justify-between rounded-2xl border p-2.5 text-left transition-all ' +
                  (active
                    ? 'border-brand bg-brand-soft ring-1 ring-brand/40'
                    : 'border-line bg-surface-2/60 hover:border-fg/30')
                }
              >
                <div className="flex w-full flex-col items-start gap-1">
                  <span className="text-[11px] font-extrabold leading-tight text-fg">{offer.shortLabel}</span>
                  {offer.badge ? (
                    <span className="whitespace-nowrap rounded-full bg-brand-fill px-1.5 py-0.5 text-[10px] font-black leading-none text-white">
                      {offer.badge}
                    </span>
                  ) : (
                    <span aria-hidden className="h-[18px]" />
                  )}
                </div>
                <p className="mt-1.5 text-sm font-black leading-tight tabular-nums text-fg">
                  ₦{offer.priceNgn.toLocaleString('en-NG')}
                </p>
                <p className="mt-0.5 text-[10px] font-semibold leading-tight text-muted">
                  {offer.billingMode === 'one_time' ? 'One-time pass' : 'Per month'}
                </p>
              </button>
            )
          })}
        </div>

        {/* Selected Offer Details & Perks */}
        <div className="rounded-2xl border border-line bg-surface-2/50 p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-extrabold text-fg">{selectedOffer.name}</p>
            <span className="text-xs font-black tabular-nums text-brand">{selectedOffer.displayPrice}</span>
          </div>
          <p className="mt-0.5 text-[11px] text-muted">{selectedOffer.cadenceLabel}</p>
          <ul className="mt-2.5 space-y-1.5">
            {selectedOffer.features.map((feat) => (
              <li key={feat} className="flex items-start gap-2 text-xs text-fg/90">
                <span aria-hidden className="mt-0.5 text-[11px] font-black text-brand">✓</span>
                <span>{feat}</span>
              </li>
            ))}
          </ul>
        </div>

        {/* Error / Not-Configured Notice */}
        {error && (
          <p
            role={notConfigured ? 'status' : 'alert'}
            data-testid={notConfigured ? 'paystack-not-configured-notice' : 'upgrade-error'}
            className={
              'rounded-xl border px-3 py-2 text-xs font-semibold ' +
              (notConfigured
                ? 'border-line bg-surface-2 text-fg'
                : 'border-live/40 bg-live/10 text-live')
            }
          >
            {error}
          </p>
        )}

        {/* Primary Paystack CTA */}
        <button
          type="button"
          data-testid="upgrade-paystack-cta"
          disabled={busy}
          onClick={() => void handleCheckout()}
          className="btn-brand w-full text-sm font-black"
        >
          {busy
            ? 'Opening Paystack…'
            : (tab === 'hooper_pro' ? 'Upgrade with Paystack · ' : 'Pay with Paystack · ') + selectedOffer.displayPrice}
        </button>

        {/* Honest Free-Forever Reassurance */}
        <p className="text-center text-[11px] leading-snug text-muted">
          Core Quick-Log pickup tracking, unlimited game history, 2-screen Player Card &amp; 9:16 Share Cards stay <strong className="text-fg">Free forever</strong>.
        </p>
      </div>
    </SheetModal>
  )
}
