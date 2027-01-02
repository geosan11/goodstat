import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId, nowIso, saveProfileLocal } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { normalizeHandle, validateHandle } from '../lib/invites'
import { HANDLE_TAKEN_MSG, isHandleTaken } from '../lib/handleUniqueness'
import { isHooperProActive, isOrganizerActive, planSummaryLabel } from '../lib/plans'
import { UpgradeSheet } from '../components/UpgradeSheet'
import type { Position } from '../lib/types'
import { HeightInputs } from '../components/HeightInputs'
import { AvatarPicker } from '../components/AvatarPicker'
import { FeedbackForm } from '../components/FeedbackForm'
import { isValidHeightCm } from '../lib/height'
import { syncNow } from '../lib/sync'
import { verifyPaystackPayment } from '../lib/paystack'
import { LiveAlertsOptIn } from '../components/LiveAlertsOptIn'
import { CustomSelect } from '../components/CustomSelect'
import { BackButton } from '../components/BackButton'
import { SignOutButton } from '../components/SignOutButton'
import { VerificationSummary } from '../components/GameVerification'
import { computePlayerProfileStats, computePlayerShowcase } from '../lib/playerProfileStats'
import { PlayerShareCard } from '../components/PlayerShareCard'
import { computeCourtPlayerStandings, filterGamesByState } from '../lib/standings'
import { ThemeToggle } from '../components/ThemeToggle'
import { formatNaira } from '../lib/events'

export const PROFILE_SYNCED_MSG = 'Profile saved and synced.'
export const PROFILE_SYNC_FAILED_MSG = 'Saved on this device — cloud sync failed. Tap the cloud icon to retry.'
export const PROFILE_LOCAL_MSG = 'Profile saved on this device.'

const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C']

function profileInitials(name: string): string {
  const parts = name.replace(/^@/, '').trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return 'Y'
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1]?.[0] ?? '' : '')).toUpperCase()
}

