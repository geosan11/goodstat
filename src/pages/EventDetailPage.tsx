import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { CompetitionRulesBlock } from '../components/CompetitionRulesBlock'
import { CompetitionRulesFields } from '../components/CompetitionRulesFields'
import { EventBannerField } from '../components/EventBannerField'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  addChecklistItemLocal,
  db,
  getLocalUserId,
  inviteEventOrganizerLocal,
  recordOrganizerPayoutLocal,
  registerForEventLocal,
  removeEventOrganizerLocal,
  toggleChecklistItemLocal,
  updateChecklistItemBudgetLocal,
  updateEventLocal,
  updateOrganizerBankDetailsLocal,
  issueEventTicketLocal,
  updateRegistrationPaymentLocal,
} from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { syncNow } from '../lib/sync'
import { buildTeamInviteUrl, fetchMyEventTeamRegistrations } from '../lib/eventTeamRegistrations'
import { isSupabaseConfigured } from '../lib/supabase'
import { verifyPaystackPayment } from '../lib/paystack'
import { archiveEventForActor, deleteEventForActor, getEventRetentionState, type EventRetentionState } from '../lib/eventRetention'
import { registrationPrefillFromProfile } from '../lib/onboarding'
import { BackButton } from '../components/BackButton'
import { PendingEventInvitesBanner } from '../components/PendingEventInvitesBanner'
import { EventBracketTab } from '../components/EventBracketTab'
import { EventTicketsSection } from '../components/EventTicketsSection'
import { EventTeamRegistrationsSection } from '../components/EventTeamRegistrationsSection'
import { computeTournamentProgress, eventTicketStockRemaining, eventTicketTierPrices, formatTicketTierLabel, matchesEventStaff, PURCHASABLE_TICKET_TIERS, TOURNAMENT_TEAM_CAP } from '../lib/tickets'
import {
  computeEventPool,
  formatNaira,
  initiateOrganizerPaystackTransfer,
  startEventTicketCheckout,
  JERSEY_SIZES,
  matchesOrganizerInvite,
  ORGANIZER_ROLE_SUGGESTIONS,
} from '../lib/events'
import type { EventOrganizer, JerseySize } from '../lib/types'
import {
  TEAM_ENTRY_FEE_NGN,
  TEAM_MIN_PLAYERS,
  TEAM_MAX_PLAYERS,
  ENTRY_FEE_TARGET_NGN,
  MIN_TEAM_THRESHOLD,
  MIN_TEAM_WARNING,
  TARGET_TEAM_COUNT,
  competitionRulesToDraft,
  validateCompetitionRulesDraft,
  type CompetitionRulesDraft,
  type CompetitionRulesErrors,
} from '../lib/competitionRules'

type DetailTab = 'overview' | 'bracket' | 'roster' | 'organizers' | 'checklist'
type RosterFilter = 'all' | 'paid' | 'pending'

const POSITIONS: readonly { value: 1 | 2 | 3 | 4 | 5; label: string }[] = [
  { value: 1, label: '1 · PG' },
  { value: 2, label: '2 · SG' },
  { value: 3, label: '3 · SF' },
  { value: 4, label: '4 · PF' },
  { value: 5, label: '5 · C' },
]

