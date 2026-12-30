import { useCallback, useEffect, useState, type FormEvent } from 'react'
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

interface Props {
  eventId: string
  eventDate: string
  eventStatus: string
  defaultEntryFeeNgn: number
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
  const { session } = useAuth()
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
  const [busyId, setBusyId] = useState<string | null>(null)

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
  }, [canManageEvent, currentUserId, eventId, filterDivision, filterStatus, newDivision])

  useEffect(() => {
    void loadData()
  }, [loadData])

  if (!isSupabaseConfigured) return null
  if (unavailable) return null

  async function handleCreateTeam(e: FormEvent) {
    e.preventDefault()
    setErrMsg(null)
    setStatusMsg(null)
    setBusyId('create')
    try {
      await createEventTeamRegistration({ eventId, division: newDivision, teamName: newTeamName })
      setNewTeamName('')
      setStatusMsg('Team registered. Payment confirms your bracket spot automatically when room is available.')
      await loadData()
    } catch (err) {
      setErrMsg(formatTeamRegError(err))
    } finally {
      setBusyId(null)
    }
  }

  async function handleCheckCheckout(regId: string) {
    setErrMsg(null)
    setStatusMsg(null)
    setBusyId('checkout-' + regId)
    try {
      // Server re-checks division room, reads the entry fee from the registration row,
      // and returns a Paystack authorization URL.
      const res = await startTeamRegistrationCheckout(session?.access_token ?? null, {
        registrationId: regId,
        eventId,
        callbackUrl: window.location.origin + '/events/' + eventId + '?payment=callback',
      })
      if (res.ok && res.authorizationUrl) {
        window.location.assign(res.authorizationUrl)
        return
      }
      setErrMsg(res.error ?? 'Could not start Paystack checkout.')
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
      setStatusMsg('Invite link copied.')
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
        entryFeeNgn: Number(feeInput),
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
    const ref = (payRefs[regId] ?? '').trim()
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
                  <p className="type-meta mt-0.5 tabular-nums text-muted">{formatNaira(team.amount_ngn)}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-4" data-testid="event-team-registrations-section">
      <div className="space-y-1">
        <h2 className="type-section">Team Registrations</h2>
        <p className="type-meta text-muted">
          Captains manage their team registration separately from the roster (each division sets its own min/max players + 1 coach max).
        </p>
      </div>

      {statusMsg && (
        <div className="card border border-ok/40 bg-ok/5 py-2.5" role="status">
          <p className="type-body text-ok">{statusMsg}</p>
        </div>
      )}

      {errMsg && (
        <div className="card border border-bad/40 bg-bad/5 py-2.5" role="alert">
          <p className="type-body text-bad">{errMsg}</p>
        </div>
      )}

      {loading && myTeams.length === 0 && orgTeams.length === 0 && (
        <p className="type-meta text-muted">Loading team registrations…</p>
      )}

      <details className="card space-y-1.5 !p-3" data-testid="team-entry-instructions">
        <summary className="cursor-pointer text-xs font-extrabold text-fg">
          How team entry works · {formatNaira(defaultEntryFeeNgn || 0)} flat per team · 7–10 players
        </summary>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-[11px] leading-relaxed text-muted">
          <li>Captain creates the team in a division and pays the flat team fee via Paystack (one payment per team).</li>
          <li>After payment is confirmed, share the team invite link (<code>/events/team-join/:token</code>) with teammates.</li>
          <li>Teammates sign in to goodStat and accept the invite into the roster — minimum {7} players, maximum {10} including the coach.</li>
        </ol>
      </details>

      {!eventLocked && divisions.length > 0 && (
        <form onSubmit={handleCreateTeam} className="card space-y-3">
          <h3 className="type-section">Register a Team</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <select
              value={newDivision}
              onChange={(e) => setNewDivision(e.target.value)}
              className="min-h-11 rounded-xl border border-line bg-surface px-3 type-body text-fg"
              required
            >
              {divisions.map((d) => (
                <option key={d.id} value={d.division}>
                  {d.division.toUpperCase()} ({formatNaira(d.entry_fee_ngn)})
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newTeamName}
              onChange={(e) => setNewTeamName(e.target.value)}
              placeholder="Team name"
              maxLength={80}
              required
              className="min-h-11 rounded-xl border border-line bg-surface px-3 type-body text-fg"
            />
          </div>
          <button type="submit" disabled={busyId === 'create'} className="btn-strong min-h-11 w-full">
            {busyId === 'create' ? 'Creating…' : 'Create team registration'}
          </button>
          <p className="type-meta text-muted">
            You are not automatically added as a player or coach. Use your invite link after payment to join a slot.
          </p>
        </form>
      )}

      {myTeams.map((team) => {
        const players = team.members.filter((m) => m.role === 'player')
        const coach = team.members.find((m) => m.role === 'coach') ?? null
        const selfOnRoster = team.members.some((m) => m.user_id === currentUserId)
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
                  Awaiting payment confirmation ({formatNaira(team.amount_ngn)}). Teams are confirmed automatically when paid and the division has room.
                </p>
                <button
                  type="button"
                  disabled={busyId === 'checkout-' + team.id || team.amount_ngn <= 0}
                  onClick={() => handleCheckCheckout(team.id)}
                  className="btn-secondary min-h-11 w-full"
                >
                  {busyId === 'checkout-' + team.id
                    ? 'Opening Paystack…'
                    : team.amount_ngn > 0
                      ? 'Pay ' + formatNaira(team.amount_ngn) + ' with Paystack'
                      : 'Awaiting host confirmation'}
                </button>
                {divisions.length > 1 && !eventLocked && (
                  <div className="flex gap-2">
                    <select
                      value={divisionDrafts[team.id] ?? team.division}
                      onChange={(e) => setDivisionDrafts((prev) => ({ ...prev, [team.id]: e.target.value }))}
                      className="min-h-11 flex-1 rounded-xl border border-line bg-surface px-3 type-body text-fg"
                    >
                      {divisions.map((d) => (
                        <option key={d.id} value={d.division}>{d.division.toUpperCase()}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busyId === 'div-' + team.id}
                      onClick={() => handleChangeDivision(team.id)}
                      className="btn-secondary min-h-11 px-3"
                    >
                      Change division
                    </button>
                  </div>
                )}
              </div>
            )}

            {team.is_delegate && team.invite_token && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyInvite(team.invite_token!)}
                  className="btn-secondary min-h-11 flex-1"
                >
                  Copy invite link
                </button>
                <button
                  type="button"
                  disabled={busyId === 'regen-' + team.id}
                  onClick={() => handleRegenerateInvite(team.id)}
                  className="btn-quiet min-h-11 px-3"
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
                  className="min-h-11 flex-1 rounded-xl border border-line bg-surface px-3 type-body text-fg"
                  aria-label="Rename team"
                />
                <button
                  type="button"
                  disabled={busyId === 'rename-' + team.id}
                  onClick={() => handleRename(team.id)}
                  className="btn-secondary min-h-11 px-3"
                >
                  Rename
                </button>
              </div>
            )}

            {team.members.length > 0 && (
              <ul className="divide-y divide-line">
                {team.members.map((m) => (
                  <li key={m.id} className="flex min-h-11 items-center justify-between gap-2 py-2">
                    <span className="type-body text-fg">
                      {m.display_name}{' '}
                      <span className="type-meta uppercase text-muted">· {m.role}</span>
                    </span>
                    {team.is_delegate && !eventLocked && m.user_id !== currentUserId && (
                      <button
                        type="button"
                        disabled={busyId === 'rm-' + team.id + '-' + m.user_id}
                        onClick={() => handleRemoveMember(team.id, m.user_id)}
                        className="btn-quiet min-h-11 px-2 text-bad"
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
                className="btn-secondary min-h-11 w-full"
              >
                Leave roster{team.is_delegate ? ' (keep manager rights)' : ''}
              </button>
            )}
          </div>
        )
      })}

      {canManageEvent && (
        <div className="card space-y-4">
          <h3 className="type-section">Organizer: Divisions & Exceptions</h3>

          <form onSubmit={handleUpsertDivision} className="space-y-2">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <input
                type="text"
                value={divInput}
                onChange={(e) => setDivInput(e.target.value)}
                placeholder="Division (e.g. male)"
                maxLength={40}
                required
                className="min-h-11 rounded-xl border border-line bg-surface px-3 type-body text-fg"
              />
              <input
                type="number"
                min={1}
                max={512}
                value={capInput}
                onChange={(e) => setCapInput(e.target.value)}
                placeholder="Team cap"
                aria-label="Division team cap"
                required
                className="min-h-11 rounded-xl border border-line bg-surface px-3 type-body text-fg"
              />
              <input
                type="number"
                min={0}
                value={feeInput}
                onChange={(e) => setFeeInput(e.target.value)}
                placeholder="Fee (NGN)"
                aria-label="Division fee NGN"
                required
                className="min-h-11 rounded-xl border border-line bg-surface px-3 type-body text-fg"
              />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <input
                type="number"
                min={7}
                max={10}
                value={minPlayersInput}
                onChange={(e) => setMinPlayersInput(e.target.value)}
                placeholder="Min players"
                aria-label="Division min players"
                required
                className="min-h-11 rounded-xl border border-line bg-surface px-3 type-body text-fg"
              />
              <input
                type="number"
                min={7}
                max={10}
                value={maxPlayersInput}
                onChange={(e) => setMaxPlayersInput(e.target.value)}
                placeholder="Max players"
                aria-label="Division max players"
                required
                className="min-h-11 rounded-xl border border-line bg-surface px-3 type-body text-fg"
              />
              <label className="flex min-h-11 items-center gap-2 px-1 type-meta text-fg">
                <input
                  type="checkbox"
                  checked={coachCountsInput}
                  onChange={() => setCoachCountsInput(true)}
                />
                Coach counts in cap
              </label>
            </div>
            <button type="submit" disabled={busyId === 'div-save'} className="btn-strong min-h-11 w-full">
              Save division
            </button>
          </form>

          <div className="grid grid-cols-2 gap-2">
            <select
              value={filterDivision}
              onChange={(e) => setFilterDivision(e.target.value)}
              className="min-h-11 rounded-xl border border-line bg-surface px-3 type-body text-fg"
            >
              <option value="">All divisions</option>
              {divisions.map((d) => (
                <option key={d.id} value={d.division}>{d.division.toUpperCase()}</option>
              ))}
            </select>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value as TeamPaymentStatus | '')}
              className="min-h-11 rounded-xl border border-line bg-surface px-3 type-body text-fg"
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
                        className="min-h-11 flex-1 rounded-xl border border-line bg-surface px-3 type-body text-fg"
                      />
                      <button
                        type="button"
                        disabled={busyId === 'pay-' + t.id}
                        onClick={() => handleConfirmPayment(t.id)}
                        className="btn-secondary min-h-11 px-3"
                      >
                        Confirm paid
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
                      className="min-h-11 flex-1 rounded-xl border border-line bg-surface px-3 type-body text-fg"
                    />
                    <button
                      type="button"
                      disabled={busyId === 'note-' + t.id}
                      onClick={() => handleSaveNote(t.id)}
                      className="btn-quiet min-h-11 px-3"
                    >
                      Save note
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
