import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  buildTeamInviteUrl,
  changeEventTeamDivision,
  confirmTeamPaymentByOrganizer,
  createEventTeamRegistration,
  fetchEventDivisions,
  fetchMyEventTeamRegistrations,
  fetchOrganizerTeamRegistrations,
  formatTeamRegError,
  isMigrationMissingError,
  leaveTeamRoster,
  regenerateTeamInviteToken,
  removeTeamMember,
  renameEventTeam,
  saveTeamExceptionNote,
  upsertEventDivision,
  type EventDivisionConfig,
  type EventTeamRegistrationView,
  type OrganizerTeamRegistrationView,
  type TeamPaymentStatus,
} from '../lib/eventTeamRegistrations'
import { isSupabaseConfigured } from '../lib/supabase'
import { formatNaira, startTeamRegistrationCheckout } from '../lib/events'
import { useAuth } from '../auth/AuthProvider'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const NG_PHONE_RE = /^(?:\+?234|0)[789][01]\d{8}$/

function normalizePhone(raw: string): string {
  return raw.replace(/[\s()-]/g, '')
}

function validEmail(value: string): boolean {
  return EMAIL_RE.test(value.trim())
}

function validPhone(value: string): boolean {
  return NG_PHONE_RE.test(normalizePhone(value))
}

interface Props {
  eventId: string
  eventDate: string
  eventStatus: string
  /** Event-level fee fallback (from public.events.registration_fee_ngn). Division rows take precedence. */
  defaultEntryFeeNgn: number | null
  currentUserId: string | null
  canManageEvent: boolean
  /** Archived/completed events show a read-only summary (no edits, payments or invites). */
  readOnly?: boolean
}