export function EventDetailPage() {
  const { eventId } = useParams<{ eventId: string }>()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { user, session } = useAuth()
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { let alive = true; void getLocalUserId(user?.id ?? null).then((id) => { if (alive) setUid(id) }); return () => { alive = false } }, [user?.id])

  const profile = useLiveQuery(() => (uid ? db.profiles.get(uid) : undefined), [uid])
  const event = useLiveQuery(() => (eventId ? db.events.get(eventId) : undefined), [eventId])
  const registrations = useLiveQuery(
    () => (eventId ? db.event_registrations.where('event_id').equals(eventId).toArray() : []),
    [eventId],
    [],
  )
  const organizers = useLiveQuery(
    () => (eventId ? db.event_organizers.where('event_id').equals(eventId).toArray() : []),
    [eventId],
    [],
  )
  const checklist = useLiveQuery(
    () => (eventId ? db.event_checklist_items.where('event_id').equals(eventId).sortBy('sort_order') : []),
    [eventId],
    [],
  )
  const bracketMatches = useLiveQuery(
    () => (eventId ? db.bracket_matches.where('event_id').equals(eventId).toArray() : []),
    [eventId],
    [],
  )
  const eventTickets = useLiveQuery(
    () => (eventId ? db.tickets.where('event_id').equals(eventId).toArray() : []),
    [eventId],
    [],
  )
  const eventStaff = useLiveQuery(
    () => (eventId ? db.event_staff.where('event_id').equals(eventId).toArray() : []),
    [eventId],
    [],
  )

  const [tab, setTab] = useState<DetailTab>('overview')
  const [rosterFilter, setRosterFilter] = useState<RosterFilter>('all')

  // Player registration form state
  const [playerName, setPlayerName] = useState('')
  const [playerNameTouched, setPlayerNameTouched] = useState(false)
  const [phone, setPhone] = useState('')
  const [jerseySize, setJerseySize] = useState<JerseySize>('L')
  const [position, setPosition] = useState<1 | 2 | 3 | 4 | 5>(1)
  const [regErr, setRegErr] = useState<string | null>(null)
  const [regBusy, setRegBusy] = useState(false)
  const [paystackNote, setPaystackNote] = useState<string | null>(null)
  const [paystackBusy, setPaystackBusy] = useState(false)
  const [paymentCallbackMsg, setPaymentCallbackMsg] = useState<string | null>(null)

  // Returning from Paystack checkout: verify the reference server-side (covers missed
  // webhooks), strip the callback params, and pull the verified payment state from Supabase.
  useEffect(() => {
    if (searchParams.get('payment') !== 'callback') return
    const reference = searchParams.get('reference') || searchParams.get('trxref')
    const next = new URLSearchParams(searchParams)
    next.delete('payment')
    next.delete('plan')
    next.delete('reference')
    next.delete('trxref')
    setSearchParams(next, { replace: true })
    setPaymentCallbackMsg('Confirming your payment with Paystack…')
    let alive = true
    void (async () => {
      if (reference && user) {
        const res = await verifyPaystackPayment(session?.access_token ?? null, reference)
        if (!alive) return
        if (!res.ok) {
          setPaymentCallbackMsg(res.error ?? 'Could not verify your payment yet. If you were charged, keep reference ' + reference + ' and tap Sync.')
        } else if (res.paid === false) {
          setPaymentCallbackMsg('Paystack has not confirmed this payment yet. If you completed payment, your pass will update shortly.')
        } else if (res.reason === 'amount_mismatch' || res.reason === 'unsupported_currency' || res.reason === 'not_settled') {
          setPaymentCallbackMsg('Paystack flagged this payment for review. Contact the organizer with reference ' + reference + '.')
        } else if (res.reason === 'already_paid') {
          setPaymentCallbackMsg('This registration is already marked paid.')
        } else if (res.reason === 'division_full') {
          setPaymentCallbackMsg('Payment received, but this division filled up — contact the organizer for a refund.')
        } else if (res.updated || res.duplicate) {
          setPaymentCallbackMsg('Payment confirmed — your pass and registration are updated.')
        } else {
          setPaymentCallbackMsg('Payment received — your pass will update shortly.')
        }
      }
      if (user) {
        try {
          await syncNow(undefined, { userId: user.id })
        } catch { /* retry on next focus */ }
      }
    })()
    return () => { alive = false }
  }, [searchParams, setSearchParams, user, session])

  // Roster mark-paid reference drawer
  const [payingRegId, setPayingRegId] = useState<string | null>(null)
  const [payRegRef, setPayRegRef] = useState('')

  // Invite co-organizer form state
  const [inviteOpen, setInviteOpen] = useState(false)
  const [invName, setInvName] = useState('')
  const [invContact, setInvContact] = useState('')
  const [invRole, setInvRole] = useState<string>(ORGANIZER_ROLE_SUGGESTIONS[0])
  const [invPayout, setInvPayout] = useState('15000')
  const [invErr, setInvErr] = useState<string | null>(null)
  const [invBusy, setInvBusy] = useState(false)

  // Organizer payout / bank drawer
  const [expandedOrgId, setExpandedOrgId] = useState<string | null>(null)
  const [bankName, setBankName] = useState('')
  const [bankAcct, setBankAcct] = useState('')
  const [bankAcctName, setBankAcctName] = useState('')
  const [payoutRef, setPayoutRef] = useState('')
  const [transferNotice, setTransferNotice] = useState<string | null>(null)

  // Checklist add item
  const [newCheckLabel, setNewCheckLabel] = useState('')
  const [newCheckBudget, setNewCheckBudget] = useState('')
  const [editingBudgetId, setEditingBudgetId] = useState<string | null>(null)
  const [editingBudgetVal, setEditingBudgetVal] = useState('')

  // Organizer rules editor + cancel confirmation (manual only)
  const [rulesEditorOpen, setRulesEditorOpen] = useState(false)
  const [rulesDraft, setRulesDraft] = useState<CompetitionRulesDraft | null>(null)
  const [rulesErrors, setRulesErrors] = useState<CompetitionRulesErrors>({})
  const [rulesSaveErr, setRulesSaveErr] = useState<string | null>(null)
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false)
  // Delete-vs-archive retention state (paid/ticketed/played events can only be archived to History).
  const [retention, setRetention] = useState<EventRetentionState | null>(null)
  const [retentionAction, setRetentionAction] = useState<'delete' | 'archive' | null>(null)
  const [retentionBusy, setRetentionBusy] = useState(false)
  const [retentionErr, setRetentionErr] = useState<string | null>(null)
  const [myTeamInviteToken, setMyTeamInviteToken] = useState<string | null>(null)
  const [inviteNotice, setInviteNotice] = useState<string | null>(null)

  const prefill = registrationPrefillFromProfile(profile)
  const suggestedPlayerName = prefill.playerName || user?.email?.split('@')[0] || ''
  const [positionTouched, setPositionTouched] = useState(false)
  useEffect(() => {
    if (positionTouched || !prefill.preferredPosition) return
    setPosition(prefill.preferredPosition)
  }, [positionTouched, prefill.preferredPosition])
  const effectivePlayerName = playerNameTouched ? playerName : (playerName || suggestedPlayerName)

  const identity = useMemo(() => ({
    userId: uid,
    email: user?.email ?? null,
    handle: profile?.handle ?? null,
  }), [uid, user?.email, profile?.handle])

  const activeRegs = useMemo(() => registrations.filter((r) => !r.deleted_at), [registrations])
  const activeOrgs = useMemo(() => organizers.filter((o) => !o.deleted_at), [organizers])
  const activeChecklist = useMemo(() => checklist.filter((c) => !c.deleted_at), [checklist])

  const isHost = Boolean(event && uid && event.host_user_id === uid)
  const ownInvite = useMemo(
    () => activeOrgs.find((o) => matchesOrganizerInvite(o, identity)) ?? null,
    [activeOrgs, identity],
  )
  const isAcceptedCoOrg = Boolean(ownInvite && ownInvite.invite_status === 'accepted')
  const canManageRoster = isHost || isAcceptedCoOrg
  const ownStaffRow = useMemo(
    () => eventStaff.find((s) => matchesEventStaff(s, identity)) ?? null,
    [eventStaff, identity],
  )
  const canAccessScanner = canManageRoster || Boolean(ownStaffRow)
  const canOfficializeBracket = canManageRoster || ownStaffRow?.role === 'table_official'
  const ownTickets = useMemo(
    () =>
      eventTickets.filter(
        (t) =>
          !t.deleted_at &&
          ((uid && t.user_id === uid) ||
            (user?.email && t.attendee_email && t.attendee_email.toLowerCase() === user.email.toLowerCase())),
      ),
    [eventTickets, uid, user?.email],
  )
  const pendingOwnInvites = useMemo(
    () => (ownInvite && ownInvite.invite_status === 'pending' ? [ownInvite] : []),
    [ownInvite],
  )

  const ownReg = useMemo(
    () => activeRegs.find((r) => r.payment_status !== 'refunded' && r.user_id === uid) ?? null,
    [activeRegs, uid],
  )

  const pool = useMemo(
    () => event ? computeEventPool(event, activeRegs, activeOrgs, activeChecklist) : null,
    [event, activeRegs, activeOrgs, activeChecklist],
  )

  // Each event registration is one team entry (the bracket seeds "paid teams" from the same registrations).
  const registeredTeamCount = pool?.totalRegistered ?? 0
  const isOrganizer = canManageRoster
  const isCancelled = event?.status === 'cancelled'
  const isArchived = Boolean(event && (event.status === 'completed' || event.archived_at))

  useEffect(() => {
    let alive = true
    if (!uid || !isSupabaseConfigured) { setMyTeamInviteToken(null); return }
    void fetchMyEventTeamRegistrations(eventId ?? '')
      .then((rows) => {
        if (!alive) return
        const paid = rows.find((r) => r.payment_status === 'paid' && r.invite_token && r.is_delegate)
          ?? rows.find((r) => r.payment_status === 'paid' && r.invite_token)
        setMyTeamInviteToken(paid?.invite_token ?? null)
      })
      .catch(() => { /* offline */ })
    return () => { alive = false }
  }, [eventId, uid])

  const retentionKey = [
    activeRegs.filter((r) => !r.deleted_at && r.payment_status === 'paid' && r.payment_method !== 'free').length,
    eventTickets.filter((t) => !t.deleted_at).length,
    bracketMatches.filter((m) => !m.deleted_at && (m.linked_game_id !== null || m.status !== 'scheduled')).length,
  ].join(':')

  useEffect(() => {
    let alive = true
    if (!eventId) return
    void getEventRetentionState(eventId)
      .then((state) => { if (alive) setRetention(state) })
      .catch(() => { /* keep previous state; server guard remains authoritative */ })
    return () => { alive = false }
  }, [eventId, event?.status, event?.archived_at, retentionKey])

  const visibleRoster = useMemo(() => {
    const base = canManageRoster ? activeRegs : (ownReg ? [ownReg] : [])
    return base
      .filter((r) => (rosterFilter === 'all' ? true : r.payment_status === rosterFilter))
      .sort((a, b) => a.registration_number.localeCompare(b.registration_number))
  }, [activeRegs, canManageRoster, ownReg, rosterFilter])

  if (!event || event.deleted_at || !pool) {
    return (
      <section className="space-y-4">
        <BackButton to="/events" />
        <div className="card py-8 text-center">
          <p className="text-sm font-bold text-fg">Event not found</p>
          <p className="mt-1 text-xs text-muted">It may have been removed or not synced to this device yet.</p>
        </div>
      </section>
    )
  }

  const eventsById = new Map([[event.id, event]])

  async function handleRegister(e: FormEvent) {
    e.preventDefault()
    if (!event) return
    setRegErr(null)
    setRegBusy(true)
    try {
      const actor = await getLocalUserId(user?.id ?? null)
      await registerForEventLocal({
        event_id: event.id,
        user_id: actor,
        player_name: effectivePlayerName,
        phone,
        jersey_size: jerseySize,
        preferred_position: position,
      })
      setPhone('')
    } catch (ex) {
      setRegErr(ex instanceof Error ? ex.message : 'Could not complete registration.')
    } finally {
      setRegBusy(false)
    }
  }

  async function handleInvite(e: FormEvent) {
    e.preventDefault()
    if (!event) return
    setInvErr(null)
    setInvBusy(true)
    try {
      const actor = await getLocalUserId(user?.id ?? null)
      await inviteEventOrganizerLocal({
        event_id: event.id,
        host_user_id: actor,
        invitee_name: invName,
        invitee_contact: invContact,
        role: invRole,
        agreed_payout_ngn: Number(invPayout || '0'),
      })
      setInvName('')
      setInvContact('')
      setInvPayout('15000')
      setInviteOpen(false)
    } catch (ex) {
      setInvErr(ex instanceof Error ? ex.message : 'Could not send invite.')
    } finally {
      setInvBusy(false)
    }
  }

  function openOrgDrawer(org: EventOrganizer) {
    if (expandedOrgId === org.id) {
      setExpandedOrgId(null)
      setTransferNotice(null)
      return
    }
    setExpandedOrgId(org.id)
    setBankName(org.bank_name ?? '')
    setBankAcct(org.bank_account_number ?? '')
    setBankAcctName(org.bank_account_name ?? '')
    setPayoutRef(org.payout_reference ?? '')
    setTransferNotice(null)
  }

  async function saveOrgBank(orgId: string) {
    await updateOrganizerBankDetailsLocal({
      organizer_id: orgId,
      bank_name: bankName,
      bank_account_number: bankAcct,
      bank_account_name: bankAcctName,
    })
    setTransferNotice('Bank details saved.')
  }

  async function markOrgPaidManual(org: EventOrganizer) {
    await recordOrganizerPayoutLocal({
      organizer_id: org.id,
      payout_status: 'paid',
      payout_method: 'manual',
      payout_reference: payoutRef || ('MAN-' + Date.now().toString(36).toUpperCase().slice(-5)),
    })
    setTransferNotice('Recorded as paid (manual ref).')
  }

  async function handleAddChecklist(e: FormEvent) {
    e.preventDefault()
    if (!event || !newCheckLabel.trim()) return
    await addChecklistItemLocal({
      event_id: event.id,
      label: newCheckLabel,
      budget_ngn: Number(newCheckBudget || '0'),
    })
    setNewCheckLabel('')
    setNewCheckBudget('')
  }

  return (
    <section className="space-y-4">
      {event.banner_url && (
        <img
          src={event.banner_url}
          alt={event.title + ' banner'}
          data-testid="event-detail-banner"
          className="aspect-[16/9] w-full rounded-2xl object-cover"
        />
      )}

      <div className="flex items-center justify-between gap-2">
        <BackButton to="/events" />
        <div className="flex items-center gap-2">
          <span className={
            'inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider ' +
            (event.status === 'open' && !pool.isFull ? 'bg-ok/15 text-ok' : 'bg-surface-2 text-muted')
          }>
            {pool.isFull && event.status === 'open' ? 'Full' : event.status}
          </span>
          {isHost && !isCancelled && !isArchived && (
            <button
              type="button"
              onClick={() => updateEventLocal(event.id, { status: event.status === 'open' ? 'closed' : 'open' })}
              className="inline-flex min-h-9 items-center rounded-full border border-line bg-surface px-3.5 text-xs font-bold text-muted hover:text-fg"
            >
              {event.status === 'open' ? 'Close reg' : 'Reopen'}
            </button>
          )}
        </div>
      </div>

      {paymentCallbackMsg && (
        <div role="status" data-testid="payment-callback-banner" className="flex items-center justify-between gap-2 rounded-2xl border border-brand/30 bg-brand-soft px-3.5 py-2.5 text-xs font-semibold text-fg">
          <span>{paymentCallbackMsg}</span>
        </div>
      )}

      {isArchived && (
        <div data-testid="event-history-banner" role="status" className="card space-y-1">
          <span className="inline-flex items-center rounded-full bg-surface-2 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-fg">
            Event History · Read-only
          </span>
          <p className="text-sm font-bold text-fg">This event is archived.</p>
          <p className="text-xs text-muted">
            Brackets, rosters, stats, ticket logs and payout records are preserved for reference and cannot be edited.
          </p>
        </div>
      )}

      {isCancelled && (
        <div data-testid="event-cancelled-notice" role="status" className="card space-y-1">
          <span className="inline-flex items-center rounded-full bg-danger/15 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-danger">Cancelled</span>
          <p className="text-sm font-bold text-fg">This event has been cancelled.</p>
          <p className="text-xs text-muted">
            {isOrganizer ? 'It was cancelled manually. You can restore it at any time.' : 'The organizer cancelled this event.'}
          </p>
        </div>
      )}

      {isOrganizer && (
        <div data-testid="organizer-threshold-panel" className="card space-y-3">
          <div>
            <p className="overline">Organizer · Team threshold</p>
            <dl className="mt-1">
              {isHost && (
                <div className="flex items-baseline justify-between gap-3 py-1">
                  <dt className="text-xs font-semibold text-muted">Registered teams</dt>
                  <dd data-testid="registered-team-count" className="text-sm font-bold text-fg tabular-nums">
                    {registeredTeamCount} (minimum {MIN_TEAM_THRESHOLD})
                  </dd>
                </div>
              )}
              <div className="flex items-baseline justify-between gap-3 py-1">
                <dt className="text-xs font-semibold text-muted">Entry-fee target</dt>
                <dd data-testid="entry-fee-target" className="text-right text-sm font-bold text-fg tabular-nums">
                  {formatNaira(ENTRY_FEE_TARGET_NGN)}
                  <span className="block text-[11px] font-semibold text-muted">
                    {formatNaira(TEAM_ENTRY_FEE_NGN)} × {TARGET_TEAM_COUNT} teams · flat per team
                  </span>
                </dd>
              </div>
              {isHost && (
                <div className="flex items-baseline justify-between gap-3 py-1">
                  <dt className="text-xs font-semibold text-muted">Collected entry fees</dt>
                  <dd className="text-sm font-bold text-fg tabular-nums">{formatNaira(pool.collectedNgn)}</dd>
                </div>
              )}
            </dl>
          </div>

          {isHost && !isCancelled && registeredTeamCount < MIN_TEAM_THRESHOLD && (
            <p data-testid="min-team-warning" role="status" className="rounded-xl bg-brand-fill/10 px-3 py-2.5 text-xs font-bold text-brand">
              {MIN_TEAM_WARNING}
            </p>
          )}

          {!isArchived && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                data-testid="edit-rules-button"
                aria-expanded={rulesEditorOpen}
                onClick={() => {
                  if (rulesEditorOpen) { setRulesEditorOpen(false); return }
                  setRulesDraft(competitionRulesToDraft(event.competition_rules))
                  setRulesErrors({})
                  setRulesSaveErr(null)
                  setRulesEditorOpen(true)
                }}
                className="btn-ghost inline-flex items-center rounded-full px-4 text-xs font-bold"
              >
                {rulesEditorOpen ? 'Close rules editor' : 'Edit Rules'}
              </button>
              {isCancelled ? (
                <button
                  type="button"
                  data-testid="restore-event-button"
                  onClick={() => { void updateEventLocal(event.id, { status: 'open' }) }}
                  className="btn-brand inline-flex items-center rounded-full px-4 text-xs font-bold"
                >
                  Restore Event
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="cancel-event-button"
                  onClick={() => setCancelConfirmOpen(true)}
                  className="inline-flex min-h-9 items-center rounded-full bg-surface-2 px-4 text-xs font-bold text-danger"
                >
                  Cancel Event
                </button>
              )}
            </div>
          )}

          {isOrganizer && !isArchived && retention && (!retention.canDelete || isHost) && (
            <div className="space-y-1.5 rounded-xl border border-line bg-surface-2/50 p-3" data-testid="event-retention-panel">
              <button
                type="button"
                data-testid="event-retention-action"
                onClick={() => { setRetentionErr(null); setRetentionAction(retention.canDelete ? 'delete' : 'archive') }}
                className={
                  retention.canDelete
                    ? 'inline-flex min-h-9 items-center rounded-full border border-danger/40 bg-danger/10 px-4 text-xs font-bold text-danger'
                    : 'inline-flex min-h-9 items-center rounded-full bg-[#131313] px-4 text-xs font-bold text-white'
                }
              >
                {retention.canDelete ? 'Delete event' : 'Archive to History'}
              </button>
              <p className="text-[11px] leading-relaxed text-muted" data-testid="event-retention-explanation">
                {retention.canDelete
                  ? 'No paid registrations, issued tickets, or logged games — this draft event can be safely deleted.'
                  : 'This event went through (' + retention.reasons.join(', ') + '). Deletion is blocked to protect records — archive it to History instead.'}
              </p>
            </div>
          )}

          {!isArchived && rulesEditorOpen && rulesDraft && (
            <form
              noValidate
              data-testid="edit-rules-form"
              className="space-y-3"
              onSubmit={async (e) => {
                e.preventDefault()
                const check = validateCompetitionRulesDraft(rulesDraft)
                setRulesErrors(check.errors)
                if (!check.ok || !check.rules) { setRulesSaveErr('Check the competition rules below.'); return }
                try {
                  await updateEventLocal(event.id, { competition_rules: check.rules })
                  setRulesEditorOpen(false)
                  setRulesSaveErr(null)
                } catch (ex) {
                  setRulesSaveErr(ex instanceof Error ? ex.message : 'Could not save the rules.')
                }
              }}
            >
              <CompetitionRulesFields
                value={rulesDraft}
                errors={rulesErrors}
                onChange={(next) => { setRulesDraft(next); if (Object.keys(rulesErrors).length) setRulesErrors({}) }}
              />
              {rulesSaveErr && <p role="alert" className="text-xs font-semibold text-danger">{rulesSaveErr}</p>}
              <button type="submit" className="btn-brand w-full text-xs font-bold">Save rules</button>
            </form>
          )}
        </div>
      )}

      {isOrganizer && cancelConfirmOpen && !isCancelled && !isArchived && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setCancelConfirmOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-event-title"
            data-testid="cancel-event-modal"
            className="card w-full max-w-md space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="cancel-event-title" className="section-title">Cancel this event?</h2>
            <p className="text-sm text-fg">
              This marks the event as cancelled. Nothing is deleted, and you can restore it later with Restore Event.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                data-testid="cancel-event-dismiss"
                onClick={() => setCancelConfirmOpen(false)}
                className="btn-ghost inline-flex min-h-11 items-center rounded-full px-4 text-xs font-bold"
              >
                Keep event
              </button>
              <button
                type="button"
                data-testid="cancel-event-confirm"
                onClick={async () => {
                  await updateEventLocal(event.id, { status: 'cancelled' })
                  setCancelConfirmOpen(false)
                }}
                className="btn-brand inline-flex min-h-11 items-center rounded-full px-4 text-xs font-bold"
              >
                Cancel Event
              </button>
            </div>
          </div>
        </div>
      )}

      {isOrganizer && retentionAction && retention && !isArchived && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => { if (!retentionBusy) setRetentionAction(null) }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="event-retention-modal-title"
            data-testid={retentionAction === 'delete' ? 'delete-event-modal' : 'archive-event-modal'}
            className="card w-full max-w-md space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="event-retention-modal-title" className="section-title">
              {retentionAction === 'delete' ? 'Delete this event?' : 'Archive this event to History?'}
            </h2>
            {retentionAction === 'delete' ? (
              <p className="text-sm text-fg">
                This permanently deletes this empty draft event from this device and Supabase (including its checklist and unpaid registrations). This cannot be undone.
              </p>
            ) : (
              <p className="text-sm text-fg">
                This event went through ({retention.reasons.join(', ')}). It will move to Event History as read-only, keeping brackets, rosters, stats, ticket logs and payouts for audit. Deletion is blocked to protect these records.
              </p>
            )}
            {retentionErr && (
              <p role="alert" data-testid="event-retention-error" className="text-xs font-semibold text-danger">{retentionErr}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                data-testid="event-retention-dismiss"
                disabled={retentionBusy}
                onClick={() => setRetentionAction(null)}
                className="btn-ghost inline-flex min-h-11 items-center rounded-full px-4 text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid={retentionAction === 'delete' ? 'delete-event-confirm' : 'archive-event-confirm'}
                disabled={retentionBusy}
                onClick={async () => {
                  setRetentionBusy(true)
                  setRetentionErr(null)
                  try {
                    if (retentionAction === 'delete') {
                      await deleteEventForActor(event.id, identity)
                      setRetentionAction(null)
                      navigate('/events', { replace: true })
                    } else {
                      await archiveEventForActor(event.id, identity)
                      setRetentionAction(null)
                      setTab('overview')
                    }
                  } catch (ex) {
                    setRetentionErr(ex instanceof Error ? ex.message : 'Could not complete this action.')
                  } finally {
                    setRetentionBusy(false)
                  }
                }}
                className="btn-brand inline-flex min-h-11 items-center rounded-full px-4 text-xs font-bold"
              >
                {retentionBusy ? 'Working…' : retentionAction === 'delete' ? 'Delete event' : 'Archive to History'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Event Hero */}
      <div className="card space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="overline">Event · {event.event_code}</span>
            <h1 className="mt-0.5 text-xl font-extrabold leading-tight tracking-tight text-fg">
              {event.title}
            </h1>
            <p className="mt-1 text-xs text-muted">
              {event.court_name} · {new Date(event.event_date).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-base font-extrabold text-brand tabular-nums">
              {event.registration_fee_ngn > 0 ? formatNaira(event.registration_fee_ngn) : 'Free'}
            </p>
            {isHost && (
              <>
              <p className="text-[11px] font-semibold text-muted tabular-nums">
                {pool.totalRegistered}/{event.max_players} spots
              </p>
              </>
            )}
          </div>
        </div>

        {isHost && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold tabular-nums">
              <span className="text-fg">
                {event.registration_fee_ngn > 0
                  ? formatNaira(pool.collectedNgn) + ' collected'
                  : pool.totalRegistered + ' registered'}
              </span>
              <span className="text-muted">
                {event.registration_fee_ngn > 0
                  ? 'Target ' + formatNaira(pool.targetPoolNgn) + ' (' + pool.paidCount + '/' + pool.totalRegistered + ' paid)'
                  : pool.spotsRemaining + ' spots left'}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-surface-2">
              <div
                className="h-full rounded-full bg-brand-fill transition-all"
                style={{ width: pool.collectionPct + '%' }}
              />
            </div>
          </div>
        )}
      </div>

      {tab === 'overview' && !isArchived && (() => {
        const ticketRemaining = eventTicketStockRemaining(event, eventTickets)
        const totalTicketsLeft = ticketRemaining.SPECTATOR_REG + ticketRemaining.SPECTATOR_VIP + ticketRemaining.SNACK_PACK
        const teamProgress = computeTournamentProgress(event, activeRegs)
        const teamSlotsLeft = Math.max(0, Math.min(TOURNAMENT_TEAM_CAP, teamProgress.maxTeams) - teamProgress.paidTeams)
        async function shareTeamInvite() {
          if (!myTeamInviteToken) return
          const url = buildTeamInviteUrl(myTeamInviteToken)
          try {
            if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
              await navigator.share({ title: 'Join my team on goodStat', url })
              return
            }
            await navigator.clipboard?.writeText(url)
            setInviteNotice('Invite link copied.')
          } catch { setInviteNotice(url) }
        }
        return (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="event-entry-paths">
            <div className="card space-y-2.5" data-testid="entry-card-team">
              <div className="flex items-center justify-between gap-2">
                <p className="overline">Card A · Team Registration</p>
                <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-bold text-brand tabular-nums" data-testid="team-slots-remaining">
                  {teamSlotsLeft} slots left
                </span>
              </div>
              <p className="text-lg font-black tabular-nums text-fg">
                {formatNaira(TEAM_ENTRY_FEE_NGN)} <span className="text-xs font-bold text-muted">flat / team</span>
              </p>
              <p className="text-xs leading-relaxed text-muted">
                One payment per team. Roster {TEAM_MIN_PLAYERS}–{TEAM_MAX_PLAYERS} players; coach counts toward cap. After paying, share your invite link so players join at /events/team-join/:token.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  data-testid="entry-team-register-btn"
                  onClick={() => {
                    setTab('roster')
                    window.setTimeout(() => document.getElementById('team-registration-section')?.scrollIntoView({ behavior: 'smooth' }), 60)
                  }}
                  className="btn-brand min-h-10 flex-1 px-3 text-xs font-black"
                >
                  Register / Pay {formatNaira(TEAM_ENTRY_FEE_NGN)}
                </button>
                <button
                  type="button"
                  data-testid="entry-team-share-invite-btn"
                  disabled={!myTeamInviteToken}
                  onClick={() => void shareTeamInvite()}
                  className="btn-secondary min-h-10 px-3 text-xs font-bold"
                >
                  {myTeamInviteToken ? 'Share Invite Link' : 'Invite after payment'}
                </button>
              </div>
              {inviteNotice && <p role="status" className="break-all text-[11px] font-semibold text-ok" data-testid="team-invite-notice">{inviteNotice}</p>}
            </div>
            <div className="card space-y-2.5" data-testid="entry-card-tickets">
              <div className="flex items-center justify-between gap-2">
                <p className="overline">Card B · Spectator Tickets &amp; Fuel Pack</p>
                <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-bold text-fg tabular-nums" data-testid="ticket-total-remaining">
                  {totalTicketsLeft} left
                </span>
              </div>
              <ul className="grid grid-cols-3 gap-1.5" data-testid="ticket-tier-availability">
                {PURCHASABLE_TICKET_TIERS.map((tier) => (
                  <li key={tier} className="rounded-xl bg-surface-2 px-2 py-1.5 text-[11px] font-bold" data-testid={'tier-availability-' + tier}>
                    <span className="block truncate text-[10px] text-muted">{formatTicketTierLabel(tier)}</span>
                    <span className="block tabular-nums text-fg">{formatNaira(eventTicketTierPrices(event)[tier])}</span>
                    <span className="block text-[10px] font-semibold text-muted tabular-nums">{ticketRemaining[tier]} left</span>
                  </li>
                ))}
              </ul>
              <p className="text-xs leading-relaxed text-muted">
                Instant QR passes for gate check-in. Buy multiple tickets in one order and customize attendee names at checkout.
              </p>
              <button
                type="button"
                data-testid="entry-card-tickets-btn"
                onClick={() => document.getElementById('spectator-ticket-section')?.scrollIntoView({ behavior: 'smooth' })}
                className="btn-strong min-h-10 w-full text-xs"
              >
                Get Spectator Tickets
              </button>
            </div>
          </div>
        )
      })()}

      {canManageRoster && !isArchived && (
        <div className="card">
          <EventBannerField
            value={event.banner_url ?? null}
            showPreview={false}
            userId={uid}
            onChange={async (url) => { await updateEventLocal(event.id, { banner_url: url }) }}
          />
        </div>
      )}

      {/* Inline Pending Co-Organizer Invite for this event */}
      <PendingEventInvitesBanner
        invites={pendingOwnInvites}
        eventsById={eventsById}
        responderUserId={uid}
        compact
      />

      {/* 5-Tab Segmented Control */}
      <div
        role="tablist"
        aria-label="Event sections"
        className="grid grid-cols-5 gap-1 rounded-2xl border border-line bg-surface-2 p-1"
      >
        {([
          ['overview', 'Overview'],
          ['bracket', 'Bracket'],
          ['roster', 'Roster'],
          ['organizers', 'Payouts'],
          ['checklist', 'Prep'],
        ] as [DetailTab, string][]).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            data-testid={'event-tab-' + key}
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={
              'min-h-11 rounded-xl px-1.5 text-xs font-extrabold transition-colors truncate ' +
              (tab === key ? 'bg-brand-fill text-white shadow-sm' : 'text-muted hover:text-fg')
            }
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: OVERVIEW & REGISTER */}
      {tab === 'overview' && (
        <div className="space-y-4">
          {ownReg ? (
            <div
              data-testid="registration-pass-card"
              className="overflow-hidden rounded-2xl border border-brand/35 bg-surface shadow-sm"
            >
              <div className="flex items-center justify-between bg-brand-fill px-4 py-2.5 text-white">
                <span className="text-[11px] font-extrabold uppercase tracking-wider">
                  Player Registration Pass
                </span>
                <span className={
                  'rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ' +
                  (ownReg.payment_status === 'paid' ? 'bg-white text-[#b3261e]' : 'bg-white/20 text-white')
                }>
                  {ownReg.payment_status === 'paid' ? 'Paid ✓' : 'Pending Payment'}
                </span>
              </div>
              <div className="space-y-3 p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted">Registration Number</p>
                    <p data-testid="registration-number" className="mt-0.5 font-mono text-2xl font-extrabold tracking-tight text-fg tabular-nums">
                      {ownReg.registration_number}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted">Jersey · Pos</p>
                    <p className="mt-0.5 text-sm font-extrabold text-fg">
                      Size {ownReg.jersey_size} · #{ownReg.preferred_position}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-line pt-2.5 text-xs">
                  <span className="font-bold text-fg">{ownReg.player_name}</span>
                  <span className="text-muted tabular-nums">
                    {ownReg.amount_ngn > 0 ? formatNaira(ownReg.amount_ngn) : 'Free entry'}
                    {ownReg.payment_reference ? ' · Ref ' + ownReg.payment_reference : ''}
                  </span>
                </div>

                {ownReg.payment_status === 'pending' && ownReg.amount_ngn > 0 && (
                  <div className="space-y-2 rounded-xl border border-line bg-surface-2/60 p-3">
                    {event.bank_account_info && (
                      <p className="text-xs text-fg">
                        <span className="font-bold">Transfer to:</span> {event.bank_account_info}
                      </p>
                    )}
                    <button
                      type="button"
                      disabled={paystackBusy}
                      onClick={() => {
                        setPaystackBusy(true)
                        setPaystackNote(null)
                        void startEventTicketCheckout(session?.access_token ?? null, {
                          eventId: event.id,
                          ticketType: 'TEAM',
                          attendeeName: ownReg.player_name,
                          registrationId: ownReg.id,
                          callbackUrl: window.location.origin + '/events/' + event.id + '?payment=callback',
                        }).then((res) => {
                          setPaystackBusy(false)
                          if (res.ok && res.authorizationUrl) {
                            window.location.assign(res.authorizationUrl)
                            return
                          }
                          setPaystackNote(res.error ?? 'Could not start Paystack checkout.')
                        })
                      }}
                      className="btn min-h-10 w-full text-xs"
                    >
                      {paystackBusy ? 'Opening Paystack…' : 'Pay ' + formatNaira(ownReg.amount_ngn) + ' with Paystack'}
                    </button>
                    {paystackNote && (
                      <p className="text-[11px] leading-relaxed text-muted">{paystackNote}</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          ) : event.status === 'open' && !pool.isFull && !isArchived ? (
            <form onSubmit={handleRegister} data-testid="player-register-form" className="card space-y-3.5">
              <div>
                <h2 className="section-title">Register for this Event</h2>
                <p className="mt-0.5 text-xs text-muted">
                  Get your official registration number instantly and lock your jersey size.
                </p>
                {(prefill.homeCourt || prefill.jerseyNumber != null) && (
                  <p className="mt-1 text-xs font-semibold text-muted" data-testid="registration-prefill-hint">
                    {[prefill.homeCourt, prefill.jerseyNumber != null ? 'Jersey #' + prefill.jerseyNumber : null].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>

              <label className="block text-xs font-semibold text-muted">
                Player name
                <input
                  className="input mt-1 min-h-11 text-sm font-normal"
                  placeholder="Your full name or court name"
                  value={effectivePlayerName}
                  onChange={(e) => { setPlayerNameTouched(true); setPlayerName(e.target.value) }}
                  required
                />
              </label>

              <label className="block text-xs font-semibold text-muted">
                Phone / WhatsApp (optional)
                <input
                  className="input mt-1 min-h-11 text-sm font-normal"
                  placeholder="e.g. 0803 123 4567"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </label>

              <div>
                <span className="block text-xs font-semibold text-muted">Jersey size</span>
                <div className="mt-1.5 grid grid-cols-5 gap-1.5">
                  {JERSEY_SIZES.map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setJerseySize(sz)}
                      className={
                        'min-h-10 rounded-xl text-xs font-extrabold transition-colors ' +
                        (jerseySize === sz
                          ? 'bg-brand-fill text-white'
                          : 'border border-line bg-surface-2 text-fg')
                      }
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-xs font-semibold text-muted">Preferred position</span>
                <div className="mt-1.5 grid grid-cols-5 gap-1">
                  {POSITIONS.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() => { setPositionTouched(true); setPosition(p.value) }}
                      className={
                        'min-h-10 rounded-xl px-1 text-[11px] font-bold transition-colors ' +
                        (position === p.value
                          ? 'bg-brand-fill text-white'
                          : 'border border-line bg-surface-2 text-fg')
                      }
                    >
                      {p.value}
                    </button>
                  ))}
                </div>
              </div>

              {regErr && <p className="text-xs font-semibold text-danger">{regErr}</p>}

              <button type="submit" disabled={regBusy} className="btn min-h-12 w-full text-sm">
                {regBusy
                  ? 'Registering…'
                  : event.registration_fee_ngn > 0
                    ? 'Register & Get Pass (' + formatNaira(event.registration_fee_ngn) + ')'
                    : 'Register Free & Get Pass'}
              </button>
            </form>
          ) : (
            <div className="card py-5 text-center">
              <p className="text-sm font-bold text-fg">
                {isArchived
                  ? 'Event completed — registration is closed'
                  : pool.isFull ? 'All ' + event.max_players + ' spots are filled' : 'Registration is currently closed'}
              </p>
            </div>
          )}

          <details className="card space-y-2 !p-3.5" data-testid="event-rules-accordion">
            <summary className="flex cursor-pointer flex-wrap items-center gap-1.5 text-xs font-extrabold text-fg">
              <span>Rules, prizes, roster &amp; schedule</span>
              <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-bold text-muted">Prize pool {event.competition_rules?.prize_percent ?? 50}%</span>
              <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-bold text-muted">{TEAM_MIN_PLAYERS}–{TEAM_MAX_PLAYERS} players</span>
              <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-bold text-muted">Coach counts toward cap</span>
              <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-bold text-muted">
                {new Date(event.event_date).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
              </span>
            </summary>
            <div className="mt-3">
              <CompetitionRulesBlock rules={event.competition_rules} collectedEntryFeesNgn={isHost ? pool.collectedNgn : 0} showPaymentFigures={isHost} />
            </div>
          </details>

          {/* Pool & Prep live cleanly under their Payouts & Prep tabs; only keep jersey notes on Overview when present */}
          {event.jersey_notes && (
            <div className="card space-y-1.5">
              <p className="overline">Jerseys &amp; Gear</p>
              <p className="type-body text-fg">{event.jersey_notes}</p>
            </div>
          )}
          <EventTicketsSection
            event={event}
            registrations={activeRegs}
            tickets={eventTickets}
            matches={bracketMatches}
            staff={eventStaff}
            ownTickets={ownTickets}
            ownRegistrationId={ownReg?.id ?? null}
            defaultAttendeeName={effectivePlayerName}
            userEmail={user?.email ?? null}
            actorUserId={uid ?? 'local'}
            isHost={isHost}
            canAccessScanner={canAccessScanner}
            readOnly={isArchived}
          />
        </div>
      )}

      {/* TAB 2: 16-TEAM BRACKET */}
      {tab === 'bracket' && (
        <EventBracketTab
          event={event}
          matches={bracketMatches}
          paidTeamCount={isHost ? pool.paidCount : undefined}
          canManageBracket={canManageRoster && !isArchived}
          canOfficialize={canOfficializeBracket && !isArchived}
          actorUserId={uid ?? 'local'}
        />
      )}

      {/* TAB 3: ROSTER */}
      {tab === 'roster' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {([
                ['all', isHost ? 'All (' + activeRegs.length + ')' : 'All'],
                ['paid', isHost ? 'Paid (' + pool.paidCount + ')' : 'Paid'],
                ['pending', isHost ? 'Pending (' + pool.pendingCount + ')' : 'Pending'],
              ] as [RosterFilter, string][]).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setRosterFilter(val)}
                  className={
                    'min-h-8 rounded-full px-2.5 text-[11px] font-bold transition-colors ' +
                    (rosterFilter === val ? 'bg-brand-fill text-white' : 'border border-line bg-surface text-muted')
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {!canManageRoster && (
            <p className="text-xs text-muted">
              Full player roster is visible to the event host and accepted co-organizers.
            </p>
          )}

          {visibleRoster.length === 0 ? (
            <div className="card py-6 text-center text-xs text-muted">No registrations match this filter.</div>
          ) : (
            <ul className="space-y-2.5">
              {visibleRoster.map((reg) => {
                const isPaying = payingRegId === reg.id
                return (
                  <li key={reg.id} className="card space-y-2.5 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-extrabold text-brand tabular-nums">
                            {reg.registration_number}
                          </span>
                          <span className={
                            'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ' +
                            (reg.payment_status === 'paid'
                              ? 'bg-ok/15 text-ok'
                              : reg.payment_status === 'refunded'
                                ? 'bg-surface-2 text-muted'
                                : 'bg-warn/15 text-warn')
                          }>
                            {reg.payment_status}
                          </span>
                        </div>
                        <p className="mt-1 text-sm font-bold text-fg truncate">{reg.player_name}</p>
                        <p className="text-[11px] text-muted">
                          Size {reg.jersey_size} · Pos {reg.preferred_position}
                          {reg.phone ? ' · ' + reg.phone : ''}
                          {reg.payment_reference ? ' · Ref ' + reg.payment_reference : ''}
                        </p>
                      </div>
                      <span className="shrink-0 text-xs font-extrabold text-fg tabular-nums">
                        {reg.amount_ngn > 0 ? formatNaira(reg.amount_ngn) : 'Free'}
                      </span>
                    </div>

                    {canManageRoster && !isArchived && reg.payment_status === 'pending' && (
                      isPaying ? (
                        <div className="flex items-center gap-2">
                          <input
                            className="input min-h-9 flex-1 text-xs"
                            placeholder="Optional payment ref (e.g. GTB-042)"
                            value={payRegRef}
                            onChange={(e) => setPayRegRef(e.target.value)}
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              await updateRegistrationPaymentLocal({
                                registration_id: reg.id,
                                payment_status: 'paid',
                                payment_method: 'manual',
                                payment_reference: payRegRef,
                                actorUserId: uid,
                                actorEmail: user?.email ?? null,
                                actorHandle: profile?.handle ?? null,
                                auditNote: 'Host marked team registration paid',
                              })
                              if (!eventTickets.some((t) => !t.deleted_at && t.registration_id === reg.id && t.ticket_type === 'TEAM')) {
                                await issueEventTicketLocal({
                                  event_id: event.id,
                                  user_id: reg.user_id,
                                  registration_id: reg.id,
                                  attendee_name: reg.player_name,
                                  ticket_type: 'TEAM',
                                  amount_ngn: reg.amount_ngn,
                                  payment_method: 'manual',
                                  payment_reference: payRegRef || reg.registration_number,
                                  issuance_source: 'host_manual_override',
                                  issued_by: uid,
                                  audit_note: 'Host marked team registration paid',
                                  actorEmail: user?.email ?? null,
                                  actorHandle: profile?.handle ?? null,
                                })
                              }
                              setPayingRegId(null)
                              setPayRegRef('')
                            }}
                            className="inline-flex min-h-9 shrink-0 items-center rounded-xl bg-brand-fill px-3 text-xs font-bold text-white"
                          >
                            Confirm
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => { setPayingRegId(reg.id); setPayRegRef('') }}
                          className="btn-secondary min-h-9 w-full text-xs"
                        >
                          Mark Paid
                        </button>
                      )
                    )}

                    {canManageRoster && !isArchived && reg.payment_status === 'paid' && reg.amount_ngn > 0 && (
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => updateRegistrationPaymentLocal({ registration_id: reg.id, payment_status: 'refunded', actorUserId: uid, actorEmail: user?.email ?? null, actorHandle: profile?.handle ?? null, auditNote: 'Host marked refunded' })}
                          className="text-[11px] font-semibold text-muted hover:text-danger"
                        >
                          Mark refunded
                        </button>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}

          <div className="pt-2" id="team-registration-section">
            <EventTeamRegistrationsSection
              eventId={event.id}
              eventDate={event.event_date}
              eventStatus={event.status}
              defaultEntryFeeNgn={event.registration_fee_ngn}
              currentUserId={uid}
              canManageEvent={canManageRoster && !isArchived}
              readOnly={isArchived}
            />
          </div>
        </div>
      )}

      {/* TAB 3: CO-ORGANIZERS & PAYOUT LEDGER */}
      {tab === 'organizers' && (
        <div className="space-y-4">
          {/* Net Pool & Payout Summary */}
          <div className="card space-y-2.5" data-testid="payout-summary-card">
            <div className="flex items-center justify-between">
              <h2 className="section-title">Payout Ledger</h2>
              <span className="text-[11px] font-bold text-muted tabular-nums">
                {activeOrgs.filter((o) => o.invite_status === 'accepted').length} accepted
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              {isHost && (
                <div className="rounded-xl bg-surface-2 p-2.5">
                  <p className="text-[10px] font-bold uppercase text-muted">Collected</p>
                  <p className="mt-0.5 text-xs font-extrabold text-fg tabular-nums">{formatNaira(pool.collectedNgn)}</p>
                </div>
              )}
              <div className="rounded-xl bg-surface-2 p-2.5">
                <p className="text-[10px] font-bold uppercase text-muted">Org Payouts</p>
                <p className="mt-0.5 text-xs font-extrabold text-fg tabular-nums">{formatNaira(pool.agreedPayoutsNgn)}</p>
                <p className="text-[10px] text-muted tabular-nums">{formatNaira(pool.paidPayoutsNgn)} paid</p>
              </div>
              {isHost && (
                <div className="rounded-xl bg-surface-2 p-2.5">
                  <p className="text-[10px] font-bold uppercase text-muted">Net Pool</p>
                  <p className={'mt-0.5 text-xs font-extrabold tabular-nums ' + (pool.netPoolNgn >= 0 ? 'text-ok' : 'text-danger')}>
                    {formatNaira(pool.netPoolNgn)}
                  </p>
                  <p className="text-[10px] text-muted">after prep</p>
                </div>
              )}
            </div>
          </div>

          {isHost && (
            <div className="space-y-3">
              <button
                type="button"
                data-testid="toggle-invite-organizer"
                onClick={() => setInviteOpen((v) => !v)}
                className="inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-brand-fill px-4 text-xs font-extrabold text-white transition-colors hover:bg-brand-hover"
              >
                {inviteOpen ? 'Close Invite Form' : '+ Invite Co-Organizer'}
              </button>

              {inviteOpen && !isArchived && (
                <form onSubmit={handleInvite} data-testid="invite-organizer-form" className="card space-y-3">
                  <h3 className="text-sm font-extrabold text-fg">Invite a Co-Organizer</h3>
                  <label className="block text-xs font-semibold text-muted">
                    Name
                    <input
                      className="input mt-1 min-h-10 text-sm font-normal"
                      placeholder="e.g. Tunde Balogun"
                      value={invName}
                      onChange={(e) => setInvName(e.target.value)}
                      required
                    />
                  </label>
                  <label className="block text-xs font-semibold text-muted">
                    Email or @handle
                    <input
                      className="input mt-1 min-h-10 text-sm font-normal"
                      placeholder="e.g. tunde@court.ng or @tunde"
                      value={invContact}
                      onChange={(e) => setInvContact(e.target.value)}
                      required
                    />
                  </label>
                  <div>
                    <span className="block text-xs font-semibold text-muted">Role</span>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {ORGANIZER_ROLE_SUGGESTIONS.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setInvRole(r)}
                          className={
                            'rounded-full px-2.5 py-1 text-[11px] font-bold ' +
                            (invRole === r ? 'bg-brand-fill text-white' : 'border border-line bg-surface-2 text-muted')
                          }
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                    <input
                      className="input mt-2 min-h-10 text-sm font-normal"
                      value={invRole}
                      onChange={(e) => setInvRole(e.target.value)}
                      aria-label="Co-organizer role"
                      required
                    />
                  </div>
                  <label className="block text-xs font-semibold text-muted">
                    Agreed payout (₦ NGN)
                    <input
                      type="number"
                      min={0}
                      step={500}
                      className="input mt-1 min-h-10 text-sm font-normal tabular-nums"
                      value={invPayout}
                      onChange={(e) => setInvPayout(e.target.value)}
                    />
                  </label>
                  {invErr && <p className="text-xs font-semibold text-danger">{invErr}</p>}
                  <button type="submit" disabled={invBusy} className="btn min-h-11 w-full text-xs">
                    {invBusy ? 'Sending Invite…' : 'Send Co-Organizer Invite'}
                  </button>
                </form>
              )}
            </div>
          )}

          {activeOrgs.length === 0 ? (
            <div className="card py-6 text-center text-xs text-muted">
              No co-organizers invited yet. Invite court coordinators, stat keepers, or refs so they can accept and get paid in-app.
            </div>
          ) : (
            <ul className="space-y-3">
              {activeOrgs.map((org) => {
                const isOwnOrg = matchesOrganizerInvite(org, identity)
                const isExpanded = expandedOrgId === org.id
                const canEditBank = !isArchived && (isHost || (isOwnOrg && org.invite_status === 'accepted'))
                return (
                  <li key={org.id} data-testid={'organizer-row-' + org.id} className="card space-y-2.5 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-extrabold text-fg truncate">{org.invitee_name}</span>
                          <span className={
                            'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ' +
                            (org.invite_status === 'accepted'
                              ? 'bg-ok/15 text-ok'
                              : org.invite_status === 'declined'
                                ? 'bg-danger/15 text-danger'
                                : 'bg-warn/15 text-warn')
                          }>
                            {org.invite_status}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-muted truncate">
                          {org.role} · {org.invitee_contact}
                        </p>
                        {org.invite_status === 'declined' && org.decline_note && (
                          <p className="mt-1 text-[11px] italic text-muted">“{org.decline_note}”</p>
                        )}
                      </div>

                      <div className="shrink-0 text-right">
                        <p className="text-sm font-extrabold text-fg tabular-nums">
                          {formatNaira(org.agreed_payout_ngn)}
                        </p>
                        {org.invite_status === 'accepted' && (
                          <span className={
                            'mt-0.5 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ' +
                            (org.payout_status === 'paid'
                              ? 'bg-ok/15 text-ok'
                              : org.payout_status === 'processing'
                                ? 'bg-warn/15 text-warn'
                                : 'bg-surface-2 text-muted')
                          }>
                            {org.payout_status}
                          </span>
                        )}
                      </div>
                    </div>

                    {org.payout_status === 'paid' && (
                      <p className="text-[11px] font-semibold text-ok">
                        {org.payout_method === 'paystack'
                          ? 'Paid via Paystack transfer'
                          : 'Marked paid (manual ref' + (org.payout_reference ? ': ' + org.payout_reference : '') + ')'}
                      </p>
                    )}

                    {org.bank_name && org.bank_account_number && (
                      <p className="text-[11px] text-muted">
                        Bank: {org.bank_name} · {org.bank_account_number}
                        {org.bank_account_name ? ' (' + org.bank_account_name + ')' : ''}
                      </p>
                    )}

                    <div className="flex items-center justify-between gap-2 pt-1">
                      {canEditBank && org.invite_status === 'accepted' && (
                        <button
                          type="button"
                          onClick={() => openOrgDrawer(org)}
                          className="inline-flex min-h-9 flex-1 items-center justify-center rounded-xl border border-line bg-surface-2 px-3 text-xs font-bold text-fg transition-colors hover:bg-surface"
                        >
                          {isExpanded ? 'Hide Payout / Bank' : (isHost ? 'Pay Organizer / Bank' : 'Edit Bank Details')}
                        </button>
                      )}
                      {isHost && !isArchived && (
                        <button
                          type="button"
                          onClick={() => removeEventOrganizerLocal(org.id)}
                          className="min-h-9 rounded-xl px-2.5 text-[11px] font-semibold text-muted hover:text-danger"
                        >
                          Remove
                        </button>
                      )}
                    </div>

                    {isExpanded && (
                      <div className="space-y-2.5 rounded-xl border border-line bg-surface-2/60 p-3">
                        <p className="text-[11px] font-extrabold uppercase tracking-wider text-muted">
                          Bank Details
                        </p>
                        <input
                          className="input min-h-9 text-xs"
                          placeholder="Bank name (e.g. GTBank, OPay, Kuda)"
                          value={bankName}
                          onChange={(e) => setBankName(e.target.value)}
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            className="input min-h-9 text-xs tabular-nums"
                            placeholder="Account number"
                            value={bankAcct}
                            onChange={(e) => setBankAcct(e.target.value)}
                          />
                          <input
                            className="input min-h-9 text-xs"
                            placeholder="Account name"
                            value={bankAcctName}
                            onChange={(e) => setBankAcctName(e.target.value)}
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => saveOrgBank(org.id)}
                          className="btn-secondary min-h-9 w-full text-xs"
                        >
                          Save Bank Details
                        </button>

                        {isHost && !isArchived && org.payout_status !== 'paid' && (
                          <div className="space-y-2 border-t border-line pt-2.5">
                            <p className="text-[11px] font-extrabold uppercase tracking-wider text-muted">
                              Send Payout ({formatNaira(org.agreed_payout_ngn)})
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                const intent = initiateOrganizerPaystackTransfer({
                                  organizerName: org.invitee_name,
                                  amountNgn: org.agreed_payout_ngn,
                                  bankName: bankName || org.bank_name,
                                  bankAccountNumber: bankAcct || org.bank_account_number,
                                })
                                setTransferNotice(intent.message)
                                if (!payoutRef) setPayoutRef(intent.reference)
                              }}
                              className="btn-secondary min-h-9 w-full text-xs"
                            >
                              Paystack Transfer (Setup Info)
                            </button>
                            <div className="flex items-center gap-2">
                              <input
                                className="input min-h-9 flex-1 text-xs"
                                placeholder="Transfer ref (e.g. TRF-8841)"
                                value={payoutRef}
                                onChange={(e) => setPayoutRef(e.target.value)}
                              />
                              <button
                                type="button"
                                onClick={() => markOrgPaidManual(org)}
                                className="inline-flex min-h-9 shrink-0 items-center rounded-xl bg-brand-fill px-3 text-xs font-extrabold text-white"
                              >
                                Mark Paid
                              </button>
                            </div>
                          </div>
                        )}

                        {transferNotice && (
                          <p className="text-[11px] leading-relaxed text-muted">{transferNotice}</p>
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      {/* TAB 4: PREPARATION CHECKLIST */}
      {tab === 'checklist' && (
        <div className="space-y-3.5">
          <div className="card space-y-2">
            <div className="flex items-center justify-between">
              <h2 className="section-title">Preparation Checklist</h2>
              <span className="text-xs font-extrabold text-brand tabular-nums">
                {pool.checklistCompletedCount}/{pool.checklistTotalCount} done
              </span>
            </div>
            <p className="text-xs text-muted tabular-nums">
              Planned logistics: <span className="font-bold text-fg">{formatNaira(pool.checklistBudgetNgn)}</span>
              {isHost && <>{' · '}Collected: <span className="font-bold text-fg">{formatNaira(pool.collectedNgn)}</span></>}
            </p>
            {isHost && pool.checklistBudgetNgn > 0 && pool.collectedNgn >= pool.checklistBudgetNgn && (
              <p className="rounded-lg bg-ok/15 px-2.5 py-1.5 text-xs font-bold text-ok">
                Collected fees cover the planned jersey &amp; court budget!
              </p>
            )}
          </div>

          <ul className="space-y-2">
            {activeChecklist.map((item) => {
              const isEditing = editingBudgetId === item.id
              return (
                <li key={item.id} className="card flex items-center justify-between gap-2 p-3">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={item.completed}
                      disabled={!isHost || isArchived}
                      onChange={() => toggleChecklistItemLocal(item.id)}
                      className="h-5 w-5 shrink-0 accent-[var(--brand-fill)]"
                    />
                    <span className={'truncate text-sm font-semibold ' + (item.completed ? 'text-muted line-through' : 'text-fg')}>
                      {item.label}
                    </span>
                  </label>

                  {isEditing && isHost && !isArchived ? (
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        step={500}
                        className="input h-8 w-20 px-2 text-xs tabular-nums"
                        value={editingBudgetVal}
                        onChange={(e) => setEditingBudgetVal(e.target.value)}
                        aria-label={'Budget for ' + item.label}
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          await updateChecklistItemBudgetLocal(item.id, Number(editingBudgetVal || '0'))
                          setEditingBudgetId(null)
                        }}
                        className="rounded-lg bg-brand-fill px-2 py-1 text-[11px] font-bold text-white"
                      >
                        Save
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={!isHost || isArchived}
                      onClick={() => { setEditingBudgetId(item.id); setEditingBudgetVal(String(item.budget_ngn)) }}
                      className="shrink-0 rounded-lg bg-surface-2 px-2 py-1 text-xs font-bold text-muted hover:text-fg tabular-nums"
                    >
                      {item.budget_ngn > 0 ? formatNaira(item.budget_ngn) : (isHost ? '+ ₦ budget' : '—')}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>

          {isHost && !isArchived && (
            <form onSubmit={handleAddChecklist} className="card flex items-center gap-2 p-3">
              <input
                className="input min-h-10 flex-1 text-xs"
                placeholder="Add item (e.g. Photographer, Trophy)"
                value={newCheckLabel}
                onChange={(e) => setNewCheckLabel(e.target.value)}
              />
              <input
                type="number"
                min={0}
                step={500}
                className="input min-h-10 w-20 text-xs tabular-nums"
                placeholder="₦"
                value={newCheckBudget}
                onChange={(e) => setNewCheckBudget(e.target.value)}
              />
              <button
                type="submit"
                className="inline-flex min-h-10 shrink-0 items-center rounded-xl bg-brand-fill px-3 text-xs font-extrabold text-white"
              >
                Add
              </button>
            </form>
          )}
        </div>
      )}
    </section>
  )
}
