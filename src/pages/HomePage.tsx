import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { addGamePlayerLocal, createGameLocal, db, getLocalUserId } from '../db/dexie'
import { STARTERS_PER_SIDE } from '../lib/roster'
import { gameSideSize, isDefaultScrimmage } from '../lib/scrimmage'
import { ScrimmageBadge } from '../components/ScrimmageBadge'
import { GameSetupModal, type GameSetupResult } from '../components/GameSetupModal'
import { GameVerificationLabel } from '../components/GameVerification'
import { useAuth } from '../auth/AuthProvider'
import { AuthLoadingScreen } from '../components/RequireAuth'
import { loadProfileAfterSignIn, rememberCompletedOnboarding } from '../lib/postSignInProfile'
import { canCreateGame, partitionGameHistory } from '../lib/plans'
import { OnboardingFlow } from '../components/OnboardingFlow'
import { StoriesStrip } from '../components/StoriesStrip'
import { StandingsShortcut } from '../components/StandingsShortcut'
import { EventsShortcut } from '../components/EventsShortcut'
import { HighlightsShortcut } from '../components/HighlightsShortcut'
import { focusStartGame } from '../lib/startGame'
import { LiveNowStrip } from '../components/LiveAlerts'
import { FollowButton } from '../components/FollowButton'
import type { Side } from '../lib/types'
import { CustomSelect } from '../components/CustomSelect'
import { CourtPickerField, customCourtChoice, type CourtChoice } from '../components/CourtPickerSheet'
import { findLagosCourtByName } from '../data/lagosCourts'
import { CompetitionBanner } from '../components/CompetitionBanner'
import { CompetitionPopup } from '../components/CompetitionPopup'
import { clearFreshSignIn, needsOnboarding, peekFreshSignIn } from '../lib/onboarding'
import { usePagedList } from '../lib/listPaging'
import { loadHomeGamesPage } from '../lib/gamesPaging'
import { ListLoadMore } from '../components/ListLoadMore'

