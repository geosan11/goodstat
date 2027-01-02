import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { CompetitionRulesBlock } from '../components/CompetitionRulesBlock'
import { CompetitionRulesFields } from '../components/CompetitionRulesFields'
import { EventBannerField } from '../components/EventBannerField'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  addChecklistItemLocal,
  db,
  getLocalUserId,
  inviteEventOrganizerLocal,
  recordOrganizerPayoutLocal,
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
import { EventTicketsSection, EventHostToolsSection, TicketPasses } from '../components/EventTicketsSection'
import { EventTeamRegistrationsSection } from '../components/EventTeamRegistrationsSection'
import {
  computeTournamentProgress,
  eventPrizePercent,
  eventRosterRange,
  eventTeamSlots,
  matchesEventStaff,
} from '../lib/tickets'
import {
  computeEventPool,
  formatNaira,
  initiateOrganizerPaystackTransfer,
  startEventTicketCheckout,
  matchesOrganizerInvite,
  ORGANIZER_ROLE_SUGGESTIONS,
} from '../lib/events'
import type { EventOrganizer } from '../lib/types'
import {
  MIN_TEAM_THRESHOLD,
  MIN_TEAM_WARNING,
  competitionRulesToDraft,
  validateCompetitionRulesDraft,
  type CompetitionRulesDraft,
  type CompetitionRulesErrors,
} from '../lib/competitionRules'

