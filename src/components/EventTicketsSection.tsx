import { useMemo, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  buildTournamentBackupCsv,
  computeTournamentProgress,
  eventTicketStockCaps,
  eventTicketStockRemaining,
  eventTicketTierPrices,
  expandTicketOrderItems,
  formatTicketTierLabel,
  MAX_TICKETS_PER_TIER_PER_ORDER,
  PURCHASABLE_TICKET_TIERS,
  TICKET_TIER_FULL_NAMES,
  TICKET_TIER_LABELS,
  TOURNAMENT_PRIZE_POT_SHARE,
  type PurchasableTicketTier,
} from '../lib/tickets'
import { formatNaira, startEventTicketCheckout } from '../lib/events'
import { useAuth } from '../auth/AuthProvider'
import { addEventStaffLocal, issueEventTicketLocal, removeEventStaffLocal, updateEventLocal } from '../db/dexie'
import type {
  BracketMatch,
  EventRegistration,
  EventStaff,
  EventStaffRole,
  EventTicket,
  GoodstatEvent,
} from '../lib/types'

interface Props {
  event: GoodstatEvent
  registrations: readonly EventRegistration[]
  tickets: readonly EventTicket[]
  matches: readonly BracketMatch[]
  staff: readonly EventStaff[]
  ownTickets: readonly EventTicket[]
  ownRegistrationId: string | null
  defaultAttendeeName: string
  userEmail: string | null
  actorUserId: string
  isHost: boolean
  canAccessScanner: boolean
  /** Archived/completed events render passes read-only (no purchase or host-issue controls). */
  readOnly?: boolean
}

