import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import QRCode from 'qrcode'
import {
  buildTournamentBackupCsv,
  computeTournamentProgress,
  eventTicketBenefit,
  eventTicketMaxPerOrder,
  eventTicketStockCaps,
  eventTicketStockRemaining,
  eventTicketTierPrices,
  formatTicketTierLabel,
  PURCHASABLE_TICKET_TIERS,
  TICKET_TIER_FULL_NAMES,
  TICKET_TIER_LABELS,
  type PurchasableTicketTier,
} from '../lib/tickets'
import { formatNaira, startEventTicketCheckout } from '../lib/events'
import { renameOwnTicket } from '../lib/actions/renameTicket'
import { useAuth } from '../auth/AuthProvider'
import {
  addEventStaffLocal,
  issueEventTicketLocal,
  removeEventStaffLocal,
  updateEventLocal,
} from '../db/dexie'
import { syncEventPassesNow } from '../lib/sync'
import type {
  BracketMatch,
  EventRegistration,
  EventStaff,
  EventStaffRole,
  EventTicket,
  GoodstatEvent,
} from '../lib/types'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface TicketsProps {
  event: GoodstatEvent
  registrations: readonly EventRegistration[]
  tickets: readonly EventTicket[]
  matches: readonly BracketMatch[]
  staff: readonly EventStaff[]
  ownTickets: readonly EventTicket[]
  ownRegistrationId: string | null
  defaultAttendeeName: string
  userEmail: string | null
  viewerUserId: string | null
  actorUserId: string
  isHost: boolean
  canAccessScanner: boolean
  /** Archived/completed events render passes read-only (no purchase or host-issue controls). */
  readOnly?: boolean
  /** Increment to open the focused ticket sheet from the Event Watch panel. */
  openSheetSignal?: number
}

function QrImage({ value, size = 200 }: { value: string; size?: number }) {
  const [dataUrl, setDataUrl] = useState<string | null>(null)
  useEffect(() => {
    QRCode.toDataURL(value, { width: size, margin: 1 })
      .then(setDataUrl)
      .catch(() => setDataUrl(null))
  }, [value, size])
  if (!dataUrl) return <div className="qr-placeholder" style={{ width: size, height: size }} />
  return <img src={dataUrl} alt="Pass QR code" width={size} height={size} />
}

async function saveToPhotos(payload: string) {
  const canvas = document.createElement('canvas')
  await QRCode.toCanvas(canvas, payload, { width: 400 })
  const link = document.createElement('a')
  link.download = `pass-${payload.slice(0, 8)}.png`
  link.href = canvas.toDataURL('image/png')
  link.click()
}