type DetailTab = 'main' | 'bracket' | 'roster' | 'organizers' | 'checklist'
type RosterFilter = 'all' | 'paid' | 'pending'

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

  const [tab, setTab] = useState<DetailTab>('main')
  const [mode, setMode] = useState<'play' | 'watch' | null>(null)
  const [rosterFilter, setRosterFilter] = useState<RosterFilter>('all')
  const [hasMyTeamRegistration, setHasMyTeamRegistration] = useState(false)
  const [modeDefaulted, setModeDefaulted] = useState(false)
  const [joinTeamOpen, setJoinTeamOpen] = useState(false)
  const [joinTeamInput, setJoinTeamInput] = useState('')
  const [joinTeamErr, setJoinTeamErr] = useState<string | null>(null)
  const [paystackNote, setPaystackNote] = useState<string | null>(null)
  const [paystackBusy, setPaystackBusy] = useState(false)
  const [paymentCallbackMsg, setPaymentCallbackMsg] = useState<string | null>(null)

  const [pendingReference, setPendingReference] = useState<string | null>(null)

  // Capture reference from Paystack callback URL.
  useEffect(() => {
    if (searchParams.get('payment') !== 'callback') return
    const ref = searchParams.get('reference') || searchParams.get('trxref')
    if (ref) {
      setPendingReference(ref)
      const next = new URLSearchParams(searchParams)
      next.delete('payment')
      next.delete('plan')
      next.delete('reference')
      next.delete('trxref')
      setSearchParams(next, { replace: true })
    }
  }, [searchParams, setSearchParams])

  // Verify the retained reference server-side (covers missed webhooks).
  useEffect(() => {
    if (!pendingReference || !user) return
    setPaymentCallbackMsg('Confirming your payment with Paystack…')
    let alive = true
    void (async () => {
      const res = await verifyPaystackPayment(session?.access_token ?? null, pendingReference)
      if (!alive) return
      setPendingReference(null)
      if (!res.ok) {
        setPaymentCallbackMsg(res.error ?? 'Could not verify your payment yet. If you were charged, keep reference ' + pendingReference + ' and tap Sync.')
      } else if (res.paid === false) {
        setPaymentCallbackMsg('Paystack has not confirmed this payment yet. If you completed payment, your pass will update shortly.')
      } else if (res.reason === 'amount_mismatch' || res.reason === 'unsupported_currency' || res.reason === 'not_settled') {
        setPaymentCallbackMsg('Paystack flagged this payment for review. Contact the organizer with reference ' + pendingReference + '.')
      } else if (res.reason === 'already_paid') {
        setPaymentCallbackMsg('This registration is already marked paid.')
      } else if (res.reason === 'division_full') {
        setPaymentCallbackMsg('Payment received, but this division filled up — contact the organizer for a refund.')
      } else if (res.updated || res.duplicate) {
        setPaymentCallbackMsg('Payment confirmed — your pass and registration are updated.')
      } else {
        setPaymentCallbackMsg('Payment received — your pass will update shortly.')
      }
      if (user) {
        try {
          await syncNow(undefined, { userId: user.id })
        } catch { /* retry on next focus */ }
      }
    })()
    return () => { alive = false }
  }, [pendingReference, user, session])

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
  const effectivePlayerName = suggestedPlayerName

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
    if (!uid || !isSupabaseConfigured) { setMyTeamInviteToken(null); setHasMyTeamRegistration(false); return }
    void fetchMyEventTeamRegistrations(eventId ?? '')
      .then((rows) => {
        if (!alive) return
        setHasMyTeamRegistration(rows.length > 0)
        const paid = rows.find((r) => r.payment_status === 'paid' && r.invite_token && r.is_delegate)
          ?? rows.find((r) => r.payment_status === 'paid' && r.invite_token)
        setMyTeamInviteToken(paid?.invite_token ?? null)
      })
      .catch(() => { /* offline */ })
    return () => { alive = false }
  }, [eventId, uid])

  // One-time default mode: host or has team registration → play; else ownTickets > 0 → watch; else play.
  // Wait until registrations fetch has resolved before applying.
  useEffect(() => {
    if (modeDefaulted || !event || !user) return
    const isHost = event.host_user_id === user.id
    const hasOwnTickets = ownTickets.length > 0
    if (isHost || hasMyTeamRegistration) setMode('play')
    else if (hasOwnTickets) setMode('watch')
    else setMode('play')
    setModeDefaulted(true)
  }, [event, user, ownTickets, hasMyTeamRegistration, modeDefaulted])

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

  const range = eventRosterRange(event)
  const prizePercent = eventPrizePercent(event)
  const teamProgress = computeTournamentProgress(event, activeRegs)
  const hasDraw = bracketMatches.some((m) => !m.deleted_at)
  const hasTeams = activeRegs.length > 0 || hasMyTeamRegistration
  const canRegisterTeam = !isArchived && !isCancelled && event.status === 'open' && teamProgress.paidTeams < teamProgress.maxTeams

  const tabs: [DetailTab, string][] = []
  if (hasDraw) tabs.push(['bracket', 'Bracket'])
  if (hasTeams || canRegisterTeam) tabs.push(['roster', hasTeams ? 'Teams Entered' : 'Register'])
  if (isOrganizer) tabs.push(['organizers', 'Payouts'])
  if (!isArchived && (isOrganizer || Boolean(ownReg) || hasMyTeamRegistration)) tabs.push(['checklist', 'Prep'])
  // Team registration can be opened from the Play button even before the first team exists.
  const rosterRequested = tab === 'roster' && (hasTeams || canRegisterTeam)
  const currentTab: DetailTab = tabs.some(([key]) => key === tab) || rosterRequested ? tab : 'main'

  async function shareInviteForMe() {
    if (!myTeamInviteToken) return
    const url = buildTeamInviteUrl(myTeamInviteToken)
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title: 'Join my team on goodStat', url })
        return
      }
      await navigator.clipboard?.writeText(url)
      setInviteNotice('Invite link copied.')
    } catch {
      setInviteNotice(url)
    }
  }

  function handleJoinTeam(e: FormEvent) {
    e.preventDefault()
    const raw = joinTeamInput.trim()
    if (!raw) {
      setJoinTeamErr('Paste your team invite link or invite code.')
      return
    }
    const token = raw.includes('/events/team-join/')
      ? raw.split('/events/team-join/')[1]?.split(/[?#]/)[0]
      : raw
    if (!token || token.length < 6) {
      setJoinTeamErr('That invite link looks incomplete. Ask your captain to resend it.')
      return
    }
    setJoinTeamErr(null)
    navigate('/events/team-join/' + encodeURIComponent(token))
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

      <BackButton to="/events" />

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


      <PendingEventInvitesBanner
        invites={pendingOwnInvites}
        eventsById={eventsById}
        responderUserId={uid}
        compact
      />

      {/* Compact Event Hero */}
      <div className="card space-y-3" data-testid="event-hero">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="type-title text-fg">{event.title}</h1>
            <p className="mt-1 text-sm font-semibold text-fg">
              {new Date(event.event_date).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
            </p>
            <p className="text-xs text-muted">{event.court_name}</p>
          </div>
        </div>
        {!isArchived && (
          <div role="tablist" aria-label="Event mode" className="grid grid-cols-2 gap-1 rounded-2xl border border-line bg-surface-2 p-1" data-testid="event-mode-toggle">
            {(['play', 'watch'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                data-testid={'event-mode-' + m}
                onClick={() => setMode(m)}
                className={
                  'min-h-11 rounded-xl text-sm font-extrabold transition-colors ' +
                  (mode === m ? 'bg-[#131313] text-white shadow-sm' : 'text-muted hover:text-fg')
                }
              >
                {m === 'play' ? 'Play' : 'Watch'}
              </button>
            ))}
          </div>
        )}
      </div>

      {ownTickets.length > 0 && (
        <TicketPasses
          event={event}
          ownTickets={ownTickets}
          viewerUserId={session?.user?.id ?? null}
        />
      )}

        <div className="space-y-4">
          {mode !== null && mode === 'play' && (
            <div className="card space-y-3" data-testid="event-play-panel">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="type-section text-fg">Team Entry</h2>
                  <p className="mt-0.5 text-[11px] text-muted">One payment per team</p>
                </div>
                {isHost && (
                  <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-[11px] font-bold text-brand tabular-nums">
                    {Math.max(0, teamProgress.maxTeams - teamProgress.paidTeams)} spots left
                  </span>
                )}
              </div>
              <p className="type-title text-fg tabular-nums">
                {event.registration_fee_ngn != null && event.registration_fee_ngn > 0
                  ? formatNaira(event.registration_fee_ngn)
                  : event.registration_fee_ngn === 0
                    ? 'Free'
                    : 'Fee not set'}
                <span className="ml-1 text-xs font-bold text-muted">/ team</span>
              </p>
              <p className="text-xs leading-relaxed text-muted">
                Roster {range.min}–{range.max} players · coach counts toward cap · {eventTeamSlots(event)} team slots.
              </p>
              {!isArchived && !canRegisterTeam && (
                <p className="text-xs font-semibold text-muted" data-testid="team-entry-closed-reason">
                  {isCancelled
                    ? 'This event was cancelled.'
                    : event.status !== 'open'
                      ? 'Team registration is closed for this event.'
                      : 'All team spots are filled.'}
                </p>
              )}
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  data-testid="entry-team-register-btn"
                  disabled={!canRegisterTeam}
                  onClick={() => {
                    setTab('roster')
                    window.setTimeout(() => document.getElementById('team-registration-section')?.scrollIntoView({ behavior: 'smooth' }), 60)
                  }}
                  className="btn-primary min-h-12 w-full text-sm"
                >
                  {event.registration_fee_ngn != null && event.registration_fee_ngn > 0
                    ? 'Register Team · ' + formatNaira(event.registration_fee_ngn)
                    : 'Register Team'}
                </button>
                {!isArchived && (
                  <button
                    type="button"
                    data-testid="entry-team-join-btn"
                    onClick={() => { setJoinTeamErr(null); setJoinTeamOpen((v) => !v) }}
                    className="btn-secondary min-h-11 w-full text-sm"
                  >
                    {joinTeamOpen ? 'Close Join Form' : 'Join Your Team'}
                  </button>
                )}
              </div>
              {isHost && !isArchived && (
                <div className="flex flex-col gap-2 border-t border-line pt-2">
                  {event.status === 'open' && (
                    <button
                      type="button"
                      data-testid="close-registration-button"
                      onClick={() => { void updateEventLocal(event.id, { status: 'closed' }) }}
                      className="btn-secondary min-h-11 w-full text-sm"
                    >
                      Close registration
                    </button>
                  )}
                  {event.status === 'closed' && (
                    <button
                      type="button"
                      data-testid="reopen-registration-button"
                      onClick={() => { void updateEventLocal(event.id, { status: 'open' }) }}
                      className="btn-secondary min-h-11 w-full text-sm"
                    >
                      Reopen registration
                    </button>
                  )}
                  {!isCancelled && (
                    <button
                      type="button"
                      data-testid="close-event-button"
                      onClick={() => setCancelConfirmOpen(true)}
                      className="btn-secondary min-h-11 w-full text-sm"
                    >
                      Close event
                    </button>
                  )}
                  {retention && (
                    <button
                      type="button"
                      data-testid="event-retention-inline"
                      onClick={() => { setRetentionErr(null); setRetentionAction(retention.canDelete ? 'delete' : 'archive') }}
                      className="btn-secondary min-h-11 w-full text-sm"
                    >
                      {retention.canDelete ? 'Delete event' : 'Archive event'}
                    </button>
                  )}
                </div>
              )}
              {joinTeamOpen && (
                <form onSubmit={handleJoinTeam} className="space-y-2 rounded-xl border border-line bg-surface-2/50 p-3" data-testid="join-team-form">
                  <label className="block text-[11px] font-semibold text-muted">
                    Invite link or code from your captain
                    <input
                      type="text"
                      value={joinTeamInput}
                      onChange={(e) => setJoinTeamInput(e.target.value)}
                      placeholder="Paste team invite link or code"
                      className="input mt-1 min-h-11 text-sm"
                    />
                  </label>
                  {joinTeamErr && <p role="alert" className="text-[11px] font-semibold text-danger">{joinTeamErr}</p>}
                  <button type="submit" className="btn-strong min-h-11 w-full text-xs">Open Team Invite</button>
                </form>
              )}
              {myTeamInviteToken && (
                <button
                  type="button"
                  data-testid="entry-team-share-invite-btn"
                  onClick={() => void shareInviteForMe()}
                  className="btn-quiet min-h-11 w-full text-xs"
                >
                  Share your team invite link
                </button>
              )}
              {inviteNotice && <p role="status" className="break-all text-[11px] font-semibold text-ok" data-testid="team-invite-notice">{inviteNotice}</p>}
              {ownReg && (
                <div className="rounded-xl border border-line bg-surface-2/50 p-3 text-xs" data-testid="registration-pass-card">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-fg">{ownReg.player_name}</span>
                    <span className={ownReg.payment_status === 'paid' ? 'font-bold text-ok' : 'font-bold text-warn'}>
                      {ownReg.payment_status === 'paid' ? 'Paid' : 'Pending payment'}
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-muted">{ownReg.registration_number}</p>
                  {ownReg.payment_status === 'pending' && ownReg.amount_ngn > 0 && (
                    <div className="mt-2 space-y-1.5">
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
                        className="btn-secondary min-h-10 w-full text-xs"
                      >
                        {paystackBusy ? 'Opening Paystack…' : 'Pay ' + formatNaira(ownReg.amount_ngn) + ' with Paystack'}
                      </button>
                      {paystackNote && <p role="alert" className="text-[11px] text-danger">{paystackNote}</p>}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {mode !== null && mode === 'watch' && (
            <div data-testid="event-watch-panel">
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
                viewerUserId={session?.user?.id ?? null}
                actorUserId={uid ?? 'local'}
                isHost={isHost}
                canAccessScanner={canAccessScanner}
                readOnly={isArchived}
              />
            </div>
          )}



          <details className="card space-y-2 !p-3.5" data-testid="event-rules-accordion">
            <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-extrabold text-fg">
              <span>Rules and Schedule</span>
              <span className="text-[11px] font-semibold text-muted" aria-hidden>Tap to view</span>
            </summary>
            <div className="mt-2 space-y-3">
              <dl className="space-y-1 text-xs">
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Date &amp; time</dt>
                  <dd className="font-bold text-fg">
                    {new Date(event.event_date).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Venue</dt>
                  <dd className="font-bold text-fg">{event.court_name}</dd>
                </div>
              </dl>
              <div className="flex flex-wrap gap-1.5">
                <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-bold text-muted">{prizePercent}% prize pool</span>
                <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-bold text-muted">{range.min}–{range.max} players per team</span>
                <span className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-bold text-muted">Coach counts toward cap</span>
              </div>
              <CompetitionRulesBlock
                rules={event.competition_rules}
                collectedEntryFeesNgn={isHost ? pool.collectedNgn : 0}
                showPaymentFigures={isHost}
              />
              {event.jersey_notes && (
                <div className="space-y-1 border-t border-line pt-2">
                  <p className="overline">Jerseys &amp; Gear</p>
                  <p className="type-body text-fg">{event.jersey_notes}</p>
                </div>
              )}
            </div>
          </details>

          <details className="card space-y-2 !p-3.5" data-testid="event-prizes-accordion">
            <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-extrabold text-fg">
              <span>Prizes</span>
              <span className="text-[11px] font-semibold text-muted" aria-hidden>Tap to view</span>
            </summary>
            <div className="mt-2 space-y-2">
              <p className="text-xs text-muted">
                Prize pool: {prizePercent}% of team entry fees · Winner 70% / Runner-up 30% per division.
              </p>
              {isHost ? (
                <dl className="space-y-1 text-xs">
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">Collected team fees</dt>
                    <dd className="font-bold text-fg tabular-nums" data-testid="prize-pool-collected">{formatNaira(pool.collectedNgn)}</dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">Current prize pool</dt>
                    <dd className="text-right font-bold text-fg tabular-nums" data-testid="prize-pool-total">
                      <span className="block text-[10px] font-semibold text-muted">{prizePercent}% of collected entry fees</span>
                      {formatNaira(teamProgress.dynamicPrizePotNgn)}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-3">
                    <dt className="text-muted">Target prize pool</dt>
                    <dd className="font-bold text-fg tabular-nums">{formatNaira(teamProgress.targetPrizePotNgn)}</dd>
                  </div>
                </dl>
              ) : (
                <p className="text-[11px] text-muted">The prize pool grows with every paid team entry.</p>
              )}
            </div>
          </details>

          {hasTeams && (
            <details className="card space-y-2 !p-3.5" data-testid="event-teams-accordion">
              <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-2 text-sm font-extrabold text-fg">
                <span>Teams Entered</span>
                <span className="text-[11px] font-semibold text-muted" aria-hidden>Tap to view</span>
              </summary>
              <div className="mt-2 flex items-center justify-between gap-3">
                <p className="text-xs text-muted">
                  {activeRegs.length > 0
                    ? activeRegs.length + ' team' + (activeRegs.length === 1 ? '' : 's') + ' entered.'
                    : 'No teams have entered yet.'}
                  {hasMyTeamRegistration && ' Your team registration is recorded.'}
                </p>
                <button
                  type="button"
                  onClick={() => setTab('roster')}
                  className="btn-secondary min-h-10 shrink-0 px-3 text-xs"
                >
                  Open teams
                </button>
              </div>
            </details>
          )}
        </div>

      {tabs.length > 0 && (
        <div
          role="tablist"
          aria-label="Event sections"
          className="flex flex-wrap gap-1 rounded-2xl border border-line bg-surface-2 p-1"
          data-testid="event-tabs"
        >
          {tabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              data-testid={'event-tab-' + key}
              aria-selected={currentTab === key}
              onClick={() => setTab(key)}
              className={
                'min-h-11 flex-1 whitespace-nowrap rounded-xl px-3 text-xs font-extrabold transition-colors ' +
                (currentTab === key ? 'bg-brand-fill text-white shadow-sm' : 'text-muted hover:text-fg')
              }
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* TAB 2: 16-TEAM BRACKET */}
      {currentTab === 'bracket' && (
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
      {currentTab === 'roster' && (
        <div className="space-y-3">
          <h2 className="type-section">Teams Entered</h2>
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
              {visibleRoster.slice(0, 5).map((reg) => {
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
                          onClick={() => {
                            setPaymentCallbackMsg('Marked refunded locally. Refund must be processed in Paystack dashboard.')
                            updateRegistrationPaymentLocal({ registration_id: reg.id, payment_status: 'refunded', actorUserId: uid, actorEmail: user?.email ?? null, actorHandle: profile?.handle ?? null, auditNote: 'Host marked refunded' })
                          }}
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


            {visibleRoster.length > 5 && (
              <div className="pt-2 text-center">
                <Link to={`/events/${event.id}?tab=roster`} className="link-quiet text-xs">
                  View all {visibleRoster.length} teams →
                </Link>
              </div>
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
      {currentTab === 'organizers' && (
        <div className="space-y-4">
      {isOrganizer && (
        <div data-testid="organizer-threshold-panel" className="card space-y-3">
          {isHost && !isArchived && (
            <EventBannerField
              value={event.banner_url ?? null}
              showPreview={false}
              userId={uid}
              onChange={async (url) => { await updateEventLocal(event.id, { banner_url: url }) }}
            />
          )}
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
                  {event.registration_fee_ngn === null
                    ? 'Fee not set'
                    : formatNaira(Math.max(0, event.registration_fee_ngn) * eventTeamSlots(event))}
                </dd>
                <span className="block text-[11px] font-semibold text-muted">
                  {event.registration_fee_ngn === null
                    ? 'Set the division entry fee to compute the organizer target.'
                    : formatNaira(event.registration_fee_ngn) + ' × ' + eventTeamSlots(event) + ' teams · flat per team'}
                </span>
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
            </div>
          )}

          {isHost && !isArchived && (
            <div className="flex flex-wrap gap-2">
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

          {isHost && !isArchived && retention && (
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
                      setTab('main')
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


          <EventHostToolsSection
            event={event}
            registrations={activeRegs}
            tickets={eventTickets}
            matches={bracketMatches}
            staff={eventStaff}
            ownTickets={ownTickets}
            ownRegistrationId={ownReg?.id ?? null}
            defaultAttendeeName={effectivePlayerName}
            userEmail={user?.email ?? null}
            viewerUserId={session?.user?.id ?? null}
            actorUserId={uid ?? 'local'}
            isHost={isHost}
            canAccessScanner={canAccessScanner}
            readOnly={isArchived}
          />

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
      {currentTab === 'checklist' && (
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