export function HomePage() {
  const { user, configured } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [onboarded, setOnboarded] = useState(() => {
    try { return localStorage.getItem('goodstat-onboarded') === '1' } catch { return true }
  })
  useEffect(() => {
    const navState = location.state as { startGame?: boolean; courtName?: string } | null
    const wantsStart = location.hash === '#start-game' || Boolean(navState?.startGame)
    if (!wantsStart) return
    setStartFormOpen(true)
    if (navState?.courtName) {
      setCourtChoice(customCourtChoice(navState.courtName))
      setCourtMissing(false)
    }
    if (!onboarded) {
      setOnboarded(true)
      try { localStorage.setItem('goodstat-onboarded', '1') } catch { /* ignore */ }
    }
    const id = window.setTimeout(() => {
      focusStartGame()
      if (location.state) navigate(location.pathname, { replace: true, state: null })
    }, 60)
    return () => window.clearTimeout(id)
  }, [location.hash, location.state, location.pathname, navigate, onboarded])
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setUid) }, [user?.id])

  // Google, magic-link and email-confirmation sign-ins return to the app root.
  const [checkingSignIn, setCheckingSignIn] = useState(() => peekFreshSignIn())
  const signInCheck = useRef<{ uid: string; profile: ReturnType<typeof loadProfileAfterSignIn>; done: boolean } | null>(null)
  useEffect(() => {
    if (!user) return
    const authId = user.id
    let pending = signInCheck.current
    if (pending?.uid === authId && pending.done) return
    if (!pending || pending.uid !== authId) {
      if (!peekFreshSignIn()) {
        setCheckingSignIn(false)
        return
      }
      pending = { uid: authId, profile: loadProfileAfterSignIn(authId), done: false }
      signInCheck.current = pending
    }
    setCheckingSignIn(true)
    let alive = true
    const decision = pending
    void decision.profile.then((row) => {
      if (!alive || decision.done) return
      decision.done = true
      clearFreshSignIn()
      rememberCompletedOnboarding(row)
      if (needsOnboarding(row)) navigate('/onboarding', { replace: true })
      else setOnboarded(true)
      setCheckingSignIn(false)
    })
    return () => { alive = false }
  }, [user, navigate])

  const profile = useLiveQuery(() => (uid ? db.profiles.get(uid) : undefined), [uid])
  const teams = useLiveQuery(() => db.teams.toArray(), [], [])

  const [title, setTitle] = useState('')
  const [courtChoice, setCourtChoice] = useState<CourtChoice | null>(null)
  const [courtMissing, setCourtMissing] = useState(false)
  const court = courtChoice?.name ?? ''
  const [selectedTeamId, setSelectedTeamId] = useState('')
  const [startFormOpen, setStartFormOpen] = useState(false)
  const [setupOpen, setSetupOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const creatingRef = useRef(false)


  useEffect(() => {
    const onFocusStart = () => setStartFormOpen(true)
    window.addEventListener('goodstat:open-start-game', onFocusStart)
    return () => window.removeEventListener('goodstat:open-start-game', onFocusStart)
  }, [])

  // Batch loading: first 10 games from local Dexie, then the next 10 near the bottom.
  const loadGamesPage = useCallback((cursor: Parameters<typeof loadHomeGamesPage>[0]) => loadHomeGamesPage(cursor), [])
  const paged = usePagedList(loadGamesPage, 'home-games')
  const allowedToCreate = canCreateGame(paged.items.length, profile)
  const { visible } = partitionGameHistory(paged.items, profile)
  const teamNameById = new Map(teams.map((t) => [t.id, t.name]))

  async function createFromSetup(setup: GameSetupResult) {
    if (!allowedToCreate || creating || creatingRef.current) return
    creatingRef.current = true
    setCreating(true)
    try {
      const actor = await getLocalUserId(user?.id ?? null)
      const teamId = selectedTeamId || null
      // Pre-seeded Lagos court with verified coordinates: pin the game so the Court Map
      // & Leave-By Timer work without anyone dropping a pin by hand.
      const seeded = courtChoice && !courtChoice.custom ? findLagosCourtByName(courtChoice.name) : findLagosCourtByName(court)
      const seededPin = seeded && seeded.lat != null && seeded.lng != null ? seeded : null
      const comp = setup.competition
      const compHasPin = comp?.venue_lat != null && comp?.venue_lng != null
      const game = await createGameLocal({
        created_by: actor,
        team_id: teamId,
        title: title || (teamId ? (teamNameById.get(teamId) ?? 'Team game') : 'Pickup game'),
        court_name: court || setup.competition?.venue_name?.trim() || '',
        // Created in the Ready / Not started state: the clock starts only when Start is tapped on court.
        status: 'scheduled',
        target_score: setup.target_score,
        period_format: setup.period_format,
        period_mode: setup.period_mode,
        period_duration_seconds: setup.period_duration_seconds,
        home_label: setup.home_label,
        away_label: setup.away_label,
        side_size: setup.side_size ?? 5,
        court_layout: setup.court_layout ?? 'full',
        ...(comp
          ? {
              is_competition: comp.is_competition,
              venue_name: comp.venue_name.trim() || court.trim() || null,
              venue_address: comp.venue_address.trim() || (!compHasPin ? seededPin?.address ?? null : null),
              venue_lat: compHasPin ? comp.venue_lat : seededPin?.lat ?? comp.venue_lat,
              venue_lng: compHasPin ? comp.venue_lng : seededPin?.lng ?? comp.venue_lng,
              scheduled_start_at: comp.scheduled_start_at,
              arrival_buffer_mins: comp.arrival_buffer_mins,
              traffic_level: comp.traffic_level,
            }
          : seededPin
            ? {
                venue_name: court.trim() || seededPin.name,
                venue_address: seededPin.address,
                venue_lat: seededPin.lat,
                venue_lng: seededPin.lng,
              }
            : {}),
      })
      const onSide: Record<Side, number> = { home: 0, away: 0 }
      for (const p of setup.players) {
        const on_court = onSide[p.side] < gameSideSize({ side_size: setup.side_size ?? STARTERS_PER_SIDE })
        onSide[p.side] += 1
        await addGamePlayerLocal({
          game_id: game.id, guest_name: p.name, user_id: p.user_id, side: p.side, on_court,
          avatar_url: p.user_id && p.user_id === user?.id ? (profile?.avatar_url ?? null) : null,
          jersey_number: p.position ?? null,
        })
      }
      setSetupOpen(false)
      setStartFormOpen(false)
      setTitle('')
      setCourtChoice(null)
      setCourtMissing(false)
      setSelectedTeamId('')
      navigate('/games/' + game.id)
    } finally {
      creatingRef.current = false
      setCreating(false)
    }
  }

  if (user && checkingSignIn) return <AuthLoadingScreen />

  return (
    <section className="space-y-3.5">
      <StoriesStrip />
      <LiveNowStrip />

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h1 className="page-title">Games</h1>
          {configured && !user && (
            <Link to="/auth" className="link-quiet inline-flex h-8 shrink-0 items-center whitespace-nowrap px-1 text-xs">
              Sign in
            </Link>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <EventsShortcut />
          <StandingsShortcut />
          <HighlightsShortcut />
        </div>
      </div>

      <CompetitionBanner />
      <CompetitionPopup />

      <OnboardingFlow onComplete={() => setOnboarded(true)} />

      {!onboarded ? null : allowedToCreate ? (
        !startFormOpen ? (
          <div id="start-game" className="scroll-mt-20">
            <button
              type="button"
              onClick={() => setStartFormOpen(true)}
              data-testid="start-game-toggle"
              className="btn-primary w-full justify-center"
            >
              + Start a game
            </button>
          </div>
        ) : (
        <form
            id="start-game"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              // Court is compulsory for every game started here (pickup or team).
              if (!courtChoice) { setCourtMissing(true); return }
              setSetupOpen(true)
            }}
            className="card scroll-mt-20 space-y-3"
          >
          <div className="flex items-center justify-between gap-3">
            <h2 className="type-section min-w-0">Start a game</h2>
            <button
              type="button"
              onClick={() => setStartFormOpen(false)}
              aria-label="Close start game form"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-fg"
            >
              ✕
            </button>
          </div>
          <label className="block text-xs font-semibold text-muted">
            Team (optional)
            <CustomSelect
              className="mt-1.5"
              triggerClassName="!mt-0 min-h-10 text-sm font-normal"
              aria-label="Select team"
              value={selectedTeamId}
              onChange={setSelectedTeamId}
              options={[{ value: '', label: 'Pickup game (no team)' }, ...teams.map((t) => ({ value: t.id, label: t.name }))]}
            />
          </label>
          <input className="input min-h-10" placeholder="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Game title" />
          <div>
            <CourtPickerField
              value={courtChoice}
              required
              invalid={courtMissing && !courtChoice}
              onChange={(c) => { setCourtChoice(c); setCourtMissing(false) }}
            />
            {courtMissing && !courtChoice && (
              <p role="alert" className="mt-1.5 text-xs font-semibold text-danger" data-testid="court-required-hint">
                Select the basketball court before starting the game.
              </p>
            )}
          </div>
          <button className="btn h-11 min-h-0 w-full text-sm" type="submit" disabled={creating}>{creating ? 'Creating game…' : 'Create game & open Quick-Log'}</button>
          <p className="text-xs text-muted">Next: pick the game format, add players and assign sides</p>
        </form>
        )
      ) : null}

      {paged.loading ? null : visible.length === 0 ? (
        <p className="text-sm text-muted">No games yet. Tap Start game, add players, then tap +2. Works offline.</p>
      ) : (
        <ul className="space-y-2.5">
          {visible.map((g) => {
            const isLive = g.status === 'live'
            const overline = (isLive ? (g.title ?? 'Pickup game') + ' live card' : g.status === 'completed' ? 'Final' : 'Scheduled')
            return (
            <li key={g.id} className="relative">
              <Link to={'/games/' + g.id} className={(isLive ? 'card-hero ' : 'card ') + 'flex min-h-[4.5rem] items-center justify-between gap-3 transition-colors hover:bg-surface-2/40'}>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="overline truncate">{overline}</span>
                    {g.is_competition && (
                      <span className="gs-eta-pill inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10px] font-bold">
                        Competition
                      </span>
                    )}
                    {isLive && (
                      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-brand-fill px-2.5 py-0.5 text-xs font-bold text-white">
                        <span className="h-1.5 w-1.5 rounded-full bg-white" aria-hidden /> Live
                      </span>
                    )}
                  </div>
                  <p className="mt-1 truncate text-[15px] font-bold leading-snug tracking-tight">{g.title ?? 'Pickup game'}</p>
                  <p className="mt-0.5 truncate text-xs text-muted">
                    {g.court_name ?? 'Court not set'} · {new Date(g.played_at).toLocaleDateString()}
                    {' · ' + (g.team_id ? (teamNameById.get(g.team_id) ?? 'Team') : 'Pickup')}
                  </p>
                  <GameVerificationLabel game={g} className="mt-1" />
                  {!isDefaultScrimmage(g) && <div className="mt-1"><ScrimmageBadge game={g} /></div>}
                </div>
                <div className="shrink-0 text-center">
                  <p className="flex items-baseline justify-center gap-1.5 text-2xl font-extrabold leading-none tracking-tight tabular-nums">
                    <span>{g.home_score}</span><span className="text-lg text-muted">–</span><span>{g.away_score}</span>
                  </p>
                  <p className="mt-0.5 flex justify-center gap-5 text-[10px] font-bold uppercase tracking-wider text-muted">
                    <span className="max-w-[4.5rem] truncate">{g.home_label?.trim() || 'Home'}</span>
                    <span className="max-w-[4.5rem] truncate">{g.away_label?.trim() || 'Away'}</span>
                  </p>
                  <span className="sr-only">{g.status}</span>
                </div>
              </Link>
              {uid && g.created_by !== uid && g.is_competition && (
                <div className="mt-1.5 flex justify-end">
                  <FollowButton compact targetType="organizer" targetId={g.created_by} label="organizer" />
                </div>
              )}
            </li>
            )
          })}
        </ul>
      )}
      {!paged.loading && visible.length > 0 && (
        <ListLoadMore sentinelRef={paged.sentinelRef} loadingMore={paged.loadingMore} done={paged.done} testId="games-load-more" />
      )}

      <GameSetupModal
        open={setupOpen && allowedToCreate}
        teamId={selectedTeamId || null}
        teamName={selectedTeamId ? (teamNameById.get(selectedTeamId) ?? null) : null}
        signedInUserId={user?.id ?? null}
        accountName={user ? (profile?.display_name?.trim() || profile?.handle?.trim() || user.email?.split('@')[0] || 'Me') : null}
        onCancel={() => setSetupOpen(false)}
        onCreate={createFromSetup}
      />

      <p className="pt-2 text-center text-xs text-muted">
        <Link to="/privacy" className="underline underline-offset-2">Privacy Policy</Link>
      </p>
    </section>
  )
}

