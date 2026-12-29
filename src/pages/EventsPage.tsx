import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { createEventLocal, db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { BackButton } from '../components/BackButton'
import { PendingEventInvitesBanner } from '../components/PendingEventInvitesBanner'
import { computeEventPool, formatNaira, matchesOrganizerInvite, normalizeContact } from '../lib/events'
import type { EventOrganizer, GoodstatEvent } from '../lib/types'
import { CourtPickerField, type CourtChoice } from '../components/CourtPickerSheet'
import { CompetitionRulesFields } from '../components/CompetitionRulesFields'
import { EventBannerField } from '../components/EventBannerField'
import { usePagedList, type PageCursor } from '../lib/listPaging'
import { loadEventsPage, type PagedEvent } from '../lib/eventsPaging'
import { ListLoadMore } from '../components/ListLoadMore'
import { EMPTY_COMPETITION_RULES_DRAFT, validateCompetitionRulesDraft, type CompetitionRulesDraft, type CompetitionRulesErrors } from '../lib/competitionRules'

type EventFilter = 'all' | 'open' | 'hosting' | 'registered'

function defaultEventDateInput(): string {
  const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
  d.setHours(9, 0, 0, 0)
  const pad = (n: number) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}

export function EventsPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { let alive = true; void getLocalUserId(user?.id ?? null).then((id) => { if (alive) setUid(id) }); return () => { alive = false } }, [user?.id])

  const profile = useLiveQuery(() => (uid ? db.profiles.get(uid) : undefined), [uid])
  // Pending co-organizer invites for this user, read through the invitee indexes (not the full table).
  const organizers = useLiveQuery(async () => {
    const rows = new Map<string, EventOrganizer>()
    if (uid) for (const o of await db.event_organizers.where('invitee_user_id').equals(uid).toArray()) rows.set(o.id, o)
    for (const contact of [user?.email, profile?.handle]) {
      if (!contact) continue
      const norm = normalizeContact(contact)
      for (const c of new Set([norm, '@' + norm])) {
        for (const o of await db.event_organizers.where('invitee_contact').equals(c).toArray()) rows.set(o.id, o)
      }
    }
    return [...rows.values()]
  }, [uid, user?.email, profile?.handle], [])

  const [filter, setFilter] = useState<EventFilter>('all')
  const [createOpen, setCreateOpen] = useState(false)
  const [showOptional, setShowOptional] = useState(false)

  // Create form state
  const [title, setTitle] = useState('')
  const [courtChoice, setCourtChoice] = useState<CourtChoice | null>(null)
  const court = courtChoice?.name ?? ''
  const [eventDate, setEventDate] = useState(defaultEventDateInput)
  const [fee, setFee] = useState('5000')
  const [maxPlayers, setMaxPlayers] = useState('24')
  const [jerseyNotes, setJerseyNotes] = useState('')
  const [bankInfo, setBankInfo] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [rulesDraft, setRulesDraft] = useState<CompetitionRulesDraft>(EMPTY_COMPETITION_RULES_DRAFT)
  const [rulesErrors, setRulesErrors] = useState<CompetitionRulesErrors>({})
  const [bannerUrl, setBannerUrl] = useState<string | null>(null)

  const identity = useMemo(() => ({
    userId: uid,
    email: user?.email ?? null,
    handle: profile?.handle ?? null,
  }), [uid, user?.email, profile?.handle])


  const pendingInvites = useMemo(
    () => organizers.filter((o) => !o.deleted_at && o.invite_status === 'pending' && matchesOrganizerInvite(o, identity)),
    [organizers, identity],
  )

  // Batch loading: first 10 events from local Dexie, then the next 10 near the bottom.
  const loadPage = useCallback(
    (cursor: PageCursor | null) => loadEventsPage(cursor, filter, uid, identity),
    [filter, uid, identity],
  )
  const paged = usePagedList<PagedEvent>(loadPage, filter + '|' + (uid ?? '') + '|' + (identity.email ?? '') + '|' + (identity.handle ?? ''))
  const filteredEvents = paged.items

  const inviteEventIds = pendingInvites.map((o) => o.event_id).join('|')
  const inviteEvents = useLiveQuery(
    () => db.events.bulkGet(inviteEventIds ? inviteEventIds.split('|') : []),
    [inviteEventIds],
    [],
  )
  const eventsById = useMemo(
    () => new Map(inviteEvents.filter((e) => e != null && !e.deleted_at).map((e) => [e!.id, e! as GoodstatEvent])),
    [inviteEvents],
  )

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    setErr(null)
    if (!title.trim()) { setErr('Give your event a title.'); return }
    if (!court.trim()) { setErr('Enter the court or venue name.'); return }
    const parsedFee = Number(fee || '0')
    const parsedMax = Number(maxPlayers || '24')
    if (!Number.isFinite(parsedFee) || parsedFee < 0) { setErr('Registration fee must be 0 or more.'); return }
    if (!Number.isFinite(parsedMax) || parsedMax < 2) { setErr('Capacity must be at least 2 players.'); return }
    const rulesCheck = validateCompetitionRulesDraft(rulesDraft)
    setRulesErrors(rulesCheck.errors)
    if (!rulesCheck.ok || !rulesCheck.rules) { setErr('Check the competition rules below.'); return }

    setCreating(true)
    try {
      const actor = await getLocalUserId(user?.id ?? null)
      const hostName = profile?.display_name?.trim() || (profile?.handle ? '@' + profile.handle : null) || user?.email?.split('@')[0] || 'Host'
      const isoDate = eventDate ? new Date(eventDate).toISOString() : new Date().toISOString()
      const created = await createEventLocal({
        host_user_id: actor,
        host_name: hostName,
        title,
        court_name: court,
        event_date: isoDate,
        registration_fee_ngn: parsedFee,
        max_players: parsedMax,
        jersey_notes: jerseyNotes,
        bank_account_info: bankInfo,
        competition_rules: rulesCheck.rules,
        banner_url: bannerUrl,
      })
      setCreateOpen(false)
      setTitle('')
      setCourtChoice(null)
      setJerseyNotes('')
      setBankInfo('')
      setRulesDraft(EMPTY_COMPETITION_RULES_DRAFT)
      setRulesErrors({})
      setBannerUrl(null)
      navigate('/events/' + created.id)
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Could not create event.')
    } finally {
      setCreating(false)
    }
  }

  return (
    <section className="space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <BackButton to="/" />
          <h1 className="page-title truncate">Events</h1>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen((v) => !v)}
          data-testid="toggle-create-event"
          className="btn-brand inline-flex h-9 min-h-0 shrink-0 items-center gap-1.5 !rounded-full px-3.5 text-xs"
        >
          {createOpen ? 'Close' : '+ Launch Event'}
        </button>
      </div>

      <PendingEventInvitesBanner
        invites={pendingInvites}
        eventsById={eventsById}
        responderUserId={uid}
      />

      {createOpen && (
        <form onSubmit={handleCreate} noValidate data-testid="create-event-form" className="card space-y-3.5">
          <div>
            <h2 className="section-title">Launch a Competition Event</h2>
            <p className="mt-0.5 text-xs text-muted">
              Collect registrations, issue reg numbers, and invite co-organizers.
            </p>
          </div>

          <EventBannerField value={bannerUrl} onChange={setBannerUrl} userId={uid} />

          <label className="block text-xs font-semibold text-muted">
            Event title
            <input
              className="input mt-1 min-h-10 text-sm font-normal"
              placeholder="e.g. goodStat Lagos Launch Cup"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
          </label>

          <CourtPickerField
            label="Court / Venue"
            required
            placeholder="Select basketball court"
            value={courtChoice}
            onChange={setCourtChoice}
            testId="event-court-picker-field"
          />

          <label className="block text-xs font-semibold text-muted">
            Date &amp; time
            <input
              type="datetime-local"
              className="input mt-1 min-h-10 text-sm font-normal"
              value={eventDate}
              onChange={(e) => setEventDate(e.target.value)}
              required
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-muted">
              Fee (₦ NGN)
              <input
                type="number"
                min={0}
                step={500}
                className="input mt-1 min-h-10 text-sm font-normal tabular-nums"
                value={fee}
                onChange={(e) => setFee(e.target.value)}
              />
            </label>
            <label className="block text-xs font-semibold text-muted">
              Max players
              <input
                type="number"
                min={2}
                max={500}
                className="input mt-1 min-h-10 text-sm font-normal tabular-nums"
                value={maxPlayers}
                onChange={(e) => setMaxPlayers(e.target.value)}
              />
            </label>
          </div>

          <CompetitionRulesFields
            value={rulesDraft}
            errors={rulesErrors}
            onChange={(next) => { setRulesDraft(next); if (Object.keys(rulesErrors).length) setRulesErrors({}) }}
          />

          <button
            type="button"
            onClick={() => setShowOptional((v) => !v)}
            className="flex h-8 items-center text-xs font-bold text-brand hover:underline"
          >
            {showOptional ? '− Hide jersey & payment details' : '+ Jersey, gear & transfer details (optional)'}
          </button>

          {showOptional && (
            <div className="space-y-3 rounded-xl border border-line bg-surface-2/50 p-3">
              <label className="block text-xs font-semibold text-muted">
                Jersey / gear notes
                <textarea
                  rows={2}
                  className="input mt-1 text-sm font-normal"
                  placeholder="e.g. Custom burgundy & white reversible jerseys included once 20 players pay"
                  value={jerseyNotes}
                  onChange={(e) => setJerseyNotes(e.target.value)}
                />
              </label>
              <label className="block text-xs font-semibold text-muted">
                Manual transfer details (fallback before Paystack)
                <input
                  className="input mt-1 min-h-10 text-sm font-normal"
                  placeholder="e.g. GTBank · 0123456789 · Geosan NexGen"
                  value={bankInfo}
                  onChange={(e) => setBankInfo(e.target.value)}
                />
              </label>
            </div>
          )}

          {err && <p className="text-xs font-semibold text-danger">{err}</p>}

          <button type="submit" disabled={creating} className="btn h-11 min-h-0 w-full text-sm">
            {creating ? 'Creating…' : 'Create Event & Open Registration'}
          </button>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Filter events">
        {([
          ['all', 'All'],
          ['open', 'Open'],
          ['hosting', 'Hosting'],
          ['registered', 'Registered'],
        ] as [EventFilter, string][]).map(([val, label]) => (
          <button
            key={val}
            type="button"
            role="tab"
            aria-selected={filter === val}
            onClick={() => setFilter(val)}
            className={
              'min-h-[32px] rounded-full px-3 text-xs font-bold transition-colors ' +
              (filter === val
                ? 'bg-brand-fill text-white'
                : 'border border-line bg-surface text-muted hover:text-fg')
            }
          >
            {label}
          </button>
        ))}
      </div>

      {paged.loading ? null : filteredEvents.length === 0 ? (
        <div className="card space-y-2 py-8 text-center">
          <p className="text-sm font-bold text-fg">No events here yet</p>
          <p className="text-xs text-muted">
            Tap <span className="font-semibold text-fg">+ Launch Event</span> to open registration, issue player numbers, and invite co-organizers.
          </p>
        </div>
      ) : (
        <ul className="space-y-3.5">
          {filteredEvents.map(({ event: ev, registrations: evRegs, organizers: evOrgs, checklist: evChk }) => {

            const pool = computeEventPool(ev, evRegs, evOrgs, evChk)
            const ownReg = evRegs.find((r) => !r.deleted_at && r.payment_status !== 'refunded' && r.user_id === uid)
            const isHost = Boolean(uid && ev.host_user_id === uid)
            const isCoOrg = evOrgs.some((o) => !o.deleted_at && o.invite_status === 'accepted' && matchesOrganizerInvite(o, identity))

            return (
              <li key={ev.id}>
                <Link
                  to={'/events/' + ev.id}
                  data-testid={'event-card-' + ev.id}
                  className="card block space-y-3 transition-colors hover:bg-surface-2/40"
                >
                  {ev.banner_url && (
                    <img
                      src={ev.banner_url}
                      alt=""
                      loading="lazy"
                      data-testid={'event-card-banner-' + ev.id}
                      className="aspect-[16/9] w-full rounded-xl object-cover"
                    />
                  )}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={
                          'inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ' +
                          (ev.status === 'open' && !pool.isFull
                            ? 'bg-ok/15 text-ok'
                            : 'bg-surface-2 text-muted')
                        }>
                          {pool.isFull && ev.status === 'open' ? 'Full' : ev.status}
                        </span>
                        {isHost && (
                          <span className="inline-flex items-center rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-bold text-brand">
                            Host
                          </span>
                        )}
                        {!isHost && isCoOrg && (
                          <span className="inline-flex items-center rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-bold text-brand">
                            Co-Organizer
                          </span>
                        )}
                        {ownReg && (
                          <span className="inline-flex items-center rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-bold text-fg tabular-nums">
                            {ownReg.registration_number}
                          </span>
                        )}
                      </div>
                      <p className="mt-1.5 text-base font-extrabold leading-snug tracking-tight text-fg truncate">
                        {ev.title}
                      </p>
                      <p className="mt-0.5 text-xs text-muted truncate">
                        {ev.court_name} · {new Date(ev.event_date).toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-extrabold text-fg tabular-nums">
                        {ev.registration_fee_ngn > 0 ? formatNaira(ev.registration_fee_ngn) : 'Free'}
                      </p>
                      {isHost && (
                        <>
                        <p className="mt-0.5 text-[11px] font-semibold text-muted tabular-nums">
                          {pool.totalRegistered}/{ev.max_players} spots
                        </p>
                        </>
                      )}
                    </div>
                  </div>

                  {isHost ? (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-muted tabular-nums">
                        <span>
                          {ev.registration_fee_ngn > 0
                            ? formatNaira(pool.collectedNgn) + ' / ' + formatNaira(pool.targetPoolNgn) + ' pool'
                            : pool.totalRegistered + ' registered'}
                        </span>
                        <span>
                          {pool.paidCount} paid · {pool.checklistCompletedCount}/{pool.checklistTotalCount} prep
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2">
                        <div
                          className="h-full rounded-full bg-brand-fill transition-all"
                          style={{ width: pool.collectionPct + '%' }}
                        />
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] font-semibold text-muted tabular-nums">{pool.checklistCompletedCount}/{pool.checklistTotalCount} prep</p>
                  )}
                </Link>
              </li>
            )
          })}
        </ul>
      )}
      {!paged.loading && filteredEvents.length > 0 && (
        <ListLoadMore sentinelRef={paged.sentinelRef} loadingMore={paged.loadingMore} done={paged.done} testId="events-load-more" />
      )}
    </section>
  )
}