export function EventTicketsSection({
  event,
  registrations,
  tickets,
  matches,
  staff,
  ownTickets,
  ownRegistrationId,
  defaultAttendeeName,
  userEmail,
  actorUserId,
  isHost,
  canAccessScanner,
  readOnly = false,
}: Props) {
  const { session } = useAuth()
  const [quantities, setQuantities] = useState<Record<PurchasableTicketTier, number>>({
    SPECTATOR_REG: 1,
    SPECTATOR_VIP: 0,
    SNACK_PACK: 0,
  })
  const [customizeNames, setCustomizeNames] = useState(false)
  const [attendeeNames, setAttendeeNames] = useState<string[]>([])
  const [buyerName, setBuyerName] = useState(defaultAttendeeName)
  const [buyerTouched, setBuyerTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const [staffName, setStaffName] = useState('')
  const [staffContact, setStaffContact] = useState('')
  const [staffRole, setStaffRole] = useState<EventStaffRole>('staff')
  const [staffErr, setStaffErr] = useState<string | null>(null)

  const [pricingEditorOpen, setPricingEditorOpen] = useState(false)
  const [priceDraftReg, setPriceDraftReg] = useState('')
  const [priceDraftVip, setPriceDraftVip] = useState('')
  const [priceDraftSnack, setPriceDraftSnack] = useState('')
  const [capDraftReg, setCapDraftReg] = useState('')
  const [capDraftVip, setCapDraftVip] = useState('')
  const [capDraftSnack, setCapDraftSnack] = useState('')
  const [pricingSaving, setPricingSaving] = useState(false)
  const [pricingNotice, setPricingNotice] = useState<string | null>(null)
  const [pricingError, setPricingError] = useState<string | null>(null)

  const progress = computeTournamentProgress(event, registrations)
  const effectiveName = buyerTouched ? buyerName : (buyerName || defaultAttendeeName)
  const remaining = eventTicketStockRemaining(event, tickets)
  const ticketPrices = eventTicketTierPrices(event)
  const stockCaps = eventTicketStockCaps(event)
  const maxForTier = (tier: PurchasableTicketTier) => Math.min(remaining[tier], MAX_TICKETS_PER_TIER_PER_ORDER)
  const selectedItems = PURCHASABLE_TICKET_TIERS
    .filter((tier) => quantities[tier] > 0)
    .map((tier) => ({ tier, qty: quantities[tier] }))
  const totalItems = selectedItems.reduce((sum, item) => sum + item.qty, 0)
  const totalPrice = selectedItems.reduce((sum, item) => sum + ticketPrices[item.tier] * item.qty, 0)
  const expandedTiers = expandTicketOrderItems(selectedItems)
  const ticketGroupLabel = (tier: PurchasableTicketTier) => formatTicketTierLabel(tier)

  const ticketGroups = useMemo(() => {
    const groups: { key: string; orderId: string | null; tickets: EventTicket[] }[] = []
    const byKey = new Map<string, { key: string; orderId: string | null; tickets: EventTicket[] }>()
    for (const t of ownTickets) {
      const key = t.order_id ? 'order:' + t.order_id : 'ticket:' + t.id
      let g = byKey.get(key)
      if (!g) {
        g = { key, orderId: t.order_id ?? null, tickets: [] }
        byKey.set(key, g)
        groups.push(g)
      }
      g.tickets.push(t)
    }
    return groups
  }, [ownTickets])

  function effectiveAttendeeName(index: number): string {
    const custom = attendeeNames[index]?.trim()
    return custom || effectiveName
  }

  function changeQty(tier: PurchasableTicketTier, delta: number) {
    setQuantities((prev) => {
      const max = maxForTier(tier)
      const next = Math.max(0, Math.min(max, prev[tier] + delta))
      return { ...prev, [tier]: next }
    })
    setNotice(null)
  }

  const paidSpectatorCount = tickets.filter(
    (t) => !t.deleted_at && t.payment_status === 'paid' && (t.ticket_type === 'SPECTATOR_REG' || t.ticket_type === 'SPECTATOR_VIP'),
  ).length
  const paidSnackCount = tickets.filter(
    (t) => !t.deleted_at && t.payment_status === 'paid' && (t.ticket_type === 'SNACK_PACK' || t.has_snack_pack),
  ).length

  async function handleBuySpectatorTicket(e: FormEvent) {
    e.preventDefault()
    if (!effectiveName.trim() || selectedItems.length === 0) return
    setBusy(true)
    setNotice(null)
    try {
      // Tickets are ONLY created after verified Paystack success or host manual override.
      // The server computes the total from its catalog, reserves stock atomically and issues
      // one HMAC pass per unit grouped by order_id.
      const res = await startEventTicketCheckout(session?.access_token ?? null, {
        eventId: event.id,
        attendeeName: effectiveName,
        items: selectedItems,
        attendeeNames: expandedTiers.map((_, i) => effectiveAttendeeName(i)),
        callbackUrl: window.location.origin + '/events/' + event.id + '?payment=callback',
      })
      if (res.ok && res.authorizationUrl) {
        window.location.assign(res.authorizationUrl)
        return
      }
      setNotice(res.error ?? 'Could not start Paystack checkout.')
    } catch (ex) {
      setNotice(ex instanceof Error ? ex.message : 'Could not start checkout.')
    } finally {
      setBusy(false)
    }
  }

  async function shareTicket(t: EventTicket) {
    const text = TICKET_TIER_FULL_NAMES[t.ticket_type] + ' · ' + t.attendee_name + '\n' + t.payload
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title: 'goodStat Event Pass', text })
        return
      }
      await navigator.clipboard?.writeText(text)
      setCopiedId(t.id)
      window.setTimeout(() => setCopiedId((prev) => (prev === t.id ? null : prev)), 1500)
    } catch {
      /* share cancelled or unavailable */
    }
  }

  async function handleHostManualIssue(ticketType: 'SPECTATOR_REG' | 'SPECTATOR_VIP' | 'SNACK_PACK') {
    if (!isHost || !effectiveName.trim()) return
    setBusy(true)
    setNotice(null)
    try {
      const amount = ticketPrices[ticketType] ?? 0
      const created = await issueEventTicketLocal({
        event_id: event.id,
        user_id: actorUserId || null,
        registration_id: ticketType === 'SNACK_PACK' ? ownRegistrationId : null,
        attendee_name: effectiveName,
        attendee_email: userEmail,
        ticket_type: ticketType,
        has_snack_pack: ticketType === 'SNACK_PACK',
        amount_ngn: amount,
        payment_method: 'manual',
        payment_reference: 'HOST-' + Date.now().toString(36).toUpperCase(),
        issuance_source: 'host_manual_override',
        issued_by: actorUserId,
        audit_note: 'Host manual cash/transfer override',
      })
      setNotice('Host issued pass: ' + created.payload)
    } catch (ex) {
      setNotice(ex instanceof Error ? ex.message : 'Could not issue ticket.')
    } finally {
      setBusy(false)
    }
  }

  async function handleAddStaff(e: FormEvent) {
    e.preventDefault()
    setStaffErr(null)
    try {
      await addEventStaffLocal({
        event_id: event.id,
        host_user_id: actorUserId,
        staff_name: staffName,
        staff_contact: staffContact,
        role: staffRole,
      })
      setStaffName('')
      setStaffContact('')
    } catch (ex) {
      setStaffErr(ex instanceof Error ? ex.message : 'Could not add staff.')
    }
  }

  function handleExportCsv() {
    const csv = buildTournamentBackupCsv({
      event,
      registrations,
      tickets,
      matches,
    })
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = (event.event_code || 'goodstat-tournament').toLowerCase() + '-backup.csv'
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  async function copyPayload(t: EventTicket) {
    try {
      await navigator.clipboard?.writeText(t.payload)
      setCopiedId(t.id)
      window.setTimeout(() => setCopiedId((prev) => (prev === t.id ? null : prev)), 1500)
    } catch {
      /* clipboard unavailable */
    }
  }

  function openPricingEditor() {
    setPriceDraftReg(String(ticketPrices.SPECTATOR_REG))
    setPriceDraftVip(String(ticketPrices.SPECTATOR_VIP))
    setPriceDraftSnack(String(ticketPrices.SNACK_PACK))
    setCapDraftReg(String(stockCaps.SPECTATOR_REG))
    setCapDraftVip(String(stockCaps.SPECTATOR_VIP))
    setCapDraftSnack(String(stockCaps.SNACK_PACK))
    setPricingNotice(null)
    setPricingError(null)
    setPricingEditorOpen((v) => !v)
  }

  async function handleSavePricing(e: FormEvent) {
    e.preventDefault()
    const prices = [Number(priceDraftReg || '0'), Number(priceDraftVip || '0'), Number(priceDraftSnack || '0')]
    if (!prices.every((n) => Number.isFinite(n) && n > 0)) {
      setPricingError('Ticket prices must be greater than ₦0.')
      return
    }
    const caps = [Number(capDraftReg || '0'), Number(capDraftVip || '0'), Number(capDraftSnack || '0')]
    if (!caps.every((n) => Number.isFinite(n) && Number.isInteger(n) && n >= 0)) {
      setPricingError('Ticket caps must be whole numbers of 0 or more.')
      return
    }
    setPricingSaving(true)
    setPricingError(null)
    setPricingNotice(null)
    try {
      await updateEventLocal(event.id, {
        ticket_price_reg_ngn: Math.round(prices[0]),
        ticket_price_vip_ngn: Math.round(prices[1]),
        ticket_price_snack_ngn: Math.round(prices[2]),
        ticket_cap_reg: caps[0],
        ticket_cap_vip: caps[1],
        ticket_cap_snack: caps[2],
      })
      setPricingNotice('Ticket prices and caps updated.')
      setPricingEditorOpen(false)
    } catch (ex) {
      setPricingError(ex instanceof Error ? ex.message : 'Could not update ticket pricing.')
    } finally {
      setPricingSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      {isHost ? (
        <>
        {/* Live 16-Team Paid Progress & Dynamic Prize Pot */}
        <div className="card space-y-2.5" data-testid="tournament-pot-card">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="overline">Tournament Pot · {Math.round(TOURNAMENT_PRIZE_POT_SHARE * 100)}% of Team Fees</span>
              <p className="type-title mt-0.5 tabular-nums text-fg" data-testid="dynamic-prize-pot">
                {formatNaira(progress.dynamicPrizePotNgn)}
              </p>
            </div>
            <div className="text-right">
              <p className="text-sm font-extrabold tabular-nums text-brand" data-testid="paid-teams-count">
                {progress.paidTeams}/{progress.maxTeams} Teams Paid
              </p>
              <p className="text-[11px] text-muted tabular-nums">
                Target pot {formatNaira(progress.targetPrizePotNgn)}
              </p>
            </div>
          </div>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-brand-fill transition-all"
              style={{ width: progress.pct + '%' }}
            />
          </div>
          <p className="text-[11px] text-muted">
            Spectator tickets ({paidSpectatorCount}) and Fuel Packs ({paidSnackCount}) are tracked separately and never take team roster slots.
          </p>
        </div>

        {!readOnly && (
          <div className="card space-y-2.5" data-testid="host-ticket-pricing">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="overline">Ticket Prices &amp; Stock Caps</span>
                <p className="mt-0.5 text-[11px] font-semibold text-muted tabular-nums">
                  {formatNaira(ticketPrices.SPECTATOR_REG)} · {formatNaira(ticketPrices.SPECTATOR_VIP)} · {formatNaira(ticketPrices.SNACK_PACK)}
                  {' · caps '}{stockCaps.SPECTATOR_REG}/{stockCaps.SPECTATOR_VIP}/{stockCaps.SNACK_PACK}
                </p>
              </div>
              <button
                type="button"
                data-testid="edit-ticket-pricing-btn"
                onClick={openPricingEditor}
                className="btn-secondary min-h-10 shrink-0 px-3 text-xs"
              >
                {pricingEditorOpen ? 'Close' : 'Edit prices'}
              </button>
            </div>
            {pricingEditorOpen && (
              <form onSubmit={handleSavePricing} className="space-y-2.5" data-testid="ticket-pricing-form">
                <div className="grid grid-cols-3 gap-2">
                  <label className="block text-[11px] font-semibold text-muted">
                    Regular (₦)
                    <input type="number" min={1} step={100} value={priceDraftReg}
                      onChange={(e) => setPriceDraftReg(e.target.value)}
                      data-testid="edit-ticket-price-reg"
                      className="input mt-1 min-h-10 text-sm font-normal tabular-nums" required />
                  </label>
                  <label className="block text-[11px] font-semibold text-muted">
                    VIP (₦)
                    <input type="number" min={1} step={100} value={priceDraftVip}
                      onChange={(e) => setPriceDraftVip(e.target.value)}
                      data-testid="edit-ticket-price-vip"
                      className="input mt-1 min-h-10 text-sm font-normal tabular-nums" required />
                  </label>
                  <label className="block text-[11px] font-semibold text-muted">
                    Fuel pack (₦)
                    <input type="number" min={1} step={100} value={priceDraftSnack}
                      onChange={(e) => setPriceDraftSnack(e.target.value)}
                      data-testid="edit-ticket-price-snack"
                      className="input mt-1 min-h-10 text-sm font-normal tabular-nums" required />
                  </label>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <label className="block text-[11px] font-semibold text-muted">
                    Regular cap
                    <input type="number" min={0} step={1} value={capDraftReg}
                      onChange={(e) => setCapDraftReg(e.target.value)}
                      data-testid="edit-ticket-cap-reg"
                      className="input mt-1 min-h-10 text-sm font-normal tabular-nums" required />
                  </label>
                  <label className="block text-[11px] font-semibold text-muted">
                    VIP cap
                    <input type="number" min={0} step={1} value={capDraftVip}
                      onChange={(e) => setCapDraftVip(e.target.value)}
                      data-testid="edit-ticket-cap-vip"
                      className="input mt-1 min-h-10 text-sm font-normal tabular-nums" required />
                  </label>
                  <label className="block text-[11px] font-semibold text-muted">
                    Fuel pack cap
                    <input type="number" min={0} step={1} value={capDraftSnack}
                      onChange={(e) => setCapDraftSnack(e.target.value)}
                      data-testid="edit-ticket-cap-snack"
                      className="input mt-1 min-h-10 text-sm font-normal tabular-nums" required />
                  </label>
                </div>
                {pricingError && <p className="text-xs font-semibold text-danger" role="alert">{pricingError}</p>}
                <button type="submit" disabled={pricingSaving} data-testid="save-ticket-pricing-btn" className="btn-brand min-h-10 w-full text-xs">
                  {pricingSaving ? 'Saving…' : 'Save ticket prices & caps'}
                </button>
              </form>
            )}
            {pricingNotice && <p className="text-xs font-semibold text-ok" role="status">{pricingNotice}</p>}
          </div>
        )}

        </>
      ) : (
        <div className="card space-y-2.5" data-testid="tournament-pot-card">
          <span className="overline">Tournament Pot · {Math.round(TOURNAMENT_PRIZE_POT_SHARE * 100)}% of Team Fees</span>
          <p className="text-sm font-bold text-fg" data-testid="tournament-pot-terms">
            Prize pool: {Math.round(TOURNAMENT_PRIZE_POT_SHARE * 100)}% of collected team entry fees
          </p>
          <p className="text-[11px] text-muted">
            Spectator tickets and Fuel Packs are tracked separately and never take team roster slots.
          </p>
        </div>
        )}

      {/* User's Active QR Ticket Passes — grouped by order so buyers can swipe/share each unit */}
      {ownTickets.length > 0 && (
        <div className="space-y-3" data-testid="user-qr-passes">
          <h3 className="type-section text-fg">Your Event Passes</h3>
          {ticketGroups.map((group) => {
            const multi = group.tickets.length > 1
            return (
              <div key={group.key} className="space-y-2" data-testid="ticket-order-group">
                {multi && (
                  <div className="flex items-center justify-between px-1 text-[11px] font-bold text-muted">
                    <span data-testid="ticket-order-summary">
                      Order {group.orderId ? group.orderId.slice(-6).toUpperCase() : ''} · {group.tickets.length} passes
                    </span>
                    <span aria-hidden>Swipe passes →</span>
                  </div>
                )}
                <div
                  data-testid={multi ? 'ticket-pass-carousel' : undefined}
                  className={multi ? 'flex snap-x snap-mandatory gap-3 overflow-x-auto pb-1' : ''}
                >
                  {group.tickets.map((t) => (
                    <div
                      key={t.id}
                      data-testid="ticket-pass-card"
                      className={'overflow-hidden rounded-2xl border border-line bg-surface ' + (multi ? 'w-[88%] shrink-0 snap-center' : 'w-full')}
                    >
                      <div className="flex items-center justify-between bg-[#131313] px-4 py-2 text-white">
                        <span className="text-[11px] font-extrabold uppercase tracking-wider">
                          {TICKET_TIER_FULL_NAMES[t.ticket_type]}
                        </span>
                        <span className="rounded-full bg-[#C62A27] px-2.5 py-0.5 text-[10px] font-extrabold uppercase text-white">
                          {TICKET_TIER_LABELS[t.ticket_type]}
                        </span>
                      </div>
                      <div className="space-y-2.5 p-4">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-extrabold text-fg">{t.attendee_name}</span>
                          <span className="font-semibold text-muted tabular-nums">{formatNaira(t.amount_ngn)}</span>
                        </div>
                        <div className="rounded-xl border border-line bg-surface-2 px-3 py-2">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-muted">QR Pass Code</p>
                          <p className="mt-0.5 break-all font-mono text-xs font-bold text-fg" data-testid="ticket-qr-payload">
                            {t.payload}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap gap-1.5 text-[11px] font-bold">
                            {t.ticket_type !== 'SNACK_PACK' && (
                              <span className={'rounded-full px-2.5 py-0.5 ' + (t.gate_checked_in ? 'bg-ok/15 text-ok' : 'bg-surface-2 text-muted')}>
                                Gate: {t.gate_checked_in ? 'Checked In ✓' : 'Unused'}
                              </span>
                            )}
                            {(t.has_snack_pack || t.ticket_type === 'SNACK_PACK') && (
                              <span className={'rounded-full px-2.5 py-0.5 ' + (t.snack_redeemed ? 'bg-ok/15 text-ok' : 'bg-surface-2 text-muted')}>
                                Fuel Pack: {t.snack_redeemed ? 'Redeemed ✓' : 'Ready'}
                              </span>
                            )}
                          </div>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => copyPayload(t)}
                              className="btn-secondary min-h-11 px-3 text-xs"
                            >
                              {copiedId === t.id ? 'Copied ✓' : 'Copy Code'}
                            </button>
                            <button
                              type="button"
                              data-testid="share-ticket-pass"
                              onClick={() => void shareTicket(t)}
                              className="btn-secondary min-h-11 px-3 text-xs"
                            >
                              Share Pass
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {isHost && !readOnly && (
        <div className="card space-y-2" data-testid="host-manual-issue">
          <span className="overline">Host Manual Pass Issue</span>
          <p className="text-xs text-muted">
            Use only after verifying cash/transfer. Creates an audited HMAC QR pass (never self-minted by buyers).
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={busy || !effectiveName.trim()} onClick={() => void handleHostManualIssue('SPECTATOR_REG')} className="btn-secondary min-h-11 text-xs">
              Issue REG ₦{ticketPrices.SPECTATOR_REG.toLocaleString('en-NG')}
            </button>
            <button type="button" disabled={busy || !effectiveName.trim()} onClick={() => void handleHostManualIssue('SPECTATOR_VIP')} className="btn-secondary min-h-11 text-xs">
              Issue VIP ₦{ticketPrices.SPECTATOR_VIP.toLocaleString('en-NG')}
            </button>
            <button type="button" disabled={busy || !effectiveName.trim()} onClick={() => void handleHostManualIssue('SNACK_PACK')} className="btn-secondary min-h-11 text-xs col-span-2">
              Issue Fuel Pack ₦{ticketPrices.SNACK_PACK.toLocaleString('en-NG')}
            </button>
          </div>
        </div>
      )}

      {/* Spectator Tickets & Fuel Pack — per-tier steppers, live total, progressive attendee names */}
      {!readOnly && (
      <form id="spectator-ticket-section" onSubmit={handleBuySpectatorTicket} data-testid="spectator-ticket-form" className="card scroll-mt-20 space-y-3.5">
        <div>
          <h3 className="type-section text-fg">Spectator Tickets &amp; Fuel Pack</h3>
          <p className="mt-0.5 text-xs text-muted">
            Separate from the 16 team slots — instant QR passes for gate check-in and court snacks. Max {MAX_TICKETS_PER_TIER_PER_ORDER} per tier per order.
          </p>
        </div>

        <label className="block text-xs font-semibold text-muted">
          Your name (buyer)
          <input
            className="input mt-1 min-h-11 text-sm"
            placeholder="Full name for gate pass"
            value={effectiveName}
            onChange={(e) => { setBuyerTouched(true); setBuyerName(e.target.value) }}
            required
          />
        </label>

        <div className="space-y-2" data-testid="ticket-tier-steppers">
          {PURCHASABLE_TICKET_TIERS.map((tier) => {
            const qty = quantities[tier]
            const max = maxForTier(tier)
            const left = remaining[tier]
            const label = ticketGroupLabel(tier)
            return (
              <div
                key={tier}
                data-testid={'ticket-tier-row-' + tier}
                className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface-2/60 p-3"
              >
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-fg">{label}</p>
                  <p className="mt-0.5 text-sm font-black text-brand tabular-nums">{formatNaira(ticketPrices[tier])}</p>
                  <p className="text-[10px] font-semibold text-muted tabular-nums" data-testid={'ticket-stock-' + tier}>
                    {left <= 0 ? 'Sold out' : left + ' left · max ' + Math.min(left, MAX_TICKETS_PER_TIER_PER_ORDER) + ' per order'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={'Decrease ' + label}
                    data-testid={'ticket-minus-' + tier}
                    disabled={busy || qty <= 0}
                    onClick={() => changeQty(tier, -1)}
                    className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-lg font-black text-fg disabled:opacity-40"
                  >
                    −
                  </button>
                  <span data-testid={'ticket-qty-' + tier} className="w-7 text-center text-base font-black tabular-nums text-fg">
                    {qty}
                  </span>
                  <button
                    type="button"
                    aria-label={'Increase ' + label}
                    data-testid={'ticket-plus-' + tier}
                    disabled={busy || qty >= max}
                    onClick={() => changeQty(tier, 1)}
                    className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-lg font-black text-fg disabled:opacity-40"
                  >
                    +
                  </button>
                </div>
              </div>
            )
          })}
        </div>

        {totalItems > 0 && (
          <div data-testid="ticket-order-total" className="flex items-center justify-between rounded-xl bg-[#131313] px-3.5 py-2.5 text-white">
            <span className="text-xs font-bold tabular-nums" data-testid="ticket-total-count">
              {totalItems} item{totalItems === 1 ? '' : 's'}
            </span>
            <span className="text-sm font-black tabular-nums text-[#FF6B68]" data-testid="ticket-total-price">
              {formatNaira(totalPrice)}
            </span>
          </div>
        )}

        {totalItems > 0 && (
          <div className="space-y-2" data-testid="attendee-names-section">
            <button
              type="button"
              data-testid="toggle-customize-attendee-names"
              aria-expanded={customizeNames}
              onClick={() => setCustomizeNames((v) => !v)}
              className="flex min-h-11 w-full items-center justify-between rounded-xl border border-line bg-surface-2/60 px-3 text-left text-xs font-extrabold text-fg"
            >
              <span>Attendee names</span>
              <span className="text-[11px] font-bold text-brand">
                {customizeNames ? 'Hide' : 'Customize attendee names'}
              </span>
            </button>
            {!customizeNames ? (
              <ul className="space-y-1 px-1" data-testid="attendee-names-summary">
                {expandedTiers.map((tier, i) => (
                  <li key={i} className="flex items-center justify-between gap-2 text-[11px] font-semibold text-muted">
                    <span className="truncate text-fg">{effectiveName} — {i + 1} of {totalItems}</span>
                    <span className="shrink-0 tabular-nums">{ticketGroupLabel(tier)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="space-y-2" data-testid="attendee-names-inputs">
                {expandedTiers.map((tier, i) => (
                  <label key={i} className="block text-[11px] font-semibold text-muted">
                    Ticket {i + 1} · {ticketGroupLabel(tier)}
                    <input
                      className="input mt-1 min-h-11 text-sm"
                      data-testid={'attendee-name-input-' + i}
                      placeholder={effectiveName + ' — ' + (i + 1) + ' of ' + totalItems}
                      value={attendeeNames[i] ?? ''}
                      onChange={(e) => setAttendeeNames((prev) => {
                        const next = [...prev]
                        next[i] = e.target.value
                        return next
                      })}
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        )}

        <button
          type="submit"
          data-testid="buy-spectator-ticket-btn"
          disabled={busy || !effectiveName.trim() || totalItems === 0}
          className="btn-strong min-h-11 w-full text-xs"
        >
          {totalItems === 0
            ? 'Choose tickets'
            : busy
              ? 'Opening Paystack…'
              : 'Get ' + totalItems + ' Ticket' + (totalItems === 1 ? '' : 's') + ' · ' + formatNaira(totalPrice)}
        </button>

        {notice && <p className="text-xs font-semibold text-ok">{notice}</p>}
      </form>
      )}

      {/* Staff Scanner Access & Organizer Offline CSV Backup */}
      {(canAccessScanner || isHost) && (
        <div className="card space-y-3" data-testid="organizer-tournament-tools">
          <h3 className="type-section text-fg">Tournament Day Controls</h3>

          <div className="flex flex-wrap gap-2">
            {canAccessScanner && !readOnly && (
              <Link
                to={'/events/' + event.id + '/scan'}
                data-testid="open-qr-scanner-link"
                className="btn-strong inline-flex min-h-11 flex-1 items-center justify-center px-4 text-xs"
              >
                Open QR Gate &amp; Snack Scanner
              </Link>
            )}
            {isHost && (
              <button
                type="button"
                data-testid="export-tournament-csv-btn"
                onClick={handleExportCsv}
                className="btn-secondary min-h-11 flex-1 px-4 text-xs"
              >
                Export Paid List &amp; Bracket (CSV)
              </button>
            )}
          </div>

          {isHost && !readOnly && (
            <div className="space-y-2.5 border-t border-line pt-3">
              <p className="text-xs font-extrabold text-fg">Gate &amp; Table Staff</p>
              <form onSubmit={handleAddStaff} className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <input
                  className="input min-h-11 text-xs"
                  placeholder="Staff name"
                  value={staffName}
                  onChange={(e) => setStaffName(e.target.value)}
                  required
                />
                <input
                  className="input min-h-11 text-xs"
                  placeholder="Email or @handle"
                  value={staffContact}
                  onChange={(e) => setStaffContact(e.target.value)}
                  required
                />
                <div className="flex gap-2">
                  <select
                    aria-label="Staff role"
                    className="input min-h-11 flex-1 text-xs"
                    value={staffRole}
                    onChange={(e) => setStaffRole(e.target.value as EventStaffRole)}
                  >
                    <option value="staff">Gate Staff</option>
                    <option value="table_official">Table Official</option>
                  </select>
                  <button type="submit" className="btn-secondary min-h-11 px-3 text-xs">
                    Add
                  </button>
                </div>
              </form>
              {staffErr && <p className="text-xs text-danger">{staffErr}</p>}

              {staff.filter((s) => !s.deleted_at).length > 0 && (
                <div className="divide-y divide-line">
                  {staff.filter((s) => !s.deleted_at).map((s) => (
                    <div key={s.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                      <div className="min-w-0">
                        <p className="truncate font-bold text-fg">{s.staff_name}</p>
                        <p className="truncate text-[11px] text-muted">
                          {s.staff_contact} · {s.role === 'table_official' ? 'Table Official' : 'Gate Staff'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => removeEventStaffLocal(s.id)}
                        className="min-h-11 px-2 text-xs font-bold text-danger"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