export function EventTeamRegistrationsSection({
  eventId,
  eventDate,
  eventStatus,
  defaultEntryFeeNgn,
  currentUserId,
  canManageEvent,
  readOnly = false,
}: Props) {
  const { session, user } = useAuth()
  const [divisions, setDivisions] = useState<EventDivisionConfig[]>([])
  const [myTeams, setMyTeams] = useState<EventTeamRegistrationView[]>([])
  const [orgTeams, setOrgTeams] = useState<OrganizerTeamRegistrationView[]>([])
  const [loading, setLoading] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [errMsg, setErrMsg] = useState<string | null>(null)

  // Captain create team form
  const [newDivision, setNewDivision] = useState('')
  const [newTeamName, setNewTeamName] = useState('')
  const [captainEmail, setCaptainEmail] = useState(user?.email ?? '')
  const [captainPhone, setCaptainPhone] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)

  // Per-registration contact drafts (prefills from stored contact when available)
  const [contactDrafts, setContactDrafts] = useState<Record<string, { email: string; phone: string }>>({})
  const emailRefs = useRef<Record<string, HTMLInputElement>>({})
  const phoneRefs = useRef<Record<string, HTMLInputElement>>({})

  // Rename / division draft maps per registration id
  const [renameDrafts, setRenameDrafts] = useState<Record<string, string>>({})
  const [divisionDrafts, setDivisionDrafts] = useState<Record<string, string>>({})

  // Organizer division setup & filters
  const [divInput, setDivInput] = useState('')
  const [capInput, setCapInput] = useState('16')
  const [feeInput, setFeeInput] = useState(String(defaultEntryFeeNgn || 0))
  const [minPlayersInput, setMinPlayersInput] = useState('7')
  const [maxPlayersInput, setMaxPlayersInput] = useState('10')
  const [coachCountsInput, setCoachCountsInput] = useState(true)
  const [filterDivision, setFilterDivision] = useState('')
  const [filterStatus, setFilterStatus] = useState<TeamPaymentStatus | ''>('')
  const [payRefs, setPayRefs] = useState<Record<string, string>>({})
  const [notes, setNotes] = useState<Record<string, string>>({})

  const eventLocked = eventStatus !== 'open' || new Date(eventDate).getTime() <= Date.now()

  useEffect(() => {
    if (user?.email && !captainEmail) setCaptainEmail(user.email)
  }, [captainEmail, user?.email])

  const loadData = useCallback(async () => {
    if (!isSupabaseConfigured || !currentUserId) return
    setLoading(true)
    setErrMsg(null)
    try {
      const [divs, mine] = await Promise.all([
        fetchEventDivisions(eventId),
        fetchMyEventTeamRegistrations(eventId),
      ])
      setDivisions(divs)
      setMyTeams(mine)
      if (!newDivision && divs.length > 0) setNewDivision(divs[0].division)
      if (canManageEvent) {
        const listed = await fetchOrganizerTeamRegistrations({
          eventId,
          division: filterDivision || null,
          paymentStatus: (filterStatus || null) as TeamPaymentStatus | null,
        })
        setOrgTeams(listed)
      }
      setUnavailable(false)
    } catch (e) {
      if (isMigrationMissingError(e)) {
        setUnavailable(true)
      } else {
        setErrMsg(formatTeamRegError(e))
      }
    } finally {
      setLoading(false)
    }
  }, [canManageEvent, currentUserId, eventId, filterDivision, filterStatus])

  useEffect(() => {
    void loadData()
  }, [loadData])

  const selectedDivision = useMemo(
    () => divisions.find((d) => d.division === newDivision) ?? divisions[0] ?? null,
    [divisions, newDivision],
  )

  if (!isSupabaseConfigured) return null
  if (unavailable) {
    // Migration missing: distinguish organizer setup problem from player-facing
    // "registration not open" so the organizer can act and players are not confused.
    if (canManageEvent) {
      return (
        <div className="space-y-2" data-testid="event-team-registrations-section">
          <h2 className="type-section">Team Registrations</h2>
          <div className="card border border-bad/40 bg-bad/5 py-2.5" role="alert">
            <p className="type-body text-bad">
              Team registration is not set up yet. Run the latest database migration
              (0034) so divisions, entry fees and team checkouts work.
            </p>
          </div>
        </div>
      )
    }
    return (
      <div className="space-y-2" data-testid="event-team-registrations-section">
        <h2 className="type-section">Team Registrations</h2>
        <p className="type-meta text-muted">
          Team registration is not open yet — the organizer has not completed setup.
        </p>
      </div>
    )
  }

  async function handleCreateTeam(e: FormEvent) {
    e.preventDefault()
    setErrMsg(null)
    setStatusMsg(null)
    if (!newDivision) {
      setErrMsg('This event does not have a division open yet.')
      return
    }
    // Captain email/phone are optional snapshots from profile; validate only if provided
    if (captainEmail && !validEmail(captainEmail)) {
      setErrMsg('Enter a valid captain email address.')
      return
    }
    if (captainPhone && !validPhone(captainPhone)) {
      setErrMsg('Enter a valid Nigerian phone number (e.g. 0803 123 4567).')
      return
    }
    setBusyId('create')
    try {
      await createEventTeamRegistration({
        eventId,
        division: newDivision,
        teamName: newTeamName,
        captainEmail: captainEmail.trim() || undefined,
        captainPhone: captainPhone ? normalizePhone(captainPhone) : undefined,
      })
      setNewTeamName('')
      setStatusMsg('Team registered. Pay the entry fee to confirm your spot and unlock the team invite link.')
      await loadData()
    } catch (err) {
      setErrMsg(formatTeamRegError(err))
    } finally {
      setBusyId(null)
    }
  }

  async function handleCheckCheckout(regId: string) {
    const team = myTeams.find((t) => t.id === regId)
    // Read live values from refs to avoid stale draft state
    const liveEmail = emailRefs.current[regId]?.value ?? ''
    const livePhone = phoneRefs.current[regId]?.value ?? ''
    const draft = contactDrafts[regId] ?? { email: '', phone: '' }
    const email = (liveEmail || draft.email || team?.captain_email || captainEmail || user?.email || '').trim()
    const phone = normalizePhone(livePhone || draft.phone || team?.captain_phone || captainPhone || '')
    // Captain contact is optional; validate only if provided
    if (email && !validEmail(email)) {
      setErrMsg('Enter a valid captain email address.')
      return
    }
    if (phone && !validPhone(phone)) {
      setErrMsg('Enter a valid Nigerian phone number (e.g. 0803 123 4567).')
      return
    }
    setErrMsg(null)
    setStatusMsg(null)
    setBusyId('checkout-' + regId)
    try {
      // Server re-checks division room, reads the entry fee from the registration row,
      // and returns a Paystack authorization URL.
      const res = await startTeamRegistrationCheckout(session?.access_token ?? null, {
        registrationId: regId,
        eventId,
        captainEmail: email,
        captainPhone: phone,
        callbackUrl: window.location.origin + '/events/' + eventId + '?payment=callback',
      })
      if (res.ok && res.free) {
        setStatusMsg('Free entry confirmed — your spot is reserved.')
        await loadData()
        return
      }
      if (res.ok && res.authorizationUrl) {
        window.location.assign(res.authorizationUrl)
        return
      }
      if (res.notConfigured) {
        setErrMsg('Card payment is not configured for this build yet.')
      } else {
        setErrMsg(res.error ?? 'Could not start Paystack checkout. Please try again.')
      }
    } catch (err) {
      setErrMsg(formatTeamRegError(err))
    } finally {
      setBusyId(null)
    }
  }

  async function handleCopyInvite(token: string) {
    const url = buildTeamInviteUrl(token)
    try {
      await navigator.clipboard.writeText(url)
      setStatusMsg('Invite link copied. Share it with your teammates.')
    } catch {
      setStatusMsg(url)
    }
  }

  async function handleRegenerateInvite(regId: string) {
    setErrMsg(null)
    setStatusMsg(null)
    setBusyId('regen-' + regId)
    try {
      await regenerateTeamInviteToken(regId)
      setStatusMsg('Invite link regenerated. The previous link no longer works.')
      await loadData()
    } catch (err) {
      setErrMsg(formatTeamRegError(err))
    } finally {
      setBusyId(null)
    }
  }

  async function handleRename(regId: string) {
    const name = (renameDrafts[regId] ?? '').trim()
    if (!name) return
    setErrMsg(null)
    setStatusMsg(null)
    setBusyId('rename-' + regId)
    try {
      await renameEventTeam(regId, name)
      setStatusMsg('Team name updated.')
      await loadData()
    } catch (err) {
      setErrMsg(formatTeamRegError(err))
    } finally {
      setBusyId(null)
    }
  }

  async function handleChangeDivision(regId: string) {
    const div = (divisionDrafts[regId] ?? '').trim()
    if (!div) return
    setErrMsg(null)
    setStatusMsg(null)
    setBusyId('div-' + regId)
    try {
      await changeEventTeamDivision(regId, div)
      setStatusMsg('Division updated.')
      await loadData()
    } catch (err) {
      setErrMsg(formatTeamRegError(err))
    } finally {
      setBusyId(null)
    }
  }

  async function handleLeaveRoster(regId: string) {
    setErrMsg(null)
    setStatusMsg(null)
    setBusyId('leave-' + regId)
    try {
      await leaveTeamRoster(regId)
      setStatusMsg('You left the roster. Your team manager rights are unchanged.')
      await loadData()
    } catch (err) {
      setErrMsg(formatTeamRegError(err))
    } finally {
      setBusyId(null)
    }
  }

  async function handleRemoveMember(regId: string, userId: string) {
    setErrMsg(null)
    setStatusMsg(null)
    setBusyId('rm-' + regId + '-' + userId)
    try {
      await removeTeamMember(regId, userId)
      setStatusMsg('Member removed and slot freed.')
      await loadData()
    } catch (err) {
      setErrMsg(formatTeamRegError(err))
    } finally {
      setBusyId(null)
    }
  }

  async function handleUpsertDivision(e: FormEvent) {
    e.preventDefault()
    setErrMsg(null)
    setStatusMsg(null)
    setBusyId('div-save')
    try {
      await upsertEventDivision({
        eventId,
        division: divInput,
        teamCap: Number(capInput),
        entryFeeNgn: feeInput === '' ? null : Number(feeInput),
        minPlayers: Number(minPlayersInput),
        maxPlayers: Number(maxPlayersInput),
        coachCountsTowardCap: coachCountsInput,
      })
      setDivInput('')
      setStatusMsg('Division saved.')
      await loadData()
    } catch (err) {
      setErrMsg(formatTeamRegError(err))
    } finally {
      setBusyId(null)
    }
  }

  async function handleConfirmPayment(regId: string) {
    const team = orgTeams.find((t) => t.id === regId)
    const division = divisions.find((d) => d.division === team?.division)
    const effectiveFee = team?.amount_ngn ?? division?.entry_fee_ngn ?? 0
    const ref = (payRefs[regId] ?? '').trim()
    if (effectiveFee === 0) {
      setErrMsg(null)
      setStatusMsg(null)
      setBusyId('pay-' + regId)
      try {
        await confirmTeamPaymentByOrganizer({ registrationId: regId, paymentReference: '' })
        setStatusMsg('Free entry confirmed.')
        await loadData()
      } catch (err) {
        setErrMsg(formatTeamRegError(err))
      } finally {
        setBusyId(null)
      }
      return
    }
    if (!ref) {
      setErrMsg('Enter a payment reference to confirm payment.')
      return
    }
    setErrMsg(null)
    setStatusMsg(null)
    setBusyId('pay-' + regId)
    try {
      await confirmTeamPaymentByOrganizer({ registrationId: regId, paymentReference: ref })
      setStatusMsg('Payment confirmed.')
      await loadData()
    } catch (err) {
      setErrMsg(formatTeamRegError(err))
    } finally {
      setBusyId(null)
    }
  }

  async function handleSaveNote(regId: string) {
    setErrMsg(null)
    setStatusMsg(null)
    setBusyId('note-' + regId)
    try {
      await saveTeamExceptionNote(regId, notes[regId] ?? '')
      setStatusMsg('Exception note saved.')
      await loadData()
    } catch (err) {
      setErrMsg(formatTeamRegError(err))
    } finally {
      setBusyId(null)
    }
  }

  if (readOnly) {
    const teams = orgTeams.length > 0 ? orgTeams : myTeams
    return (
      <div className="space-y-3" data-testid="event-team-registrations-section">
        <div className="space-y-1">
          <h2 className="type-section">Team Registrations</h2>
          <p className="type-meta text-muted">Archived history — team entries are read-only.</p>
        </div>
        {teams.length === 0 ? (
          <p className="type-meta text-muted">No team registrations recorded.</p>
        ) : (
          <ul className="card divide-y divide-line p-0">
            {teams.map((team) => (
              <li key={team.id} className="flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold text-fg">{team.team_name}</p>
                  <p className="type-meta text-muted">
                    {team.division.toUpperCase()} · {team.members.filter((m) => m.role === 'player').length + '/' + team.max_players}P
                    {team.members.some((m) => m.role === 'coach') ? ' · 1/1C' : ''}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <span className={
                    'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ' +
                    (team.payment_status === 'paid' ? 'bg-ok/15 text-ok' : team.payment_status === 'refunded' ? 'bg-danger/15 text-danger' : 'bg-surface-2 text-muted')
                  }>
                    {team.payment_status}
                  </span>
                  <p className="type-meta mt-0.5 tabular-nums text-muted">{formatNaira(team.amount_ngn ?? 0)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }

  const displayFee = selectedDivision?.entry_fee_ngn ?? defaultEntryFeeNgn ?? 0
  const displayMin = selectedDivision?.min_players
  const displayMax = selectedDivision?.max_players

  return (
    <div className="space-y-4" data-testid="event-team-registrations-section">
      <div className="space-y-1">
        <h2 className="type-section">Team Registrations</h2>
        <p className="type-meta text-muted">
          One payment per team. Each division sets its own fee and roster size.
        </p>
      </div>

      {statusMsg && (
        <div className="card border border-ok/40 bg-ok/5 py-2.5" role="status">
          <p className="type-body text-ok">{statusMsg}</p>
        </div>
      )}

      {errMsg && (
        <div className="card border border-bad/40 bg-bad/5 py-2.5" role="alert">
          <div className="flex items-center justify-between gap-2">
            <p className="type-body text-bad">{errMsg}</p>
            <button
              type="button"
              onClick={() => void loadData()}
              className="btn-quiet min-h-9 shrink-0 px-2 text-xs"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      {loading && myTeams.length === 0 && orgTeams.length === 0 && (
        <p className="type-meta text-muted">Loading team registrations…</p>
      )}

      <details className="card space-y-1.5 !p-3" data-testid="team-entry-instructions">
        <summary className="cursor-pointer text-xs font-extrabold text-fg">
          How team entry works · {formatNaira(displayFee)} flat per team
          {displayMin != null && displayMax != null ? ' · ' + displayMin + '–' + displayMax + ' players' : ''}
        </summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-[11px] leading-relaxed text-muted">
          <li>Create your team and pay the flat team fee via Paystack (one payment per team).</li>
          <li>After payment is confirmed, copy your team invite link and share it with teammates.</li>
          <li>Teammates sign in and accept the invite into the roster
            {displayMin != null && displayMax != null
              ? ' — minimum ' + displayMin + ' players, maximum ' + displayMax + ' including the coach.'
              : '.'}
          </li>
        </ol>
      </details>

      {!eventLocked && divisions.length > 0 && (
        <form onSubmit={handleCreateTeam} className="card space-y-3" data-testid="team-register-form">
          <h3 className="type-section">Register a Team</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <select
              aria-label="Division"
              value={newDivision}
              onChange={(e) => setNewDivision(e.target.value)}
              className="min-h-12 rounded-xl border border-line bg-surface px-3 type-body text-fg"
              required
            >
              {divisions.map((d) => {
                const taken = orgTeams.filter((t) => t.division === d.division && t.payment_status === 'paid').length
                return (
                  <option key={d.id} value={d.division}>
                    {d.division.toUpperCase()} · {formatNaira(d.entry_fee_ngn ?? 0)} · {d.min_players}–{d.max_players} players · {taken}/{d.team_cap} taken
                  </option>
                )
              })}
            </select>
            <input
              type="text"
              value={newTeamName}
              onChange={(e) => setNewTeamName(e.target.value)}
              placeholder="Team name"
              maxLength={80}
              required
              aria-label="Team name"
              className="min-h-12 rounded-xl border border-line bg-surface px-3 type-body text-fg"
            />
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="block text-[11px] font-semibold text-muted">
              Captain email
              <input
                type="email"
                inputMode="email"
                autoComplete="email"
                value={captainEmail}
                onChange={(e) => setCaptainEmail(e.target.value)}
                placeholder="captain@example.com"
                required
                data-testid="team-captain-email"
                className="input mt-1 min-h-12 text-sm"
              />
            </label>
            <label className="block text-[11px] font-semibold text-muted">
              Captain phone
              <input
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                value={captainPhone}
                onChange={(e) => setCaptainPhone(e.target.value)}
                placeholder="0803 123 4567"
                required
                data-testid="team-captain-phone"
                className="input mt-1 min-h-12 text-sm"
              />
            </label>
          </div>
          <p className="type-meta text-muted">
            Team fee: <span className="font-bold text-fg tabular-nums">{formatNaira(displayFee)}</span>
            {displayMin != null && displayMax != null && <> · Roster {displayMin}–{displayMax} players (coach counts toward cap)</>}.
            You are not added as a player automatically — join from the invite link after payment.
          </p>
          <button type="submit" disabled={busyId === 'create'} className="btn-strong min-h-12 w-full">
            {busyId === 'create' ? 'Creating…' : displayFee === 0 ? 'Register Team · Free' : 'Register Team · Pay ' + formatNaira(displayFee)}
          </button>
        </form>
      )}

      {!eventLocked && divisions.length === 0 && !loading && (
        <p className="type-meta text-muted">
          Team registration is not open yet — the organizer has not published a division.
        </p>
      )}

      {myTeams.map((team) => {
        const players = team.members.filter((m) => m.role === 'player')
        const coach = team.members.find((m) => m.role === 'coach') ?? null
        const selfOnRoster = team.members.some((m) => m.user_id === currentUserId)
        const storedEmail = team.captain_email ?? ''
        const storedPhone = team.captain_phone ?? ''
        const draft = contactDrafts[team.id] ?? {
          email: storedEmail || captainEmail || user?.email || '',
          phone: storedPhone || captainPhone || '',
        }
        const showContactInputs = team.is_delegate && team.payment_status === 'pending' && (team.amount_ngn == null || team.amount_ngn >= 0)
        return (
          <div key={team.id} className="card space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="type-section truncate">{team.team_name}</h3>
                <p className="type-meta text-muted">
                  {team.division.toUpperCase()} · {team.payment_status.toUpperCase()}
                  {team.is_delegate ? ' · Team Manager' : ''}
                </p>
              </div>
              <span className="type-meta text-muted tabular-nums">
                {players.length}/{team.max_players}P · {coach ? '1/1C' : '0/1C'}
                {team.coach_counts_toward_cap ? ' (incl. C)' : ''}
              </span>
            </div>

            {!team.meets_min_players && (
              <p className="type-meta text-warn" role="status">
                Needs {Math.max(1, team.min_players - players.length)} more player{team.min_players - players.length === 1 ? '' : 's'} to meet the {team.min_players}-player minimum for the bracket.
              </p>
            )}
            {team.meets_min_players && (
              <p className="type-meta text-ok">
                Meets minimum roster ({team.min_players}+ players).
              </p>
            )}

            {team.is_delegate && team.payment_status === 'pending' && (
              <div className="space-y-2 rounded-xl border border-line p-3">
                <p className="type-meta text-muted">
                  Awaiting payment {team.amount_ngn == null ? '(fee determined at checkout)' : formatNaira(team.amount_ngn)}. Your spot is confirmed automatically when payment succeeds and the division has room.
                </p>
                {(team.amount_ngn == null || team.amount_ngn >= 0) && showContactInputs && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="block text-[11px] font-semibold text-muted">
                      Captain email
                      <input
                        ref={(el) => { if (el) emailRefs.current[team.id] = el }}
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        value={draft.email}
                        onChange={(e) => setContactDrafts((prev) => ({ ...prev, [team.id]: { ...draft, email: e.target.value } }))}
                        placeholder="captain@example.com"
                        data-testid="team-pay-email"
                        className="input mt-1 min-h-12 text-sm"
                      />
                      <span className="text-[10px] text-muted text-right block mt-0.5 tabular-nums" aria-hidden="true">{draft.email.length}/80</span>
                    </label>
                    <label className="block text-[11px] font-semibold text-muted">
                      Captain phone
                      <input
                        ref={(el) => { if (el) phoneRefs.current[team.id] = el }}
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        value={draft.phone}
                        onChange={(e) => setContactDrafts((prev) => ({ ...prev, [team.id]: { ...draft, phone: e.target.value } }))}
                        placeholder="0803 123 4567"
                        data-testid="team-pay-phone"
                        className="input mt-1 min-h-12 text-sm"
                      />
                      <span className="text-[10px] text-muted text-right block mt-0.5 tabular-nums" aria-hidden="true">{draft.phone.length}/20</span>
                    </label>
                  </div>
                )}
                <button
                  type="button"
                  disabled={busyId === 'checkout-' + team.id}
                  onClick={() => handleCheckCheckout(team.id)}
                  className="btn-strong min-h-12 w-full"
                >
                  {busyId === 'checkout-' + team.id
                    ? 'Opening Paystack…'
                    : team.amount_ngn == null
                      ? 'Pay with Paystack'
                      : team.amount_ngn === 0
                        ? 'Confirm free entry'
                        : 'Pay ' + formatNaira(team.amount_ngn) + ' with Paystack'}
                </button>
                {divisions.length > 1 && !eventLocked && (
                  <div className="flex gap-2">
                    <select
                      aria-label="Change division"
                      value={divisionDrafts[team.id] ?? team.division}
                      onChange={(e) => setDivisionDrafts((prev) => ({ ...prev, [team.id]: e.target.value }))}
                      className="min-h-12 flex-1 rounded-xl border border-line bg-surface px-3 type-body text-fg"
                    >
                      {divisions.map((d) => {
                        const taken = orgTeams.filter((t) => t.division === d.division && t.payment_status === 'paid').length
                        return (
                          <option key={d.id} value={d.division}>
                            {d.division.toUpperCase()} · {taken}/{d.team_cap} taken
                          </option>
                        )
                      })}
                    </select>
                    <button
                      type="button"
                      disabled={busyId === 'div-' + team.id}
                      onClick={() => handleChangeDivision(team.id)}
                      className="btn-secondary min-h-12 px-3"
                    >
                      Change division
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Invite link unlocks only after payment is confirmed. */}
            {team.is_delegate && team.payment_status === 'paid' && team.invite_token && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyInvite(team.invite_token!)}
                  className="btn-secondary min-h-12 flex-1"
                >
                  Copy invite link
                </button>
                <button
                  type="button"
                  disabled={busyId === 'regen-' + team.id}
                  onClick={() => handleRegenerateInvite(team.id)}
                  className="btn-quiet min-h-12 px-3"
                >
                  Regenerate link
                </button>
              </div>
            )}

            {team.is_delegate && !eventLocked && (
              <div className="flex gap-2">
                <input
                  type="text"
                  value={renameDrafts[team.id] ?? team.team_name}
                  onChange={(e) => setRenameDrafts((prev) => ({ ...prev, [team.id]: e.target.value }))}
                  maxLength={80}
                  className="min-h-12 flex-1 rounded-xl border border-line bg-surface px-3 type-body text-fg"
                  aria-label="Rename team"
                />
                <button
                  type="button"
                  disabled={busyId === 'rename-' + team.id}
                  onClick={() => handleRename(team.id)}
                  className="btn-secondary min-h-12 px-3"
                >
                  Rename
                </button>
              </div>
            )}

            {team.members.length > 0 && (
              <ul className="divide-y divide-line">
                {team.members.map((m) => (
                  <li key={m.id} className="flex min-h-12 items-center justify-between gap-2 py-2">
                    <span className="type-body text-fg">
                      {m.display_name}{' '}
                      <span className="type-meta uppercase text-muted">· {m.role}</span>
                    </span>
                    {team.is_delegate && !eventLocked && m.user_id !== currentUserId && (
                      <button
                        type="button"
                        disabled={busyId === 'rm-' + team.id + '-' + m.user_id}
                        onClick={() => handleRemoveMember(team.id, m.user_id)}
                        className="btn-quiet min-h-12 px-2 text-bad"
                      >
                        Remove
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {selfOnRoster && !eventLocked && (
              <button
                type="button"
                disabled={busyId === 'leave-' + team.id}
                onClick={() => handleLeaveRoster(team.id)}
                className="btn-secondary min-h-12 w-full"
              >
                Leave roster{team.is_delegate ? ' (keep manager rights)' : ''}
              </button>
            )}
          </div>
        )
      })}

      {canManageEvent && (
        <details className="card space-y-4" data-testid="organizer-team-tools">
          <summary className="cursor-pointer type-section text-fg">Organizer: Divisions &amp; Exceptions</summary>

          <form onSubmit={handleUpsertDivision} className="space-y-2">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                type="text"
                value={divInput}
                onChange={(e) => setDivInput(e.target.value)}
                placeholder="Division (e.g. male)"
                maxLength={40}
                required
                className="min-h-12 rounded-xl border border-line bg-surface px-3 type-body text-fg"
              />
              <input
                type="number"
                min={2}
                max={128}
                value={capInput}
                onChange={(e) => setCapInput(e.target.value)}
                placeholder="Team cap"
                aria-label="Division team cap"
                required
                className="min-h-12 rounded-xl border border-line bg-surface px-3 type-body text-fg"
              />
              <input
                type="number"
                min={0}
                value={feeInput}
                onChange={(e) => setFeeInput(e.target.value)}
                placeholder="Fee (NGN, empty clears)"
                aria-label="Division fee NGN"
                className="min-h-12 rounded-xl border border-line bg-surface px-3 type-body text-fg"
              />
              <p className="type-meta text-muted">Leave blank to keep current fee. Enter 0 for free.</p>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <input
                type="number"
                min={1}
                max={20}
                value={minPlayersInput}
                onChange={(e) => setMinPlayersInput(e.target.value)}
                placeholder="Min players"
                aria-label="Division min players"
                required
                className="min-h-12 rounded-xl border border-line bg-surface px-3 type-body text-fg"
              />
              <input
                type="number"
                min={1}
                max={30}
                value={maxPlayersInput}
                onChange={(e) => setMaxPlayersInput(e.target.value)}
                placeholder="Max players"
                aria-label="Division max players"
                required
                className="min-h-12 rounded-xl border border-line bg-surface px-3 type-body text-fg"
              />
              <label className="flex min-h-12 items-center gap-2 px-1 type-meta text-fg">
                <input
                  type="checkbox"
                  checked={coachCountsInput}
                  onChange={() => setCoachCountsInput(!coachCountsInput)}
                />
                Coach counts in cap
              </label>
            </div>
            <button type="submit" disabled={busyId === 'div-save'} className="btn-strong min-h-12 w-full">
              Save division
            </button>
          </form>

          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="Filter by division"
              value={filterDivision}
              onChange={(e) => setFilterDivision(e.target.value)}
              className="min-h-12 rounded-xl border border-line bg-surface px-3 type-body text-fg"
            >
              <option value="">All divisions</option>
              {divisions.map((d) => (
                <option key={d.id} value={d.division}>{d.division.toUpperCase()}</option>
              ))}
            </select>
            <select
              aria-label="Filter by payment state"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as TeamPaymentStatus | '')}
              className="min-h-12 rounded-xl border border-line bg-surface px-3 type-body text-fg"
            >
              <option value="">All payment states</option>
              <option value="pending">Pending</option>
              <option value="paid">Paid</option>
              <option value="refunded">Refunded</option>
            </select>
          </div>

          {orgTeams.length === 0 ? (
            <p className="type-meta text-muted">No team registrations match this filter.</p>
          ) : (
            <ul className="divide-y divide-line">
              {orgTeams.map((t) => (
                <li key={t.id} className="space-y-2 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="type-body font-bold text-fg">
                        {t.team_name}
                        {t.duplicate_name_count > 1 && (
                          <span className="ml-2 type-meta text-warn">Duplicate name</span>
                        )}
                      </p>
                      <p className="type-meta text-muted">
                        {t.division.toUpperCase()} · {t.payment_status.toUpperCase()} · Manager: {t.delegate_display_name} · {t.player_count}/{t.max_players}P (min {t.min_players}{t.coach_counts_toward_cap ? ', incl. C' : ''}) · {t.coach_filled ? '1/1C' : '0/1C'} · {t.meets_min_players ? 'Min met' : 'Below min'}
                      </p>
                    </div>
                  </div>

                  {t.payment_status === 'pending' && t.delegate_user_id !== currentUserId && (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={payRefs[t.id] ?? ''}
                        onChange={(e) => setPayRefs((prev) => ({ ...prev, [t.id]: e.target.value }))}
                        placeholder="Payment reference"
                        className="min-h-12 flex-1 rounded-xl border border-line bg-surface px-3 type-body text-fg"
                      />
                      <button
                        type="button"
                        disabled={busyId === 'pay-' + t.id}
                        onClick={() => handleConfirmPayment(t.id)}
                        className="btn-secondary min-h-12 px-3"
                      >
                        {t.amount_ngn === 0 ? 'Confirm free entry' : 'Confirm paid'}
                      </button>
                    </div>
                  )}

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={notes[t.id] ?? (t.exception_note ?? '')}
                      onChange={(e) => setNotes((prev) => ({ ...prev, [t.id]: e.target.value }))}
                      placeholder="Exception note (dispute, duplicate, roster conflict)"
                      maxLength={500}
                      className="min-h-12 flex-1 rounded-xl border border-line bg-surface px-3 type-body text-fg"
                    />
                    <button
                      type="button"
                      disabled={busyId === 'note-' + t.id}
                      onClick={() => handleSaveNote(t.id)}
                      className="btn-quiet min-h-12 px-3"
                    >
                      Save note
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </details>
      )}
    </div>
  )
}
