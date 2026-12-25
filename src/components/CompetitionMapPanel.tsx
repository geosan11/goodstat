import { FollowButton } from './FollowButton'
import { courtTargetId } from '../lib/followsAndAlerts'
import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, updateGameLocal, upsertCompetitionCheckinLocal } from '../db/dexie'
import { useCompetitionCheckinsRealtime } from '../lib/realtime'
import {
  DEFAULT_ARRIVAL_BUFFER_MINS,
  DEFAULT_TRAFFIC_LEVEL,
  TRAFFIC_LABELS,
  buildGoogleMapsDirectionsUrl,
  calculateLeaveByTime,
  fetchOsrmRoute,
  filterVisibleCheckins,
  formatEtaDuration,
  formatShortClockTime,
  isNearCourt,
  normalizeArrivalBuffer,
  normalizeTrafficLevel,
  shouldRefreshCheckin,
  type CheckinViewer,
} from '../lib/competitionMap'
import type { CompetitionCheckin, Game, GamePlayer, Side } from '../lib/types'
import { CourtMapView } from './CourtMapView'
import { CourtLocationPicker, type CompetitionLocationDraft } from './CourtLocationPicker'

export interface CompetitionMapPanelProps {
  game: Game
  players: readonly GamePlayer[]
  currentUserId: string | null
  currentUserName: string
  /** Optional override for role-scoped testing / verification. */
  viewerOverride?: CheckinViewer
  /** Default expanded state (true for scheduled competitions). */
  defaultOpen?: boolean
}

