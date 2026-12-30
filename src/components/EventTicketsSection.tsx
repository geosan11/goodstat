import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import {
  buildTournamentBackupCsv,
  computeTournamentProgress,
  SNACK_PACK_PRICE_NGN,
  SPECTATOR_REG_PRICE_NGN,
  SPECTATOR_VIP_PRICE_NGN,
  TICKET_TIER_FULL_NAMES,
  TICKET_TIER_LABELS,
  TOURNAMENT_PRIZE_POT_SHARE,
} from '../lib/tickets'
import { formatNaira, startEventTicketCheckout } from '../lib/events'
import { useAuth } from '../auth/AuthProvider'
import { addEventStaffLocal, issueEventTicketLocal, removeEventStaffLocal } from '../db/dexie'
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
  hasOwnRegistration: boolean
  ownRegistrationId: string | null
  defaultAttendeeName: string
  userEmail: string | null
  actorUserId: string
  isHost: boolean
  canAccessScanner: boolean
}

export function EventTicketsSection({
  event,
  registrations,
  tickets,
  matches,
  staff,
  ownTickets,
  hasOwnRegistration,
  ownRegistrationId,
  defaultAttendeeName,
  userEmail,
  actorUserId,
  isHost,
  canAccessScanner,
}: Props) {
  const { session } = useAuth()
  const [tier, setTier] = useState<'SPECTATOR_REG' | 'SPECTATOR_VIP'>('SPECTATOR_REG')
  const [includeSnack, setIncludeSnack] = useState(false)
  const [buyerName, setBuyerName] = useState(defaultAttendeeName)
  const [buyerTouched, setBuyerTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const [staffName, setStaffName] = useState('')
  const [staffContact, setStaffContact] = useState('')
  const [staffRole, setStaffRole] = useState<EventStaffRole>('staff')
  const [staffErr, setStaffErr] = useState<string | null>(null)

  const progress = computeTournamentProgress(event, registrations)
  const effectiveName = buyerTouched ? buyerName : (buyerName || defaultAttendeeName)
  const basePrice = tier === 'SPECTATOR_VIP' ? SPECTATOR_VIP_PRICE_NGN : SPECTATOR_REG_PRICE_NGN
  const totalSpectatorPrice = basePrice + (includeSnack ? SNACK_PACK_PRICE_NGN : 0)

  const paidSpectatorCount = tickets.filter(
    (t) => !t.deleted_at && t.payment_status === 'paid' && (t.ticket_type === 'SPECTATOR_REG' || t.ticket_type === 'SPECTATOR_VIP'),
  ).length
  const paidSnackCount = tickets.filter(
    (t) => !t.deleted_at && t.payment_status === 'paid' && (t.ticket_type === 'SNACK_PACK' || t.has_snack_pack),
  ).length

  async function handleBuySpectatorTicket(e: FormEvent) {
    e.preventDefault()
    if (!effectiveName.trim()) return
    setBusy(true)
    setNotice(null)
    try {
      // Tickets are ONLY created after verified Paystack success or host manual override.
      // The server derives the price and the webhook issues the HMAC pass.
      const res = await startEventTicketCheckout(session?.access_token ?? null, {
        eventId: event.id,
        ticketType: tier,
        attendeeName: effectiveName,
        hasSnackPack: includeSnack,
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

  async function handleBuyFuelPackOnly() {
    if (!effectiveName.trim()) return
    setBusy(true)
    setNotice(null)
    try {
      const res = await startEventTicketCheckout(session?.access_token ?? null, {
        eventId: event.id,
        ticketType: 'SNACK_PACK',
        attendeeName: effectiveName,
        callbackUrl: window.location.origin + '/events/' + event.id + '?payment=callback',
      })
      if (res.ok && res.authorizationUrl) {
        window.location.assign(res.authorizationUrl)
        return
      }
      setNotice(res.error ?? 'Could not start Fuel Pack checkout.')
    } catch (ex) {
      setNotice(ex instanceof Error ? ex.message : 'Could not start Fuel Pack checkout.')
    } finally {
      setBusy(false)
    }
  }

  async function handleHostManualIssue(ticketType: 'SPECTATOR_REG' | 'SPECTATOR_VIP' | 'SNACK_PACK') {
    if (!isHost || !effectiveName.trim()) return
    setBusy(true)
    setNotice(null)
    try {
      const amount =
        ticketType === 'SPECTATOR_VIP' ? SPECTATOR_VIP_PRICE_NGN
          : ticketType === 'SPECTATOR_REG' ? SPECTATOR_REG_PRICE_NGN
            : ticketType === 'SNACK_PACK' ? SNACK_PACK_PRICE_NGN
              : 0
      const withSnack = (ticketType === 'SPECTATOR_REG' || ticketType === 'SPECTATOR_VIP') && includeSnack
      const created = await issueEventTicketLocal({
        event_id: event.id,
        user_id: actorUserId || null,
        registration_id: ticketType === 'SNACK_PACK' ? ownRegistrationId : null,
        attendee_name: effectiveName,
        attendee_email: userEmail,
        ticket_type: ticketType,
        has_snack_pack: ticketType === 'SNACK_PACK' || withSnack,
        amount_ngn: amount + (withSnack ? SNACK_PACK_PRICE_NGN : 0),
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

      {/* User's Active QR Ticket Passes */}
      {ownTickets.length > 0 && (
        <div className="space-y-2.5" data-testid="user-qr-passes">
          <h3 className="type-section text-fg">Your Event Passes</h3>
          {ownTickets.map((t) => (
            <div key={t.id} className="overflow-hidden rounded-2xl border border-line bg-surface">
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
                  <button
                    type="button"
                    onClick={() => copyPayload(t)}
                    className="btn-secondary min-h-11 px-3 text-xs"
                  >
                    {copiedId === t.id ? 'Copied ✓' : 'Copy Code'}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {isHost && (
        <div className="card space-y-2" data-testid="host-manual-issue">
          <span className="overline">Host Manual Pass Issue</span>
          <p className="text-xs text-muted">
            Use only after verifying cash/transfer. Creates an audited HMAC QR pass (never self-minted by buyers).
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={busy || !effectiveName.trim()} onClick={() => void handleHostManualIssue('SPECTATOR_REG')} className="btn-secondary min-h-11 text-xs">
              Issue REG ₦{SPECTATOR_REG_PRICE_NGN.toLocaleString('en-NG')}
            </button>
            <button type="button" disabled={busy || !effectiveName.trim()} onClick={() => void handleHostManualIssue('SPECTATOR_VIP')} className="btn-secondary min-h-11 text-xs">
              Issue VIP ₦{SPECTATOR_VIP_PRICE_NGN.toLocaleString('en-NG')}
            </button>
            <button type="button" disabled={busy || !effectiveName.trim()} onClick={() => void handleHostManualIssue('SNACK_PACK')} className="btn-secondary min-h-11 text-xs col-span-2">
              Issue Fuel Pack ₦{SNACK_PACK_PRICE_NGN.toLocaleString('en-NG')}
            </button>
          </div>
        </div>
      )}

      {/* Separate Spectator Tickets & Fuel Pack Pre-Order */}
      <form onSubmit={handleBuySpectatorTicket} data-testid="spectator-ticket-form" className="card space-y-3.5">
        <div>
          <h3 className="type-section text-fg">Spectator Tickets &amp; Fuel Pack</h3>
          <p className="mt-0.5 text-xs text-muted">
            Separate from the 16 team slots — instant QR pass for gate check-in and court snacks.
          </p>
        </div>

        <label className="block text-xs font-semibold text-muted">
          Attendee name
          <input
            className="input mt-1 min-h-11 text-sm"
            placeholder="Full name for gate pass"
            value={effectiveName}
            onChange={(e) => { setBuyerTouched(true); setBuyerName(e.target.value) }}
            required
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            data-testid="tier-spectator-reg"
            onClick={() => setTier('SPECTATOR_REG')}
            className={
              'min-h-11 rounded-xl border p-3 text-left transition-colors ' +
              (tier === 'SPECTATOR_REG' ? 'chip-filter-active border-brand' : 'border-line bg-surface-2')
            }
          >
            <p className="text-xs font-extrabold text-fg">Regular Spectator</p>
            <p className="mt-0.5 text-sm font-black text-brand tabular-nums">{formatNaira(SPECTATOR_REG_PRICE_NGN)}</p>
          </button>
          <button
            type="button"
            data-testid="tier-spectator-vip"
            onClick={() => setTier('SPECTATOR_VIP')}
            className={
              'min-h-11 rounded-xl border p-3 text-left transition-colors ' +
              (tier === 'SPECTATOR_VIP' ? 'chip-filter-active border-brand' : 'border-line bg-surface-2')
            }
          >
            <p className="text-xs font-extrabold text-fg">VIP / Elevated</p>
            <p className="mt-0.5 text-sm font-black text-brand tabular-nums">{formatNaira(SPECTATOR_VIP_PRICE_NGN)}</p>
          </button>
        </div>

        <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-surface-2/60 px-3 py-2.5">
          <div>
            <p className="text-xs font-extrabold text-fg">+ Player Fuel Pack ({formatNaira(SNACK_PACK_PRICE_NGN)})</p>
            <p className="text-[11px] text-muted">Water + energy drink + snack · court pickup</p>
          </div>
          <input
            type="checkbox"
            data-testid="addon-fuel-pack"
            checked={includeSnack}
            onChange={(e) => setIncludeSnack(e.target.checked)}
            className="h-5 w-5 accent-[#E63D3A]"
          />
        </label>

        <button
          type="submit"
          data-testid="buy-spectator-ticket-btn"
          disabled={busy || !effectiveName.trim()}
          className="btn-strong min-h-11 w-full text-xs"
        >
          Get Spectator Pass · {formatNaira(totalSpectatorPrice)}
        </button>

        {hasOwnRegistration && (
          <button
            type="button"
            data-testid="buy-fuel-pack-only-btn"
            disabled={busy || !effectiveName.trim()}
            onClick={handleBuyFuelPackOnly}
            className="btn-secondary min-h-11 w-full text-xs"
          >
            Player Add-On Only: Pre-Order Fuel Pack ({formatNaira(SNACK_PACK_PRICE_NGN)})
          </button>
        )}

        {notice && <p className="text-xs font-semibold text-ok">{notice}</p>}
      </form>

      {/* Staff Scanner Access & Organizer Offline CSV Backup */}
      {(canAccessScanner || isHost) && (
        <div className="card space-y-3" data-testid="organizer-tournament-tools">
          <h3 className="type-section text-fg">Tournament Day Controls</h3>

          <div className="flex flex-wrap gap-2">
            {canAccessScanner && (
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

          {isHost && (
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