export function ProfilePage() {
  const { user, session, configured } = useAuth()
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setUid) }, [user?.id])

  const profile = useLiveQuery(() => (uid ? db.profiles.get(uid) : undefined), [uid])
  const games = useLiveQuery(() => db.games.toArray(), []) ?? []
  const gamePlayers = useLiveQuery(() => db.game_players.toArray(), []) ?? []
  const gameEvents = useLiveQuery(() => db.game_events.toArray(), []) ?? []
  const teams = useLiveQuery(() => db.teams.toArray(), []) ?? []
  const teamMembers = useLiveQuery(() => db.team_members.toArray(), []) ?? []
  const events = useLiveQuery(() => db.events.toArray(), []) ?? []
  const eventRegs = useLiveQuery(() => db.event_registrations.toArray(), [], []) ?? []
  const myTickets = useLiveQuery(() => db.tickets.toArray(), [], []) ?? []

  const [handle, setHandle] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [position, setPosition] = useState<Position | ''>('')
  const [jersey, setJersey] = useState('')
  const [heightCm, setHeightCm] = useState<number | null>(null)
  const [avatar, setAvatar] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // Signature of the stored profile as last copied into the form. Re-hydrates when the
  // stored profile changes (e.g. the server profile pulled after sign-in arrives after
  // this page mounted with an empty local profile) unless the user has started editing.
  const [loaded, setLoaded] = useState<string | null>(null)
  const [edited, setEdited] = useState(false)
  const signature = profile
    ? JSON.stringify([profile.id, profile.updated_at, profile.handle, profile.display_name, profile.position, profile.jersey_number, profile.height_cm, profile.avatar_url])
    : null

  if (profile && signature && loaded !== signature && !edited) {
    setLoaded(signature)
    setHandle(profile.handle ?? '')
    setDisplayName(profile.display_name ?? '')
    setPosition(profile.position ?? '')
    setJersey(profile.jersey_number?.toString() ?? '')
    setHeightCm(profile.height_cm ?? null)
    setAvatar(profile.avatar_url ?? null)
  }

  const careerStats = useMemo(() => {
    if (!uid) return null
    return computePlayerProfileStats({
      playerKey: 'u:' + uid,
      games,
      gamePlayers,
      gameEvents,
      teams,
      profiles: profile ? [profile] : [],
      teamMembers,
    })
  }, [uid, games, gamePlayers, gameEvents, teams, profile, teamMembers])

  const showcase = useMemo(() => (careerStats ? computePlayerShowcase(careerStats) : null), [careerStats])

  function edit<T>(setter: (v: T) => void) {
    return (v: T) => { setEdited(true); setter(v) }
  }

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!uid) return
    const hErr = handle ? validateHandle(handle) : null
    if (hErr) { setMsg(hErr); return }
    if (handle && await isHandleTaken(handle, uid)) { setMsg(HANDLE_TAKEN_MSG); return }
    if (!isValidHeightCm(heightCm)) { setMsg('Height must be between 100 and 260 cm.'); return }
    const ts = nowIso()
    await saveProfileLocal({
      ...(profile ?? {}),
      id: uid,
      handle: handle ? normalizeHandle(handle) : null,
      display_name: displayName.trim() || null,
      position: position || null,
      jersey_number: jersey === '' ? null : Number(jersey),
      height_cm: heightCm,
      bio: profile?.bio ?? null,
      avatar_url: avatar,
      plan_tier: profile?.plan_tier ?? 'free',
      subscription_status: profile?.subscription_status ?? 'free',
      paystack_customer_code: profile?.paystack_customer_code ?? null,
      paystack_subscription_code: profile?.paystack_subscription_code ?? null,
      subscription_updated_at: profile?.subscription_updated_at ?? null,
      plan_code: profile?.plan_code ?? null,
      pro_expires_at: profile?.pro_expires_at ?? null,
      organizer_status: profile?.organizer_status ?? 'free',
      organizer_expires_at: profile?.organizer_expires_at ?? null,
      organizer_event_credits: profile?.organizer_event_credits ?? 0,
      created_at: profile?.created_at ?? ts,
      updated_at: ts,
    })
    if (!user) { setMsg(PROFILE_LOCAL_MSG); return }
    // Signed in: push the queued profile (including avatar_url) right away. One targeted
    // sync, no polling. The local Dexie write above already succeeded either way.
    setSaving(true)
    setMsg('Saving…')
    try {
      const res = await syncNow(undefined, { userId: user.id })
      const stillQueued = (await db.sync_queue.where('table').equals('profiles').filter((q) => q.record_id === uid).toArray())
      if (res && res.push.failed === 0 && stillQueued.length === 0) {
        setMsg(PROFILE_SYNCED_MSG)
      } else {
        const reason = stillQueued.find((q) => q.last_error)?.last_error
        setMsg(PROFILE_SYNC_FAILED_MSG + (reason ? ' (' + reason + ')' : ''))
      }
    } catch (e) {
      // syncNow rethrows pull-stage errors. If our profile row left the queue, the push
      // itself succeeded and the profile is on the server.
      const left = await db.sync_queue.where('table').equals('profiles').filter((q) => q.record_id === uid).count()
      if (left === 0 && (await db.profiles.get(uid))?._dirty === 0) {
        setMsg(PROFILE_SYNCED_MSG)
      } else {
        const reason = e instanceof Error ? e.message : String(e)
        setMsg(PROFILE_SYNC_FAILED_MSG + (reason ? ' (' + reason + ')' : ''))
      }
    } finally {
      setSaving(false)
    }
  }

  const isEmpty = !profile || (!profile.handle && !profile.display_name)
  const profileEmail = user?.email?.toLowerCase() ?? null
  const myTeamRows = uid
    ? teams.filter((t) => t.owner_id === uid || teamMembers.some((m) => m.team_id === t.id && m.user_id === uid))
    : []
  const eventTitleById = new Map((events ?? []).map((e) => [e.id, e.title]))
  const myPassRows = (eventRegs ?? []).filter((r) => !r.deleted_at && uid && r.user_id === uid)
  const myTicketRows = (myTickets ?? []).filter((t) => !t.deleted_at && t.payment_status === 'paid' && t.ticket_type !== 'TEAM' && (t.user_id === uid || (profileEmail && t.attendee_email?.toLowerCase() === profileEmail)))
  const pro = isHooperProActive(profile)
  const organizer = isOrganizerActive(profile)
  const [upgradeOpen, setUpgradeOpen] = useState(false)
  const [searchParams, setSearchParams] = useSearchParams()
  const [billingCallbackMsg, setBillingCallbackMsg] = useState<string | null>(null)

  useEffect(() => {
    if (searchParams.get('billing') !== 'callback') return
    const reference = searchParams.get('reference') || searchParams.get('trxref')
    const next = new URLSearchParams(searchParams)
    next.delete('billing')
    next.delete('plan')
    next.delete('reference')
    next.delete('trxref')
    setSearchParams(next, { replace: true })
    setBillingCallbackMsg('Confirming your upgrade with Paystack…')
    let alive = true
    void (async () => {
      if (reference && user) {
        const res = await verifyPaystackPayment(session?.access_token ?? null, reference)
        if (!alive) return
        if (!res.ok) {
          setBillingCallbackMsg(res.error ?? 'Could not verify your payment yet. If you were charged, keep reference ' + reference + ' and tap Sync.')
        } else if (res.paid === false) {
          setBillingCallbackMsg('Paystack has not confirmed this payment yet. If you completed payment, your plan will update shortly.')
        } else {
          setBillingCallbackMsg(
            res.reason === 'amount_mismatch' || res.reason === 'unsupported_currency' || res.reason === 'not_settled'
              ? 'Paystack flagged this payment for review. Contact support with reference ' + reference + '.'
              : res.updated || res.duplicate
                ? 'Payment confirmed — your plan is updated.'
                : 'Payment received — your plan will update shortly.',
          )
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
  const c = careerStats?.career
  const shareRanks = useMemo(() => {
    if (!uid) return { courtRank: null as number | null, stateRank: null as number | null }
    const key = 'u:' + uid
    const court = profile?.home_court?.trim()
    const courtRows = computeCourtPlayerStandings(
      games,
      gamePlayers,
      gameEvents,
      court || null,
      { profiles: profile ? [profile] : [] },
    )
    const courtIdx = courtRows.findIndex((row) => row.key === key || row.userId === uid)
    const stateGames = filterGamesByState(games, profile?.state || null)
    const stateRows = computeCourtPlayerStandings(
      stateGames,
      gamePlayers,
      gameEvents,
      null,
      { profiles: profile ? [profile] : [] },
    )
    const stateIdx = stateRows.findIndex((row) => row.key === key || row.userId === uid)
    return {
      courtRank: courtIdx >= 0 ? courtIdx + 1 : null,
      stateRank: stateIdx >= 0 ? stateIdx + 1 : null,
    }
  }, [uid, profile, games, gamePlayers, gameEvents])

  return (
    <section className="space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2" data-testid="profile-header-actions">
        <BackButton to="/" />
      </div>
      <div className="flex items-center justify-between gap-2">
        <h1 className="page-title">{isEmpty ? 'Set up your player profile' : 'Profile'}</h1>
        <span
          data-testid="profile-registration-status"
          className={
            'shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase tracking-wider ' +
            (isEmpty ? 'bg-warn/15 text-warn' : 'bg-ok/15 text-ok')
          }
        >
          {isEmpty ? 'Profile incomplete' : 'Registered'}
        </span>
      </div>
      {/* Upgraded Identity Card with Playstyle Tag & compact PPG · RPG · APG · FG% mini-strip */}
      <div className="card !p-0 overflow-hidden" data-testid="profile-identity-card">
        <div
          aria-hidden
          className="h-1 w-full bg-[#e63d3a]"
        />
        <div className="flex items-center gap-3 p-3.5">
          {avatar ? (
            <img src={avatar} alt="" className="h-12 w-12 shrink-0 rounded-full border-2 border-brand/40 object-cover shadow-sm" />
          ) : (
            <span aria-hidden className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2 border-brand/40 bg-[#e63d3a] text-base font-black text-white shadow-sm">
              {profileInitials(displayName || handle || 'You')}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="min-w-0 truncate text-base font-black tracking-tight text-fg">{displayName || (handle ? '@' + handle : 'You')}</p>
              {showcase && (
                <span
                  data-testid="profile-playstyle-tag"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-extrabold text-brand"
                >
                  <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-brand-fill" />
                  {showcase.playstyle.label}
                </span>
              )}
            </div>
            <div className="mt-1 flex items-center justify-between gap-2">
              <p className="min-w-0 truncate text-xs text-muted">
                {[handle ? '@' + handle : null, position || null, jersey ? '#' + jersey : null].filter(Boolean).join(' · ') || 'Player profile'}
              </p>
              <Link
                to={uid ? '/players/' + encodeURIComponent('u:' + uid) : '/players'}
                data-testid="profile-player-stats-link"
                className="inline-flex min-h-9 shrink-0 items-center rounded-full border border-line bg-surface px-3 text-xs font-bold text-fg transition-colors hover:bg-surface-2"
              >
                Match Log →
              </Link>
            </div>
          </div>
        </div>

        {/* Compact PPG · RPG · APG · FG% mini-strip */}
        <div
          className="grid grid-cols-4 bg-surface-2/45 text-center tabular-nums"
          data-testid="profile-mini-stats"
        >
          <div className="px-1.5 py-2">
            <p className="text-sm font-black leading-none text-fg">{c ? c.averages.pts.toFixed(1) : '0.0'}</p>
            <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-muted">PPG</p>
          </div>
          <div className="px-1.5 py-2">
            <p className="text-sm font-black leading-none text-fg">{c ? c.averages.reb.toFixed(1) : '0.0'}</p>
            <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-muted">RPG</p>
          </div>
          <div className="px-1.5 py-2">
            <p className="text-sm font-black leading-none text-fg">{c ? c.averages.ast.toFixed(1) : '0.0'}</p>
            <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-muted">APG</p>
          </div>
          <div className="px-1.5 py-2">
            <p className="text-sm font-black leading-none text-fg">
              {c && c.shooting.fgPct !== null ? c.shooting.fgPct.toFixed(1) + '%' : '–'}
            </p>
            <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-muted">FG%</p>
          </div>
        </div>
        {careerStats && <VerificationSummary games={careerStats.matches} className="px-3.5 py-2" />}
      </div>

      {isEmpty && <p className="text-xs text-muted">Pick a handle so team owners can invite you. You can change everything later.</p>}

      {/* Main job: My Team, My Pass, My Tickets */}
      <section className="space-y-2" data-testid="profile-my-section">
        <h2 className="type-section text-fg">My Team, Pass &amp; Tickets</h2>
        <div className="card space-y-3">
          <div className="flex items-center justify-between gap-2" data-testid="profile-my-team">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted">My Team</p>
              {myTeamRows.length > 0 ? (
                <p className="truncate text-sm font-extrabold text-fg">{myTeamRows.slice(0, 3).map((t) => t.name).join(', ')}{myTeamRows.length > 3 ? ' +' + (myTeamRows.length - 3) : ''}</p>
              ) : (
                <p className="text-xs text-muted">No team yet.</p>
              )}
            </div>
            <Link to="/teams" className="link-quiet shrink-0 text-xs">{myTeamRows.length > 0 ? 'View team →' : 'Find team →'}</Link>
          </div>

          <div className="border-t border-line pt-3" id="passes" data-testid="profile-my-passes">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted">My Pass</p>
              {myPassRows.length > 3 && (
                <Link to="/profile?tab=passes" className="link-quiet shrink-0 text-xs">View all →</Link>
              )}
            </div>
            {myPassRows.length === 0 ? (
              <p className="mt-0.5 text-xs text-muted">No event pass yet. Register a team to get one.</p>
            ) : (
              <ul className="mt-1 space-y-1">
                {myPassRows.slice(0, 3).map((r) => (
                  <li key={r.id}>
                    <Link to={'/events/' + r.event_id} className="flex min-h-10 items-center justify-between gap-2 text-xs">
                      <span className="min-w-0">
                        <span className="block truncate font-bold text-fg">{eventTitleById.get(r.event_id) ?? 'Event'}</span>
                        <span className="block font-mono text-[10px] text-muted">{r.player_name} · {r.registration_number}</span>
                      </span>
                      <span className={'shrink-0 font-bold ' + (r.payment_status === 'paid' ? 'text-ok' : 'text-warn')}>
                        {r.payment_status === 'paid' ? 'Paid' : 'Pending'}
                      </span>
                    </Link>
                  </li>
                ))}
                {myPassRows.length > 3 && (
                  <li>
                    <Link to="/profile?tab=passes" className="link-quiet text-xs">+ {myPassRows.length - 3} more passes →</Link>
                  </li>
                )}
              </ul>
            )}
          </div>

          <div className="border-t border-line pt-3" id="tickets" data-testid="profile-my-tickets">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted">My Tickets</p>
              {myTicketRows.length > 3 && (
                <Link to="/profile?tab=tickets" className="link-quiet shrink-0 text-xs">View all →</Link>
              )}
            </div>
            {myTicketRows.length === 0 ? (
              <p className="mt-0.5 text-xs text-muted">No event tickets yet.</p>
            ) : (
              <ul className="mt-1 space-y-1">
                {myTicketRows.slice(0, 3).map((t) => (
                  <li key={t.id}>
                    <Link to={'/events/' + t.event_id} className="flex min-h-10 items-center justify-between gap-2 text-xs">
                      <span className="min-w-0">
                        <span className="block truncate font-bold text-fg">{eventTitleById.get(t.event_id) ?? 'Event'}</span>
                        <span className="block truncate text-[10px] text-muted">{t.attendee_name} · {t.ticket_type.replace(/_/g, ' ')}</span>
                      </span>
                      <span className="shrink-0 font-semibold text-muted tabular-nums">{formatNaira(t.amount_ngn)}</span>
                    </Link>
                  </li>
                ))}
                {myTicketRows.length > 3 && (
                  <li>
                    <Link to="/profile?tab=tickets" className="link-quiet text-xs">+ {myTicketRows.length - 3} more tickets →</Link>
                  </li>
                )}
              </ul>
            )}
          </div>
        </div>
      </section>

      <div className="card flex items-center justify-between gap-3" data-testid="profile-share-card-link">
        <div className="min-w-0">
          <p className="text-sm font-bold text-fg">Share your player card</p>
          <p className="text-[11px] text-muted">Your 9:16 story-ready card with stats, ranks & photo</p>
        </div>
        <Link
          to={uid ? '/players/' + encodeURIComponent('u:' + uid) : '/players'}
          className="btn-secondary min-h-10 shrink-0 px-3 text-xs"
          data-testid="profile-view-share-card"
        >
          View Share Card →
        </Link>
      </div>
      <details className="card group" data-testid="profile-share-card-disclosure">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 select-none">
          <div>
            <p className="text-sm font-bold text-fg">Share your player card</p>
            <p className="text-[11px] text-muted">Your 9:16 story-ready card with stats, ranks & photo</p>
          </div>
          <span aria-hidden className="text-xs text-muted transition-transform group-open:rotate-180">▾</span>
        </summary>
        <div className="mt-3">
          <PlayerShareCard
            name={displayName || (handle ? '@' + handle : 'You')}
            username={handle || profile?.handle}
            jerseyNumber={jersey === '' ? profile?.jersey_number ?? null : Number(jersey)}
            position={position || profile?.position}
            role={profile?.role}
            heightCm={heightCm ?? profile?.height_cm}
            weightKg={profile?.weight_kg}
            homeCourt={profile?.home_court}
            state={profile?.state}
            photoUrl={avatar ?? profile?.avatar_url}
            courtRank={shareRanks.courtRank}
            stateRank={shareRanks.stateRank}
            ppg={c?.gamesPlayed ? c.averages.pts : null}
            rpg={c?.gamesPlayed ? c.averages.reb : null}
            apg={c?.gamesPlayed ? c.averages.ast : null}
            onPhoto={async (dataUrl) => {
              setAvatar(dataUrl)
              if (!uid) return
              const ts = nowIso()
              await saveProfileLocal({
                ...(profile ?? {}),
                id: uid,
                handle: profile?.handle ?? (handle ? handle : null),
                display_name: profile?.display_name ?? (displayName.trim() || null),
                position: profile?.position ?? (position || null),
                jersey_number: profile?.jersey_number ?? null,
                height_cm: profile?.height_cm ?? heightCm,
                bio: profile?.bio ?? null,
                avatar_url: dataUrl,
                plan_tier: profile?.plan_tier ?? 'free',
                subscription_status: profile?.subscription_status ?? 'free',
                paystack_customer_code: profile?.paystack_customer_code ?? null,
                paystack_subscription_code: profile?.paystack_subscription_code ?? null,
                subscription_updated_at: profile?.subscription_updated_at ?? null,
                created_at: profile?.created_at ?? ts,
                updated_at: ts,
              })
            }}
          />
        </div>
      </details>
      <details className="card group" data-testid="profile-edit-details">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 select-none">
          <div>
            <p className="text-sm font-bold text-fg">Edit profile details</p>
            <p className="text-[11px] text-muted">Handle, name, position, height and photo.</p>
          </div>
          <span aria-hidden className="text-xs text-muted transition-transform group-open:rotate-180">▾</span>
        </summary>
        <form onSubmit={(e) => void save(e)} className="mt-3 space-y-3">
          <AvatarPicker value={avatar} onChange={edit(setAvatar)} />
          <label className="block text-xs font-semibold text-muted">Handle
            <input className="input" placeholder="e.g. fadeaway_g" value={handle} onChange={(e) => edit(setHandle)(e.target.value)} autoCapitalize="none" />
          </label>
          <label className="block text-xs font-semibold text-muted">Display name
            <input className="input" value={displayName} onChange={(e) => edit(setDisplayName)(e.target.value)} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-muted">Position
              <CustomSelect
                value={position}
                onChange={(v) => edit(setPosition)(v as Position | '')}
                options={[{ value: '', label: '–' }, ...POSITIONS.map((p) => ({ value: p, label: p }))]}
              />
            </label>
            <label className="block text-xs font-semibold text-muted">Jersey #
              <input className="input" type="number" min={0} max={99} inputMode="numeric" value={jersey} onChange={(e) => edit(setJersey)(e.target.value)} />
            </label>
          </div>
          <HeightInputs valueCm={heightCm} onChange={edit(setHeightCm)} idPrefix="profile-height" />
          <button className="btn w-full" type="submit" disabled={saving || !uid}>{saving ? 'Saving…' : 'Save profile'}</button>
          {msg && <p role="status" className="text-xs font-semibold">{msg}</p>}
          <Link to="/onboarding" className="link-quiet inline-flex min-h-9 items-center text-sm">Update onboarding</Link>
        </form>
      </details>

      <details className="card group" data-testid="profile-appearance-disclosure">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 select-none">
          <div>
            <p className="text-sm font-bold text-fg">Appearance</p>
            <p className="text-[11px] text-muted">Light or dark theme for the whole app.</p>
          </div>
          <span aria-hidden className="text-xs text-muted transition-transform group-open:rotate-180">▾</span>
        </summary>
        <div className="mt-3">
          <ThemeToggle />
        </div>
      </details>

      <details className="card group" data-testid="profile-organizer-tools">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 select-none">
          <div>
            <p className="text-sm font-bold text-fg">Organizer tools</p>
            <p className="text-[11px] text-muted">Launch, host or manage events.</p>
          </div>
          <span aria-hidden className="text-xs text-muted transition-transform group-open:rotate-180">▾</span>
        </summary>
        <div className="mt-3 grid gap-2">
          <Link to="/events" className="btn-secondary inline-flex min-h-11 items-center justify-center text-xs">My events</Link>
          <Link to="/events?create=1" className="btn-primary inline-flex min-h-11 items-center justify-center text-xs" data-testid="profile-create-event">Create Event</Link>
          <Link to="/highlights?add=1" className="link-quiet inline-flex min-h-10 items-center text-xs">+ Add Highlight</Link>
        </div>
      </details>

      {billingCallbackMsg && (
        <div role="status" data-testid="billing-callback-banner" className="flex items-center justify-between gap-2 rounded-2xl border border-brand/30 bg-brand-soft px-3.5 py-2.5 text-xs font-semibold text-fg">
          <span>{billingCallbackMsg}</span>
          <button
            type="button"
            onClick={() => setBillingCallbackMsg(null)}
            aria-label="Dismiss upgrade confirmation notice"
            className="shrink-0 rounded-full px-2 py-0.5 text-[11px] font-black text-brand"
          >
            ✕
          </button>
        </div>
      )}

      <details className="card group" data-testid="profile-billing-disclosure">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 select-none">
          <div>
            <p className="text-sm font-bold text-fg">Plan &amp; Upgrade</p>
            <p className="text-[11px] text-muted">View your plan, manage subscription &amp; upgrade options.</p>
          </div>
          <span aria-hidden className="text-xs text-muted transition-transform group-open:rotate-180">▾</span>
        </summary>
        <div className="mt-3">
          <div className="card flex flex-wrap items-center justify-between gap-3" data-testid="profile-billing-card">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <p className={'text-xs font-extrabold ' + (pro || organizer ? 'text-ok' : 'text-fg')}>
                  Plan: {planSummaryLabel(profile)}
                </p>
                {pro && (
                  <span className="inline-flex items-center rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-extrabold text-brand">
                    Verified Hooper
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-muted">
                {pro || organizer
                  ? 'Active paid perks unlocked alongside free unlimited pickup tracking.'
                  : 'Unlimited pickup Quick-Log, full game history &amp; 9:16 Share Cards are Free forever.'}
              </p>
            </div>
            <button
              type="button"
              data-testid="open-upgrade-sheet-btn"
              onClick={() => setUpgradeOpen(true)}
              className="btn-brand min-h-9 shrink-0 px-3.5 text-xs font-black"
            >
              {pro && organizer ? 'Manage Plans' : 'View Plans &amp; Upgrade'}
            </button>
          </div>
          <UpgradeSheet open={upgradeOpen} onClose={() => setUpgradeOpen(false)} />
        </div>
      </details>

      {/* Progressive disclosure for secondary settings so /profile stays calm and scannable */}
      <details className="card group" data-testid="profile-alerts-disclosure">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 select-none">
          <div>
            <p className="text-sm font-bold text-fg">Live alerts &amp; notifications</p>
            <p className="text-[11px] text-muted">Choose when goodStat notifies you about followed courts &amp; teams.</p>
          </div>
          <span aria-hidden className="text-xs text-muted transition-transform group-open:rotate-180">▾</span>
        </summary>
        <div className="mt-3">
          <LiveAlertsOptIn />
        </div>
      </details>

      <details className="card group" data-testid="profile-feedback-disclosure">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 select-none">
          <div>
            <p className="text-sm font-bold text-fg">Send feedback</p>
            <p className="text-[11px] text-muted">Report a bug or suggest a feature.</p>
          </div>
          <span aria-hidden className="text-xs text-muted transition-transform group-open:rotate-180">▾</span>
        </summary>
        <div className="mt-3">
          <FeedbackForm />
        </div>
      </details>

      {configured && (
        <div className="mt-6 space-y-2 border-t border-line pt-4" data-testid="profile-signout-section">
          <p className="truncate text-xs font-semibold text-muted">{user ? user.email : 'Not signed in'}</p>
          {user ? <SignOutButton /> : <Link to="/auth" className="btn-secondary inline-flex min-h-11 w-full items-center justify-center text-xs">Sign in</Link>}
        </div>
      )}
    </section>
  )
}