export function CompetitionMapPanel({
  game,
  players,
  currentUserId,
  currentUserName,
  viewerOverride,
  defaultOpen,
}: CompetitionMapPanelProps) {
  // Progressive disclosure: expanded while scheduled (arrival tracking is most active),
  // collapsed to a compact 1-row summary once the game is live or final.
  const autoOpen = game.status === 'scheduled'
  const [open, setOpen] = useState<boolean>(defaultOpen ?? autoOpen)
  // Reset to the status default when the game moves scheduled -> live -> completed
  // (adjusting state during render, no effect needed).
  const [statusSeen, setStatusSeen] = useState(game.status)
  if (statusSeen !== game.status) {
    setStatusSeen(game.status)
    if (defaultOpen === undefined) setOpen(game.status === 'scheduled')
  }
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<CompetitionLocationDraft>(() => ({
    is_competition: Boolean(game.is_competition),
    venue_name: game.venue_name ?? game.court_name ?? '',
    venue_address: game.venue_address ?? '',
    venue_lat: game.venue_lat ?? null,
    venue_lng: game.venue_lng ?? null,
    scheduled_start_at: game.scheduled_start_at ?? null,
    arrival_buffer_mins: normalizeArrivalBuffer(game.arrival_buffer_mins),
    traffic_level: normalizeTrafficLevel(game.traffic_level),
  }))

  // Subscribe to WebSocket ONLY while this panel is open (zero global polling).
  useCompetitionCheckinsRealtime(game.id, open)

  const allCheckins = useLiveQuery(
    () => db.competition_checkins.where('game_id').equals(game.id).toArray(),
    [game.id],
    [] as CompetitionCheckin[],
  )

  const teamMembers = useLiveQuery(
    () => (game.team_id ? db.team_members.where('team_id').equals(game.team_id).toArray() : []),
    [game.team_id],
    [],
  )

  const myPlayer = useMemo(
    () => (currentUserId ? players.find((p) => p.user_id === currentUserId) ?? null : null),
    [players, currentUserId],
  )

  const viewer: CheckinViewer = useMemo(() => {
    if (viewerOverride) return viewerOverride
    const isOrganizer = Boolean(currentUserId && game.created_by === currentUserId)
    let teamSide: Side | null = myPlayer?.side ?? null
    if (!teamSide && currentUserId && game.team_id && teamMembers.some((m) => m.user_id === currentUserId)) {
      teamSide = 'home'
    }
    return { userId: currentUserId, isOrganizer, teamSide }
  }, [viewerOverride, currentUserId, game.created_by, game.team_id, myPlayer?.side, teamMembers])

  // Strict client-side privacy filter mirroring Supabase RLS (0010_competition_location.sql).
  const visibleCheckins = useMemo(
    () => filterVisibleCheckins(allCheckins, viewer),
    [allCheckins, viewer],
  )

  const myCheckin = useMemo(
    () =>
      currentUserId
        ? allCheckins.find((c) => c.user_id === currentUserId) ?? null
        : null,
    [allCheckins, currentUserId],
  )

  const [consented, setConsented] = useState<boolean>(Boolean(myCheckin?.sharing_consented))
  const [busy, setBusy] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    if (!open) return
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [open])
  const [notice, setNotice] = useState<string | null>(null)

  const homeLabel = game.home_label?.trim() || 'Home'
  const awayLabel = game.away_label?.trim() || 'Away'
  const bufferMins = normalizeArrivalBuffer(game.arrival_buffer_mins ?? DEFAULT_ARRIVAL_BUFFER_MINS)
  const trafficLevel = normalizeTrafficLevel(game.traffic_level ?? DEFAULT_TRAFFIC_LEVEL)
  const hasPin = game.venue_lat != null && game.venue_lng != null

  const leaveBy = useMemo(
    () =>
      calculateLeaveByTime(
        game.scheduled_start_at,
        myCheckin?.eta_minutes ?? null,
        bufferMins,
        nowMs,
        myCheckin?.status === 'arrived',
      ),
    [game.scheduled_start_at, myCheckin?.eta_minutes, myCheckin?.status, bufferMins, nowMs],
  )

  const privacyBadge = viewer.isOrganizer
    ? 'Organizer view · All players'
    : viewer.teamSide === 'home'
      ? homeLabel + ' view · Opposite team hidden'
      : viewer.teamSide === 'away'
        ? awayLabel + ' view · Opposite team hidden'
        : 'Private check-in'

  const arrivedCount = visibleCheckins.filter((c) => c.status === 'arrived').length
  const enRouteCount = visibleCheckins.filter((c) => c.status === 'en_route').length

  const sortedCheckins = useMemo(() => {
    const order = { en_route: 0, arrived: 1, not_started: 2 } as const
    return [...visibleCheckins].sort((a, b) => {
      if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status]
      return (a.eta_minutes ?? 9999) - (b.eta_minutes ?? 9999)
    })
  }, [visibleCheckins])

  async function runCheckIn(mode: 'en_route' | 'arrived', forceRefresh = false) {
    setNotice(null)
    if (game.is_competition && !consented && !myCheckin?.sharing_consented) {
      setNotice('Location sharing is compulsory for competitions. Tick the consent box above first.')
      return
    }
    if (!currentUserId) {
      setNotice('Sign in or create a local profile to check in.')
      return
    }
    const side: Side = myPlayer?.side ?? viewer.teamSide ?? 'home'
    const playerName = myPlayer?.guest_name?.trim() || currentUserName || 'Player'

    if (mode === 'arrived' && !hasPin) {
      await upsertCompetitionCheckinLocal({
        game_id: game.id,
        player_id: myPlayer?.id ?? null,
        user_id: currentUserId,
        team_side: side,
        player_name: playerName,
        lat: myCheckin?.lat ?? null,
        lng: myCheckin?.lng ?? null,
        eta_minutes: 0,
        distance_km: 0,
        status: 'arrived',
        sharing_consented: true,
      })
      setConsented(true)
      setNotice('Checked in as arrived at court.')
      return
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      if (mode === 'arrived') {
        await upsertCompetitionCheckinLocal({
          game_id: game.id,
          player_id: myPlayer?.id ?? null,
          user_id: currentUserId,
          team_side: side,
          player_name: playerName,
          lat: game.venue_lat ?? null,
          lng: game.venue_lng ?? null,
          eta_minutes: 0,
          distance_km: 0,
          status: 'arrived',
          sharing_consented: true,
        })
        setConsented(true)
        setNotice('Checked in as arrived at court.')
        return
      }
      setNotice('Location GPS is unavailable in this browser.')
      return
    }

    setBusy(true)
    try {
      const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 8000,
          maximumAge: 30_000,
        })
      })
      const lat = Number(pos.coords.latitude.toFixed(6))
      const lng = Number(pos.coords.longitude.toFixed(6))

      if (!forceRefresh && mode === 'en_route' && !shouldRefreshCheckin(myCheckin, lat, lng)) {
        setNotice('ETA is already up to date (moved less than 500m / 3 min). Tap Refresh ETA to force.')
        return
      }

      const nearCourt = hasPin && isNearCourt(lat, lng, game.venue_lat!, game.venue_lng!)
      const finalStatus = mode === 'arrived' || nearCourt ? 'arrived' : 'en_route'

      let etaMinutes = 0
      let distanceKm = 0
      if (finalStatus !== 'arrived' && hasPin) {
        const route = await fetchOsrmRoute(lat, lng, game.venue_lat!, game.venue_lng!, trafficLevel)
        etaMinutes = route.etaMinutes
        distanceKm = route.distanceKm
      }

      await upsertCompetitionCheckinLocal({
        game_id: game.id,
        player_id: myPlayer?.id ?? null,
        user_id: currentUserId,
        team_side: side,
        player_name: playerName,
        lat,
        lng,
        eta_minutes: etaMinutes,
        distance_km: distanceKm,
        status: finalStatus,
        sharing_consented: true,
      })
      setConsented(true)
      setNotice(
        finalStatus === 'arrived'
          ? nearCourt
            ? 'Within 200m of court — marked Arrived!'
            : 'Marked Arrived at court.'
          : 'Live ETA shared: ' + formatEtaDuration(etaMinutes) + ' away (' + TRAFFIC_LABELS[trafficLevel] + ').',
      )
    } catch {
      setNotice('Could not read GPS location. Check browser location permission and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function handleSaveVenue() {
    await updateGameLocal(game.id, {
      is_competition: draft.is_competition,
      venue_name: draft.venue_name.trim() || null,
      court_name: draft.venue_name.trim() || game.court_name,
      venue_address: draft.venue_address.trim() || null,
      venue_lat: draft.venue_lat,
      venue_lng: draft.venue_lng,
      scheduled_start_at: draft.scheduled_start_at,
      arrival_buffer_mins: draft.arrival_buffer_mins,
      traffic_level: draft.traffic_level,
    })
    setEditing(false)
  }

  const leaveBadgeTone =
    leaveBy.status === 'arrived'
      ? 'gs-eta-pill--arrived'
      : leaveBy.status === 'late'
        ? 'gs-eta-pill--late'
        : leaveBy.status === 'leave_now'
          ? 'gs-eta-pill--now'
          : 'gs-eta-pill'

  return (
    <section className={'card ' + (open ? 'space-y-3' : '!py-2')} data-testid="competition-map-panel" data-collapsed={open ? 'false' : 'true'}>
      {!open ? (
        /* Compact 1-row summary while collapsed: court name + arrived/en-route counts + chevron */
        <button
          type="button"
          aria-expanded={false}
          aria-label="Show Court Map & ETA"
          onClick={() => setOpen(true)}
          data-testid="map-summary-bar"
          className="flex min-h-10 w-full items-center gap-2 text-left"
        >
          <span className="shrink-0 text-[10px] font-black uppercase tracking-[0.08em] text-muted">Map &amp; ETA</span>
          <span className="min-w-0 flex-1 truncate text-xs font-bold text-fg">
            {game.venue_name?.trim() || game.court_name?.trim() || 'Court location'}
          </span>
          <span className="shrink-0 whitespace-nowrap text-[11px] font-bold text-muted" data-testid="checkin-summary-counts">
            {arrivedCount} arrived · {enRouteCount} en route
          </span>
          <span aria-hidden className="shrink-0 text-sm font-black text-[#6E0D25] dark:text-[#f2a3b5]">▾</span>
        </button>
      ) : (
      <>
      {/* Compact header + progressive disclosure toggle */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <h2 className="eyebrow">Court Map &amp; ETA</h2>
            {game.is_competition && (
              <span className="rounded-full bg-[#6E0D25] px-2 py-0.5 text-[10px] font-bold text-white">
                Competition
              </span>
            )}
          </div>
          {(game.venue_name?.trim() || game.court_name?.trim()) && (
            <div className="mt-1">
              <FollowButton compact targetType="court" targetId={courtTargetId(game.venue_name?.trim() || game.court_name)} label={game.venue_name?.trim() || game.court_name} />
            </div>
          )}
          <p className="mt-0.5 truncate text-xs font-bold text-fg">
            {game.venue_name?.trim() || game.court_name?.trim() || 'Court location'}
            {game.scheduled_start_at ? ' · Tip-off ' + formatShortClockTime(game.scheduled_start_at) : ''}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {viewer.isOrganizer && game.status !== 'completed' && (
            <button
              type="button"
              onClick={() => { setOpen(true); setEditing((v) => !v) }}
              className="btn-ghost min-h-8 px-2.5 text-[11px] font-bold"
            >
              {editing ? 'Close' : 'Edit'}
            </button>
          )}
          <button
            type="button"
            aria-expanded={open}
            aria-label="Hide Court Map & ETA"
            onClick={() => setOpen(false)}
            className="btn-ghost min-h-8 px-2.5 text-[11px] font-bold"
          >
            Hide <span aria-hidden>▴</span>
          </button>
        </div>
      </div>
      {/* Role-scoped privacy badge */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span
          data-testid="privacy-scope-badge"
          className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-0.5 font-bold text-muted"
        >
          🔒 {privacyBadge}
        </span>
        <span className="font-bold text-muted" data-testid="checkin-summary-counts">
          {arrivedCount} arrived · {enRouteCount} en route
        </span>
      </div>

      {open && (
        <div className="space-y-3">
          {editing && (
            <div className="space-y-2">
              <CourtLocationPicker value={draft} onChange={setDraft} />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setEditing(false)} className="btn-ghost min-h-9 px-3 text-xs font-bold">
                  Cancel
                </button>
                <button type="button" onClick={() => void handleSaveVenue()} className="btn min-h-9 px-4 text-xs font-bold">
                  Save court &amp; tip-off
                </button>
              </div>
            </div>
          )}

          {/* Leave-By Countdown Banner */}
          <div className="rounded-xl border border-line bg-surface p-3 space-y-2" data-testid="leave-by-banner">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={'rounded-full border px-2.5 py-0.5 text-xs font-extrabold ' + leaveBadgeTone} data-testid="leave-by-status">
                {leaveBy.statusLabel}
              </span>
              <span className="text-[11px] font-bold text-muted">
                {TRAFFIC_LABELS[trafficLevel]}
              </span>
            </div>
            <p className="text-xs leading-snug text-fg" data-testid="leave-by-detail">
              {game.scheduled_start_at ? 'Tip-off ' + formatShortClockTime(game.scheduled_start_at) : 'Tip-off not set'}
              {leaveBy.leaveByIso ? ' · Leave by ' + formatShortClockTime(leaveBy.leaveByIso) + ' (arrive ' + bufferMins + 'm early)' : ''}
              {myCheckin?.eta_minutes != null && myCheckin.status !== 'arrived'
                ? ' · ' + formatEtaDuration(myCheckin.eta_minutes) + ' away'
                : ''}
            </p>
            {hasPin && (
              <a
                href={buildGoogleMapsDirectionsUrl(game.venue_lat!, game.venue_lng!, game.venue_name)}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="google-maps-link"
                className="btn-ghost inline-flex min-h-9 w-full items-center justify-center gap-1.5 text-xs font-bold"
              >
                🧭 Open in Google Maps (live traffic)
              </a>
            )}
          </div>

          {/* Compulsory Competition Consent & Check-in Controls */}
          <div className="rounded-xl border border-line bg-surface p-3 space-y-2.5" data-testid="checkin-controls">
            <label className="flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-[#6E0D25]"
                checked={consented || Boolean(myCheckin?.sharing_consented)}
                onChange={(e) => setConsented(e.target.checked)}
                aria-label="Consent to share competition location"
              />
              <span className="text-[11px] leading-snug text-muted">
                {game.is_competition
                  ? 'Compulsory for competition: share my location & ETA with the organizer and my own team/coach only. Opposite team cannot see it.'
                  : 'Share my location & ETA with the organizer and my own team/coach only.'}
              </span>
            </label>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void runCheckIn('en_route', false)}
                className="btn min-h-10 px-2.5 text-xs font-extrabold"
              >
                {busy ? 'Locating…' : "Share & I'm On My Way"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void runCheckIn('arrived', true)}
                className="btn-ghost min-h-10 px-2.5 text-xs font-bold"
              >
                ✓ Arrived at Court
              </button>
            </div>

            {myCheckin && myCheckin.status === 'en_route' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void runCheckIn('en_route', true)}
                className="btn-ghost min-h-8 w-full text-[11px] font-bold text-muted"
              >
                ↻ Refresh ETA
              </button>
            )}

            {notice && (
              <p role="status" className="text-[11px] font-bold text-fg" data-testid="checkin-notice">
                {notice}
              </p>
            )}
          </div>

          {/* Interactive OpenStreetMap */}
          {hasPin && (
            <CourtMapView
              courtLat={game.venue_lat ?? null}
              courtLng={game.venue_lng ?? null}
              courtName={game.venue_name ?? game.court_name}
              checkins={visibleCheckins}
              heightClass="h-52"
            />
          )}

          {/* Visible Player ETA Roster */}
          <div className="space-y-2" data-testid="eta-roster">
            <h3 className="eyebrow">
              {viewer.isOrganizer ? 'All Players ETA' : 'Team ETA'}
            </h3>
            {sortedCheckins.length === 0 ? (
              <p className="rounded-xl border border-line bg-surface px-3 py-3 text-center text-xs text-muted">
                No players have checked in yet. Tap &ldquo;Share &amp; I&apos;m On My Way&rdquo; to post your ETA.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {sortedCheckins.map((c) => {
                  const sideText = c.team_side === 'home' ? homeLabel : awayLabel
                  const dotClass =
                    c.status === 'arrived'
                      ? 'bg-emerald-500'
                      : c.status === 'en_route'
                        ? 'bg-[#6E0D25]'
                        : 'bg-muted'
                  return (
                    <li
                      key={c.id}
                      data-testid="eta-roster-row"
                      className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className={'h-2.5 w-2.5 shrink-0 rounded-full ' + dotClass} aria-hidden />
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-fg">{c.player_name}</p>
                          <p className="truncate text-[10px] text-muted">
                            {viewer.isOrganizer ? sideText + ' · ' : ''}
                            {c.distance_km != null && c.status !== 'arrived' ? c.distance_km.toFixed(1) + ' km' : c.status === 'arrived' ? 'At court' : 'Not started'}
                          </p>
                        </div>
                      </div>
                      <span
                        className={
                          'shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ' +
                          (c.status === 'arrived' ? 'gs-eta-pill--arrived' : 'gs-eta-pill')
                        }
                      >
                        {c.status === 'arrived' ? 'Arrived' : formatEtaDuration(c.eta_minutes, c.status) + ' away'}
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      )}
      </>
      )}
    </section>
  )
}