export function TicketPasses({
  event,
  ownTickets,
  viewerUserId,
}: {
  event: GoodstatEvent
  ownTickets: readonly EventTicket[]
  viewerUserId: string | null
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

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

  async function saveName(ticket: EventTicket) {
    if (!viewerUserId || ticket.user_id !== viewerUserId) {
      setNotice('You can only rename your own tickets.')
      return
    }
    if (!draftName.trim()) {
      setNotice('Enter the pass holder name.')
      return
    }
    setBusyId(ticket.id)
    setNotice(null)
    const result = await renameOwnTicket(ticket.id, draftName)
    if (result === 'ok') {
      setEditingId(null)
      setNotice('Pass name updated.')
    } else if (result === 'queued') {
      setEditingId(null)
      setNotice('Saved locally — will sync.')
    } else {
      setNotice('Could not save name. Try again.')
    }
    setBusyId(null)
  }

  if (ownTickets.length === 0) return null
  return (
    <div className="space-y-3" data-testid="user-qr-passes">
      <div className="flex items-center justify-between gap-2">
        <h3 className="type-section text-fg">Your Event Passes</h3>
        <Link to="/profile" className="link-quiet text-xs">All passes</Link>
      </div>
      {notice && <p role="status" className="text-xs font-semibold text-ok">{notice}</p>}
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
                  <div className="flex items-center justify-between bg-brand-ink px-4 py-2 text-white">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider">
                      {TICKET_TIER_FULL_NAMES[t.ticket_type]}
                    </span>
                    <span className="rounded-full bg-brand-fill px-2.5 py-0.5 text-[10px] font-extrabold uppercase text-white">
                      {TICKET_TIER_LABELS[t.ticket_type]}
                    </span>
                  </div>
                  <div className="space-y-2.5 p-4">
                    {editingId === t.id ? (
                      <div className="space-y-2">
                        <label className="block text-[11px] font-semibold text-muted">
                          Pass holder name
                          <input
                            className="input mt-1 min-h-11 text-sm"
                            value={draftName}
                            onChange={(e) => setDraftName(e.target.value)}
                            maxLength={80}
                            data-testid="edit-pass-name-input"
                          />
                        </label>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            disabled={busyId === t.id}
                            onClick={() => void saveName(t)}
                            className="btn-secondary min-h-11 flex-1 text-xs"
                          >
                            {busyId === t.id ? 'Saving…' : 'Save name'}
                          </button>
                          <button type="button" onClick={() => setEditingId(null)} className="btn-ghost min-h-12 px-3 text-xs">
                            Cancel
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-extrabold text-fg">{t.attendee_name}</span>
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-muted tabular-nums">{formatNaira(t.amount_ngn)}</span>
                          {!!viewerUserId && t.user_id === viewerUserId && (
                            <button
                              type="button"
                              onClick={() => { setDraftName(t.attendee_name); setEditingId(t.id) }}
                              className="text-[11px] font-bold text-brand underline underline-offset-2"
                              data-testid="edit-pass-name-btn"
                            >
                              Edit name
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                    <div className="rounded-xl border border-line bg-surface-2 px-3 py-2">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-muted">QR Pass Code</p>
                      <QrImage value={t.payload} size={200} />
                      <p className="mt-0.5 break-all font-mono text-xs font-bold text-fg" data-testid="ticket-qr-payload">
                        {t.payload}
                      </p>
                      <details className="mt-2">
                        <summary className="text-[11px] cursor-pointer font-semibold text-brand">Manual entry code</summary>
                        <code className="block mt-1 break-all text-[10px] font-mono text-muted">{t.payload}</code>
                      </details>
                      <button
                        type="button"
                        onClick={() => void saveToPhotos(t.payload)}
                        className="mt-2 btn-secondary min-h-12 w-full text-xs"
                      >
                        Save to photos
                      </button>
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
                          onClick={async () => {
                            try {
                              await navigator.clipboard?.writeText(t.payload)
                              setCopiedId(t.id)
                              window.setTimeout(() => setCopiedId((prev) => (prev === t.id ? null : prev)), 1500)
                            } catch { /* clipboard unavailable */ }
                          }}
                          className="btn-secondary min-h-12 px-3 text-xs"
                        >
                          {copiedId === t.id ? 'Copied ✓' : 'Copy Code'}
                        </button>
                        <button
                          type="button"
                          data-testid="share-ticket-pass"
                          onClick={() => void shareTicket(t)}
                          className="btn-secondary min-h-12 px-3 text-xs"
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
      <p className="text-[11px] text-muted">{event.title} · passes survive refresh and re-login.</p>
    </div>
  )
}

/** Spectator / Fuel Pack purchase entry point + focused ticket sheet. */
export function EventTicketsSection({
  event,
  tickets,
  defaultAttendeeName,
  userEmail,
  viewerUserId,
  readOnly = false,
  openSheetSignal = 0,
}: TicketsProps) {
  const { session } = useAuth()
  const [sheetOpen, setSheetOpen] = useState(false)
  const sheetRef = useRef<HTMLDivElement>(null)
  const [quantities, setQuantities] = useState<Record<PurchasableTicketTier, number>>({
    SPECTATOR_REG: 1,
    SPECTATOR_VIP: 0,
    SNACK_PACK: 0,
  })
  const [sameNameForAll, setSameNameForAll] = useState(true)
  const [perUnitNames, setPerUnitNames] = useState<Record<number, string>>({})
  const [buyerEmail, setBuyerEmail] = useState(userEmail ?? '')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const noticeRef = useRef<HTMLParagraphElement>(null)
  const [stock, setStock] = useState<{ spectator_reg: number; spectator_vip: number; snack_pack: number } | null>(null)
  const [stockLoading, setStockLoading] = useState(false)
  const idempotencyKeyRef = useRef<string | null>(null)

  useEffect(() => {
    if (userEmail && !buyerEmail) setBuyerEmail(userEmail)
  }, [buyerEmail, userEmail])

  // Auto-focus error notice when it appears
  useEffect(() => {
    if (notice && noticeRef.current) {
      noticeRef.current.focus()
      noticeRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }
  }, [notice])

  // Focus trap + scroll lock
  useEffect(() => {
    if (!sheetOpen) return
    const el = sheetRef.current
    if (el) el.focus()
    document.body.style.overflow = 'hidden'
    const closeBtn = el?.querySelector<HTMLButtonElement>('[data-close]')
    closeBtn?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSheetOpen(false)
      if (e.key === 'Tab' && el) {
        const focusables = el.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
        )
        if (focusables.length === 0) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault(); last.focus()
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault(); first.focus()
        }
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = ''
      document.removeEventListener('keydown', onKey)
    }
  }, [sheetOpen])

  useEffect(() => {
    if (openSheetSignal > 0) {
      setNotice(null)
      setSheetOpen(true)
    }
  }, [openSheetSignal])

  // Reset shared attendee name when sheet opens or default changes
  useEffect(() => {
    if (sheetOpen) {
      setSharedAttendeeName(defaultAttendeeName)
    }
  }, [sheetOpen, defaultAttendeeName])

  // Async stock via RPC — hides counts for non-staff spectators
  useEffect(() => {
    if (!viewerUserId) return
    let cancelled = false
    setStockLoading(true)
    void (async () => {
      try {
        const { data, error } = await (window as any).supabase?.rpc?.('event_ticket_issued_counts', { p_event_id: event.id })
        if (!cancelled && !error && data) {
          setStock(data as { spectator_reg: number; spectator_vip: number; snack_pack: number })
        }
      } catch { /* non-staff → hidden */ } finally {
        if (!cancelled) setStockLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [event.id, viewerUserId])

  const [sharedAttendeeName, setSharedAttendeeName] = useState(defaultAttendeeName)
  const effectiveName = sharedAttendeeName || defaultAttendeeName
  const setEffectiveName = setSharedAttendeeName
  const ticketPrices = eventTicketTierPrices(event)
  const maxPerOrder = eventTicketMaxPerOrder(event)
  const remainingFromRpc = stock ? {
    SPECTATOR_REG: stock.spectator_reg,
    SPECTATOR_VIP: stock.spectator_vip,
    SNACK_PACK: stock.snack_pack,
  } : null
  const maxForTier = (tier: PurchasableTicketTier) => {
    const rpcRemaining = remainingFromRpc?.[tier as keyof typeof remainingFromRpc]
    const localRemaining = eventTicketStockRemaining(event, tickets)[tier]
    const cap = rpcRemaining != null ? rpcRemaining : localRemaining
    return Math.min(cap, maxPerOrder)
  }
  const selectedItems = PURCHASABLE_TICKET_TIERS
    .filter((tier) => quantities[tier] > 0 && maxForTier(tier) > 0)
    .map((tier) => ({ tier, qty: quantities[tier] }))
  const totalItems = selectedItems.reduce((sum, item) => sum + item.qty, 0)
  const totalPrice = ticketPrices
    ? selectedItems.reduce((sum, item) => sum + ticketPrices[item.tier] * item.qty, 0)
    : 0
  const emailValid = EMAIL_RE.test(buyerEmail.trim())

  // Idempotency key per cart signature — persists until Dexie confirms ticket IDs
  const cartSignature = useMemo(() =>
    JSON.stringify(
      selectedItems.map(i => ({ tier: i.tier, qty: i.qty })).sort((a, b) => a.tier.localeCompare(b.tier)),
    ),
    [selectedItems],
  )

  const idempotencyKey = useMemo(() => {
    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = crypto.randomUUID()
    }
    return idempotencyKeyRef.current
  }, [cartSignature])

  function changeQty(tier: PurchasableTicketTier, delta: number) {
    setQuantities((prev) => {
      const max = maxForTier(tier)
      const next = Math.max(0, Math.min(max, prev[tier] + delta))
      return { ...prev, [tier]: next }
    })
    setNotice(null)
  }

  async function handleBuy(e: FormEvent) {
    e.preventDefault()
    if (!ticketPrices || !emailValid || selectedItems.length === 0) return
    setBusy(true)
    setNotice(null)
    try {
      const attendeeNames: string[] = []
      for (const item of selectedItems) {
        for (let i = 0; i < item.qty; i++) {
          const idx = attendeeNames.length
          if (sameNameForAll) {
            attendeeNames.push((effectiveName.trim() || 'Player').slice(0, 80))
          } else {
            attendeeNames.push((perUnitNames[idx]?.trim() || effectiveName.trim() || 'Player').slice(0, 80))
          }
        }
      }

      const res = await startEventTicketCheckout(session?.access_token ?? null, {
        eventId: event.id,
        attendeeName: effectiveName.trim(),
        buyerEmail: buyerEmail.trim(),
        items: selectedItems,
        attendeeNames,
        idempotency_key: idempotencyKey,
        callbackUrl: window.location.origin + '/events/' + event.id + '?payment=callback',
      })

      if (res.ok && res.authorizationUrl) {
        sessionStorage.removeItem(`checkout_idem:${event.id}:${cartSignature}`)
        window.location.assign(res.authorizationUrl)
        return
      }

      if (res.ok && res.free) {
        setSheetOpen(false)
        // Clear idempotency key only if Dexie confirms all ticket IDs
        const existing = await (window as any).db?.tickets?.bulkGet?.(res.ticket_ids ?? [])
        const allPresentBool = existing?.every(Boolean) ?? false
        if (allPresentBool) {
          sessionStorage.removeItem(`checkout_idem:${event.id}:${cartSignature}`)
        }
        await syncEventPassesNow(event.id, session?.user?.id ?? null)
        setNotice('Free tickets confirmed — your passes are ready.')
        return
      }

      if (res.status === 409 && res.error === 'idempotency_conflict') {
        sessionStorage.removeItem(`checkout_idem:${event.id}:${cartSignature}`)
        idempotencyKeyRef.current = crypto.randomUUID()
        setNotice('Cart changed — refreshing.')
        return
      }

      if (res.status === 409 && (
        res.error === 'ORDER_FAILED' || res.error === 'ORDER_ABANDONED' || res.error === 'INSUFFICIENT_STOCK'
      )) {
        idempotencyKeyRef.current = crypto.randomUUID()
        setNotice(res.error === 'INSUFFICIENT_STOCK'
          ? 'Some tickets just sold out — adjust quantities.'
          : res.error ?? 'Order could not be completed. Start a new order.')
        return
      }

      setNotice(res.error ?? 'Could not start checkout. Please try again.')
    } catch (ex) {
      setNotice(ex instanceof Error ? ex.message : 'Could not start checkout. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  const anyAvailable = PURCHASABLE_TICKET_TIERS.some((tier) => maxForTier(tier) > 0)

  return (
    <div className="space-y-4">
      {!readOnly && (
        <div className="card space-y-2.5" data-testid="ticket-entry-card">
          {ticketPrices ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <h3 className="type-section text-fg">Spectator Tickets</h3>
                <span className="rounded-full bg-surface-2 px-2.5 py-0.5 text-[11px] font-bold text-muted">
                  {anyAvailable
                    ? PURCHASABLE_TICKET_TIERS.map((tier) => {
                        const left = maxForTier(tier)
                        return left > 0 ? (
                          <span key={tier} className="mr-1">{formatTicketTierLabel(tier).split(' ')[0]}: {left}</span>
                        ) : null
                      })
                    : 'Sold out'}
                </span>
              </div>
              {stockLoading ? (
                <p className="text-[11px] text-muted">Loading stock…</p>
              ) : (
                <>
                  <ul className="space-y-1.5">
                    {PURCHASABLE_TICKET_TIERS.map((tier) => {
                      const left = maxForTier(tier)
                      return (
                        <li key={tier} className="flex items-start justify-between gap-3 text-xs">
                          <div className="min-w-0">
                            <p className="font-extrabold text-fg">{formatTicketTierLabel(tier)}</p>
                            <p className="mt-0.5 text-[11px] leading-snug text-muted">{eventTicketBenefit(event, tier)}</p>
                          </div>
                          <div className="shrink-0 text-right">
                            <p className="font-black tabular-nums text-fg">{formatNaira(ticketPrices[tier])}</p>
                            {remainingFromRpc !== null ? (
                              left <= 0 ? (
                                <p className="text-[10px] font-bold text-danger">Sold out</p>
                              ) : (
                                <p className="text-[10px] font-bold text-warn">{left} left</p>
                              )
                            ) : null}
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                  <button
                    type="button"
                    data-testid="open-ticket-sheet-btn"
                    disabled={!anyAvailable}
                    onClick={() => { setNotice(null); setSheetOpen(true) }}
                    className="btn-primary min-h-12 w-full text-sm"
                  >
                    {anyAvailable ? 'Get Tickets' : 'Tickets sold out'}
                  </button>
                </>
              )}
            </>
          ) : (
            <div className="space-y-2" role="alert" data-testid="ticket-pricing-error">
              <h3 className="type-section text-fg">Tickets unavailable</h3>
              <p className="text-xs leading-relaxed text-muted">
                Ticket prices are not set for this event yet, so ticket checkout is disabled. The organizer needs to publish prices first.
              </p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="btn-secondary min-h-11 w-full text-xs"
              >
                Retry
              </button>
            </div>
          )}
          {ticketPrices && (
            <p className="text-[11px] text-muted">
              Instant QR passes for gate check-in.
            </p>
          )}
        </div>
      )}

      {sheetOpen && (
        <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/55 sm:items-center sm:p-4" onClick={() => { if (!busy) setSheetOpen(false) }}>
          <div
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="ticket-sheet-title"
            data-testid="ticket-sheet"
            className="flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border border-line bg-surface shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
            tabIndex={-1}
          >
            <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div>
                <h2 id="ticket-sheet-title" className="type-section text-fg">Get Tickets</h2>
                <p className="text-[11px] text-muted">{event.title}</p>
              </div>
              <button
                type="button"
                aria-label="Close ticket sheet"
                data-close
                disabled={busy}
                onClick={() => setSheetOpen(false)}
                className="flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-fg"
              >
                ✕
              </button>
            </div>

            <form id="spectator-ticket-section" onSubmit={handleBuy} data-testid="spectator-ticket-form" className="flex min-h-0 flex-1 flex-col">
              <div className="min-h-0 flex-1 max-h-[calc(92dvh-180px)] space-y-3 overflow-y-auto px-4 py-3">
                {!ticketPrices ? (
                  <p role="alert" className="text-xs font-semibold text-danger flex items-center gap-1" data-testid="ticket-pricing-error">
                    <svg className="w-3 h-3 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
                    Ticket prices are not configured for this event yet. Checkout is disabled.
                  </p>
                ) : !anyAvailable ? (
                  <p role="alert" className="text-xs font-semibold text-danger flex items-center gap-1">
                    <svg className="w-3 h-3 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
                    All ticket tiers are sold out.
                  </p>
                ) : (
                  <>
                    <label className="block text-xs font-semibold text-muted">
                      Email for receipt and passes
                      <input
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        className="input mt-1 min-h-11 text-sm"
                        placeholder="you@example.com"
                        value={buyerEmail}
                        onChange={(e) => setBuyerEmail(e.target.value)}
                        required
                        data-testid="ticket-buyer-email"
                      />
                    </label>
                    {buyerEmail.length > 0 && !emailValid && (
                      <p role="alert" className="text-[11px] font-semibold text-danger flex items-center gap-1">
                        <svg className="w-3 h-3 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/></svg>
                        Enter a valid email address.
                      </p>
                    )}

                    <label className="block text-xs font-semibold text-muted flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={sameNameForAll}
                        onChange={(e) => setSameNameForAll(e.target.checked)}
                      />
                      Same name for all passes
                    </label>

                    {sameNameForAll && (
                      <label className="block text-xs font-semibold text-muted mt-2 space-y-1">
                        <span>Attendee name for all passes</span>
                        <input
                          type="text"
                          className="input mt-0.5 min-h-10 text-sm"
                          placeholder="Attendee name"
                          value={effectiveName}
                          onChange={(e) => setEffectiveName(e.target.value)}
                          maxLength={80}
                        />
                        <span className="text-[10px] text-muted text-right block tabular-nums" aria-hidden="true">{effectiveName.length}/80</span>
                      </label>
                    )}

                    {!sameNameForAll && (
                      <div className="space-y-2">
                        {selectedItems.map((item, itemIdx) => {
                          const startIdx = selectedItems.slice(0, itemIdx).reduce((s, it) => s + it.qty, 0)
                          return (
                            <div key={item.tier} className="space-y-1 text-xs">
                              <p className="font-extrabold text-fg">{formatTicketTierLabel(item.tier)} × {item.qty}</p>
                              {Array.from({ length: item.qty }).map((_, uIdx) => {
                                const globalIdx = startIdx + uIdx
                                const name = perUnitNames[globalIdx] ?? ''
                                return (
                                  <div key={globalIdx} className="space-y-0.5">
                                    <input
                                      type="text"
                                      className="input mt-0.5 min-h-10 text-sm"
                                      placeholder="Attendee name"
                                      value={name}
                                      onChange={(e) => setPerUnitNames({ ...perUnitNames, [globalIdx]: e.target.value })}
                                      maxLength={80}
                                    />
                                    <span className="text-[10px] text-muted text-right block tabular-nums" aria-hidden="true">{name.length}/80</span>
                                  </div>
                                )
                              })}
                            </div>
                          )
                        })}
                      </div>
                    )}

                    <div className="space-y-2" data-testid="ticket-tier-steppers">
                      {PURCHASABLE_TICKET_TIERS.map((tier) => {
                        const qty = quantities[tier]
                        const max = maxForTier(tier)
                        const left = remainingFromRpc?.[tier as keyof typeof remainingFromRpc] ?? eventTicketStockRemaining(event, tickets)[tier]
                        const label = formatTicketTierLabel(tier)
                        return (
                          <div
                            key={tier}
                            data-testid={'ticket-tier-row-' + tier}
                            className="rounded-xl border border-line bg-surface-2/60 p-3"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <p className="text-xs font-extrabold text-fg">{label}</p>
                                <p className="mt-0.5 text-sm font-black text-brand tabular-nums">{formatNaira(ticketPrices[tier])}</p>
                                <p className="mt-0.5 text-[11px] leading-snug text-muted">{eventTicketBenefit(event, tier)}</p>
                                <p className="mt-1 text-[10px] font-semibold text-muted tabular-nums" data-testid={'ticket-stock-' + tier}>
                                  {left <= 0
                                    ? 'Sold out'
                                    : left + ' left'}
                                  {qty >= max && max > 0 ? ' · Order limit reached (' + max + ')' : ''}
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
                          </div>
                        )
                      })}
                    </div>

                    <p className="text-[10px] text-muted">
                      Each pass has its own QR code for single-use gate check-in.
                    </p>
                  </>
                )}
              </div>

              <div className="border-t border-line bg-surface px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3">
                {ticketPrices && (
                  <div data-testid="ticket-order-total" className="mb-2 flex items-center justify-between rounded-xl bg-brand-ink px-3.5 py-2.5 text-white">
                    <span className="text-xs font-bold tabular-nums" data-testid="ticket-total-count">
                      {totalItems} item{totalItems === 1 ? '' : 's'}
                    </span>
                    <span className="text-sm font-black tabular-nums text-brand-strong" data-testid="ticket-total-price">
                      {formatNaira(totalPrice)}
                    </span>
                  </div>
                )}
                {notice && (
                  <p ref={noticeRef} tabIndex={-1} role="alert" className="mb-2 text-xs font-semibold text-danger">
                    {notice}
                  </p>
                )}
                <button
                  type="submit"
                  data-testid="buy-spectator-ticket-btn"
                  disabled={busy || !ticketPrices || !emailValid || totalItems === 0}
                  className="btn-strong min-h-12 w-full text-sm"
                >
                  {!ticketPrices
                    ? 'Checkout unavailable'
                    : busy
                      ? 'Opening Paystack…'
                      : totalItems === 0
                        ? 'Choose tickets'
                        : totalPrice === 0
                          ? 'Claim free tickets'
                          : 'Pay ' + formatNaira(totalPrice) + ' with Paystack'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

/** Organizer-only pricing, pot, manual issue, scanner and staff controls (rendered in Payouts). */
export function EventHostToolsSection({
  event,
  registrations,
  tickets,
  matches,
  staff,
  defaultAttendeeName,
  userEmail,
  actorUserId,
  isHost,
  canAccessScanner,
  readOnly = false,
}: TicketsProps) {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const [manualAttendeeName, setManualAttendeeName] = useState('')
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
  const [benefitDraftReg, setBenefitDraftReg] = useState('')
  const [benefitDraftVip, setBenefitDraftVip] = useState('')
  const [benefitDraftSnack, setBenefitDraftSnack] = useState('')
  const [maxPerOrderDraft, setMaxPerOrderDraft] = useState('')
  const [pricingSaving, setPricingSaving] = useState(false)
  const [pricingNotice, setPricingNotice] = useState<string | null>(null)
  const [pricingError, setPricingError] = useState<string | null>(null)

  if (!isHost && !canAccessScanner) return null

  const progress = computeTournamentProgress(event, registrations)
  const ticketPrices = eventTicketTierPrices(event)
  const stockCaps = eventTicketStockCaps(event)
  const maxPerOrder = eventTicketMaxPerOrder(event)
  const effectiveName = manualAttendeeName.trim() || defaultAttendeeName || 'Guest'

  async function handleHostManualIssue(ticketType: 'SPECTATOR_REG' | 'SPECTATOR_VIP' | 'SNACK_PACK') {
    if (!isHost || !manualAttendeeName.trim()) return
    if (!ticketPrices) {
      setNotice('Set ticket prices before issuing passes.')
      return
    }
    setBusy(true)
    setNotice(null)
    try {
      const created = await issueEventTicketLocal({
        event_id: event.id,
        user_id: actorUserId || null,
        registration_id: ticketType === 'SNACK_PACK' ? null : null,
        attendee_name: effectiveName,
        attendee_email: userEmail,
        ticket_type: ticketType,
        has_snack_pack: ticketType === 'SNACK_PACK',
        amount_ngn: ticketPrices[ticketType],
        payment_method: 'manual',
        payment_reference: 'HOST-' + Date.now().toString(36).toUpperCase(),
        issuance_source: 'host_manual_override',
        issued_by: actorUserId,
        audit_note: 'Host manual cash/transfer override',
      })
      setNotice('Host issued pass: ' + created.payload)
      setManualAttendeeName('')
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
    const csv = buildTournamentBackupCsv({ event, registrations, tickets, matches })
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

  function openPricingEditor() {
    setPriceDraftReg(event.ticket_price_reg_ngn != null ? String(event.ticket_price_reg_ngn) : '')
    setPriceDraftVip(event.ticket_price_vip_ngn != null ? String(event.ticket_price_vip_ngn) : '')
    setPriceDraftSnack(event.ticket_price_snack_ngn != null ? String(event.ticket_price_snack_ngn) : '')
    setCapDraftReg(String(stockCaps.SPECTATOR_REG))
    setCapDraftVip(String(stockCaps.SPECTATOR_VIP))
    setCapDraftSnack(String(stockCaps.SNACK_PACK))
    setBenefitDraftReg(eventTicketBenefit(event, 'SPECTATOR_REG'))
    setBenefitDraftVip(eventTicketBenefit(event, 'SPECTATOR_VIP'))
    setBenefitDraftSnack(eventTicketBenefit(event, 'SNACK_PACK'))
    setMaxPerOrderDraft(String(maxPerOrder))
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
    const maxPer = Number(maxPerOrderDraft || '0')
    if (!Number.isFinite(maxPer) || !Number.isInteger(maxPer) || maxPer < 1 || maxPer > 50) {
      setPricingError('Max per order must be a whole number between 1 and 50.')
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
        ticket_benefit_reg: benefitDraftReg.trim(),
        ticket_benefit_vip: benefitDraftVip.trim(),
        ticket_benefit_snack: benefitDraftSnack.trim(),
        max_tickets_per_order: maxPer,
      })
      setPricingNotice('Ticket prices, caps and benefits updated.')
      setPricingEditorOpen(false)
    } catch (ex) {
      setPricingError(ex instanceof Error ? ex.message : 'Could not update ticket pricing.')
    } finally {
      setPricingSaving(false)
    }
  }

  return (
    <div className="space-y-4">
      {isHost && (
        <div className="card space-y-2.5" data-testid="tournament-pot-card">
          <div className="flex items-center justify-between gap-2">
            <div>
              <span className="overline">Tournament Pot · {progress.prizePercent}% of Team Fees</span>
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
            <div className="h-full rounded-full bg-brand-fill transition-all" style={{ width: progress.pct + '%' }} />
          </div>
        </div>
      )}

      {isHost && !readOnly && (
        <div className="card space-y-2.5" data-testid="host-ticket-pricing">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="overline">Ticket Prices &amp; Stock Caps</span>
              <p className="mt-0.5 text-[11px] font-semibold text-muted tabular-nums">
                {ticketPrices
                  ? formatNaira(ticketPrices.SPECTATOR_REG) + ' · ' + formatNaira(ticketPrices.SPECTATOR_VIP) + ' · ' + formatNaira(ticketPrices.SNACK_PACK)
                  : 'Not set yet'}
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
              <label className="block text-[11px] font-semibold text-muted">
                Max tickets per tier per order
                <input type="number" min={1} max={50} step={1} value={maxPerOrderDraft}
                  onChange={(e) => setMaxPerOrderDraft(e.target.value)}
                  className="input mt-1 min-h-10 text-sm font-normal tabular-nums" required />
              </label>
              <div className="grid grid-cols-1 gap-2">
                <label className="block text-[11px] font-semibold text-muted">
                  Regular benefit
                  <input type="text" maxLength={140} value={benefitDraftReg}
                    onChange={(e) => setBenefitDraftReg(e.target.value)}
                    className="input mt-1 min-h-10 text-sm font-normal" />
                </label>
                <label className="block text-[11px] font-semibold text-muted">
                  VIP benefit
                  <input type="text" maxLength={140} value={benefitDraftVip}
                    onChange={(e) => setBenefitDraftVip(e.target.value)}
                    className="input mt-1 min-h-10 text-sm font-normal" />
                </label>
                <label className="block text-[11px] font-semibold text-muted">
                  Fuel pack contents
                  <input type="text" maxLength={140} value={benefitDraftSnack}
                    onChange={(e) => setBenefitDraftSnack(e.target.value)}
                    className="input mt-1 min-h-10 text-sm font-normal" />
                </label>
              </div>
              {pricingError && <p className="text-xs font-semibold text-danger" role="alert">{pricingError}</p>}
              <button type="submit" disabled={pricingSaving} data-testid="save-ticket-pricing-btn" className="btn-brand min-h-12 w-full text-xs">
                {pricingSaving ? 'Saving…' : 'Save ticket prices & caps'}
              </button>
            </form>
          )}
          {pricingNotice && <p className="text-xs font-semibold text-ok" role="status">{pricingNotice}</p>}
        </div>
      )}

      {isHost && !readOnly && (
        <div className="card space-y-2" data-testid="host-manual-issue">
          <span className="overline">Host Manual Pass Issue</span>
          <p className="text-xs text-muted">
            Use only after verifying cash/transfer. Issues an audited QR pass.
          </p>
          <label className="block text-[11px] font-semibold text-muted">
            Attendee name
            <input
              className="input mt-1 min-h-10 text-sm"
              value={manualAttendeeName}
              onChange={(e) => setManualAttendeeName(e.target.value)}
              placeholder="Walk-in attendee name"
              maxLength={80}
            />
            <span className="text-[10px] text-muted text-right block mt-0.5 tabular-nums" aria-hidden="true">{manualAttendeeName.length}/80</span>
          </label>
          {ticketPrices ? (
            <div className="grid grid-cols-2 gap-2">
              <button type="button" disabled={busy || !manualAttendeeName.trim()} onClick={() => void handleHostManualIssue('SPECTATOR_REG')} className="btn-secondary min-h-12 text-xs">
                Issue Regular {formatNaira(ticketPrices.SPECTATOR_REG)}
              </button>
              <button type="button" disabled={busy || !manualAttendeeName.trim()} onClick={() => void handleHostManualIssue('SPECTATOR_VIP')} className="btn-secondary min-h-12 text-xs">
                Issue VIP {formatNaira(ticketPrices.SPECTATOR_VIP)}
              </button>
              <button type="button" disabled={busy || !manualAttendeeName.trim()} onClick={() => void handleHostManualIssue('SNACK_PACK')} className="btn-secondary min-h-12 text-xs col-span-2">
                Issue Fuel Pack {formatNaira(ticketPrices.SNACK_PACK)}
              </button>
            </div>
          ) : (
            <p className="text-xs font-semibold text-danger">Set ticket prices first to enable manual pass issue.</p>
          )}
          {notice && <p className="break-all text-xs font-semibold text-ok" role="status">{notice}</p>}
        </div>
      )}

      <div className="card space-y-3" data-testid="organizer-tournament-tools">
        <h3 className="type-section text-fg">Tournament Day Controls</h3>
        <div className="flex flex-wrap gap-2">
          {canAccessScanner && !readOnly && (
            <Link
              to={'/events/' + event.id + '/scan'}
              data-testid="open-qr-scanner-link"
              className="btn-strong inline-flex min-h-12 flex-1 items-center justify-center px-4 text-xs"
            >
              Open QR Gate &amp; Snack Scanner
            </Link>
          )}
          {isHost && (
            <button
              type="button"
              data-testid="export-tournament-csv-btn"
              onClick={handleExportCsv}
              className="btn-secondary min-h-12 flex-1 px-4 text-xs"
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
                className="input min-h-12 text-xs"
                placeholder="Staff name"
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                required
              />
              <input
                className="input min-h-12 text-xs"
                placeholder="Email or @handle"
                value={staffContact}
                onChange={(e) => setStaffContact(e.target.value)}
                required
              />
              <div className="flex gap-2">
                <select
                  aria-label="Staff role"
                  className="input min-h-12 flex-1 text-xs"
                  value={staffRole}
                  onChange={(e) => setStaffRole(e.target.value as EventStaffRole)}
                >
                  <option value="staff">Gate Staff</option>
                  <option value="table_official">Table Official</option>
                </select>
                <button type="submit" className="btn-secondary min-h-12 px-3 text-xs">Add</button>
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
                      className="min-h-12 px-2 text-xs font-bold text-danger"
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
    </div>
  )
}
