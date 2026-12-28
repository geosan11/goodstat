import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { BackButton } from '../components/BackButton'
import { GameVerificationLabel, GameVerificationPanel } from '../components/GameVerification'
import { ScrimmageBadge } from '../components/ScrimmageBadge'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  addGamePlayerLocal,
  applyClockActionLocal,
  correctPlayerStatLocal,
  defaultOnCourtForSide,
  substitutePlayerLocal,
  switchPlayerSideLocal,
  db,
  getLocalUserId,
  recordEventAndUpdateScoreLocal,
  advanceBracketFromGameLocal,
  markBracketMatchForfeitLocal,
  updateGameLocal,
  voidLatestGameEventLocal,
} from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { useActiveGameRealtime } from '../lib/realtime'
import { EVENT_LABELS, teamPoints } from '../lib/stats'
import { trackEvent } from '../lib/analytics'
import { LiveBoxScore } from '../components/LiveBoxScore'
import { GAME_POSITIONS, gamePosition } from '../lib/gamePosition'
import { GameStatsPanel } from '../components/GameStatsPanel'
import { ShareCardSheet } from '../components/ShareCardSheet'
import { PostGameSummarySheet } from '../components/PostGameSummarySheet'
import { computePostGameHighlights, type PostGameHighlights } from '../lib/postGameHighlights'
import { buildWhatsAppShareUrl, type ShareCardVariant } from '../lib/shareCards'
import { buildClaimUrl, buildClaimWhatsAppMessage, createGameStatClaim } from '../lib/statClaims'
import { CustomSelect } from '../components/CustomSelect'
import { MiniCourtLineup } from '../components/MiniCourtLineup'
import { PlayerStatSheet } from '../components/PlayerStatSheet'
import { ActivePeriodTeamRollup } from '../components/TeamPeriodStats'
import { PeriodClock } from '../components/PeriodClock'
import { AddLatecomerSheet } from '../components/AddLatecomerSheet'
import { CompetitionMapPanel } from '../components/CompetitionMapPanel'
import { CourtLocationPicker, emptyCompetitionDraft, type CompetitionLocationDraft } from '../components/CourtLocationPicker'
import { FollowButton } from '../components/FollowButton'
import { courtTargetId } from '../lib/followsAndAlerts'
import { createCompetitionAlertLocal } from '../db/dexie'
import type { EventType, GameEvent, Side , GamePlayer } from '../lib/types'
import {
  allPeriodElapsed, clockPeriod, clockPeriodLabel, formatElapsed, nextTimePeriod, normalizePeriodMode,
  pauseClock, periodExpired, previousTimePeriod, readClock, startClock,
} from '../lib/clock'
import {
  DEFAULT_PERIOD_FORMAT, DEFAULT_TARGET_SCORE, DEFAULT_TEAM_FOUL_LIMIT,
  computeGameFlow, formatPeriodBadge, normalizeFoulLimit, normalizePeriodFormat, normalizeTargetScore,
} from '../lib/periods'

const SCORE_PAIRS: {
  make: { label: string; type: EventType }
  miss: { label: string; ariaLabel: string; type: EventType }
}[] = [
  {
    make: { label: '+1 FT', type: 'ft_made' },
    miss: { label: 'FT Miss', ariaLabel: 'Free throw miss', type: 'ft_miss' },
  },
  {
    make: { label: '+2', type: 'fg2_made' },
    miss: { label: '2PT Miss', ariaLabel: '2-point miss', type: 'fg2_miss' },
  },
  {
    make: { label: '+3', type: 'fg3_made' },
    miss: { label: '3PT Miss', ariaLabel: '3-point miss', type: 'fg3_miss' },
  },
]

const REBOUND_ACTIONS: { label: string; sublabel: string; ariaLabel: string; type: EventType }[] = [
  { label: 'OR', sublabel: 'Off Reb', ariaLabel: 'Offensive rebound', type: 'reb_off' },
  { label: 'DF', sublabel: 'Def Reb', ariaLabel: 'Defensive rebound', type: 'reb_def' },
]

const STAT_ACTIONS_TOP: { label: string; type: EventType }[] = [
  { label: 'AST', type: 'ast' },
  { label: 'STL', type: 'stl' },
  { label: 'BLK', type: 'blk' },
]

const STAT_ACTIONS_BOTTOM: { label: string; type: EventType }[] = [
  { label: 'FOUL', type: 'pf' },
  { label: 'TOV', type: 'tov' },
]

export function GameLogPage() {
  const { gameId } = useParams<{ gameId: string }>()
  const { user } = useAuth()

  const game = useLiveQuery(() => (gameId ? db.games.get(gameId) : undefined), [gameId])
  const players = useLiveQuery(
    () => (gameId ? db.game_players.where('game_id').equals(gameId).sortBy('created_at') : []),
    [gameId],
    [],
  )
  const events = useLiveQuery(
    () => (gameId ? db.game_events.where('game_id').equals(gameId).sortBy('occurred_at') : []),
    [gameId],
    [],
  )

  // Active-game-only Realtime: subscribed ONLY while this screen is mounted and game is live.
  useActiveGameRealtime(gameId ?? null, game?.status === 'live')

  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null)
  const [sheetPlayerId, setSheetPlayerId] = useState<string | null>(null)
  const closeSheet = useCallback(() => setSheetPlayerId(null), [])
  function openSheet(id: string) {
    setSelectedPlayerId(id)
    setSheetPlayerId(id)
  }
  const [newPlayerName, setNewPlayerName] = useState('')
  const [setupCourtOpen, setSetupCourtOpen] = useState(false)
  const [courtDraft, setCourtDraft] = useState<CompetitionLocationDraft>(() => emptyCompetitionDraft())
  const [newPlayerSide, setNewPlayerSide] = useState<Side>('home')
  const [newPlayerJersey, setNewPlayerJersey] = useState('') // game-day position 1–5, stored in jersey_number
  const [subMsg, setSubMsg] = useState<string | null>(null)
  const [lateOpen, setLateOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  const [celebrationHighlights, setCelebrationHighlights] = useState<PostGameHighlights | null>(null)
  const [shareVariant, setShareVariant] = useState<ShareCardVariant>('player')
  const [sharePlayerId, setSharePlayerId] = useState<string | null>(null)
  const [claimBanner, setClaimBanner] = useState<{ playerName: string; url: string; waUrl: string } | null>(null)
  const allProfiles = useLiveQuery(() => db.profiles.toArray(), [])
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [moreDetailsOpen, setMoreDetailsOpen] = useState(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false)
  const [forfeitModalOpen, setForfeitModalOpen] = useState(false)
  const [forfeitSide, setForfeitSide] = useState<'a' | 'b' | null>(null)
  const [teamStatsOpen, setTeamStatsOpen] = useState(false)
  const [localUid, setLocalUid] = useState<string | null>(null)
  const [correcting, setCorrecting] = useState(false)
  const [correctMsg, setCorrectMsg] = useState<string | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setLocalUid) }, [user?.id])

  const team = useLiveQuery(() => (game?.team_id ? db.teams.get(game.team_id) : undefined), [game?.team_id])
  // Record-keeper: the game creator, the team owner, or the person logging on this device
  // (manual no-signup games). Postgres enforces the same rule on game_events updates.
  const isRecordKeeper = Boolean(game && localUid && (
    game.created_by === localUid || (team && team.owner_id === localUid)
    || (!user && !game.team_id)
  ))
  // Read-only spectator: a signed-in viewer who is neither the game creator, the team
  // owner, nor the person who created this game on this device. Local (no-signup) games
  // stay editable on the device that keeps them.
  const isSpectator = Boolean(game && localUid && !isRecordKeeper)

  const periodMode = normalizePeriodMode(game?.period_mode)
  const timeMode = periodMode === 'time'
  const clock = useMemo(() => readClock(game ?? {}), [game])
  const gameStatus = game?.status
  const clockActive = gameStatus === 'live' && clock.running
  useEffect(() => {
    if (!clockActive) { setNowMs(Date.now()); return }
    const id = window.setInterval(() => setNowMs(Date.now()), 500)
    return () => window.clearInterval(id)
  }, [clockActive, game?.clock_anchor_at])
  // Catch up time-mode periods whose clock ran out (also after reloads), and start
  // timing older live games. Writes only when the stored clock state changes.
  const liveTimePeriod = timeMode ? clockPeriod(clock, nowMs) : 0
  useEffect(() => {
    if (!gameId || gameStatus !== 'live' || !isRecordKeeper) return
    void applyClockActionLocal(gameId, 'sync')
  }, [gameId, gameStatus, liveTimePeriod, clockActive, isRecordKeeper])

  const activePlayerId = useMemo(() => {
    const onCourt = players.filter((p) => p.on_court !== false)
    const pool = onCourt.length > 0 ? onCourt : players
    if (selectedPlayerId && pool.some((p) => p.id === selectedPlayerId)) return selectedPlayerId
    return pool[0]?.id ?? null
  }, [players, selectedPlayerId])

  const homeLabel = game?.home_label?.trim() || 'Home'
  const awayLabel = game?.away_label?.trim() || 'Away'

  async function handleSubstitute(outId: string, inId: string) {
    if (!gameId) return
    const outName = players.find((p) => p.id === outId)?.guest_name ?? 'Player'
    const inName = players.find((p) => p.id === inId)?.guest_name ?? 'Player'
    const ok = await substitutePlayerLocal(gameId, outId, inId)
    if (!ok) return
    setSelectedPlayerId(inId)
    setSheetPlayerId((cur) => (cur ? inId : cur))
    setSubMsg('⇄ Subbed in ' + inName + ' for ' + outName)
  }

  async function handleAddBenchPlayer(name: string, side: Side) {
    if (!gameId) return
    return addGamePlayerLocal({ game_id: gameId, guest_name: name, side, on_court: false })
  }

  async function handleSwitchSide(playerId: string) {
    if (!gameId || !game || game.status === 'completed') return
    const res = await switchPlayerSideLocal(gameId, playerId)
    if (!res) return
    const name = res.player.guest_name ?? 'Player'
    setSubMsg('⇄ Moved ' + name + ' to ' + (res.to === 'home' ? homeLabel : awayLabel) + (res.onCourt ? ' · on court' : ' · bench'))
    closeSheet()
  }

  const activeEvents = useMemo(() => events.filter((e) => !e.voided), [events])
  const lastEvent = activeEvents[activeEvents.length - 1] ?? null

  const homeIds = useMemo(() => new Set(players.filter((p) => p.side === 'home').map((p) => p.id)), [players])
  const awayIds = useMemo(() => new Set(players.filter((p) => p.side === 'away').map((p) => p.id)), [players])
  const homeScore = useMemo(() => teamPoints(activeEvents, homeIds), [activeEvents, homeIds])
  const awayScore = useMemo(() => teamPoints(activeEvents, awayIds), [activeEvents, awayIds])

  const targetScore = normalizeTargetScore(game?.target_score ?? DEFAULT_TARGET_SCORE)
  const periodFormat = normalizePeriodFormat(game?.period_format ?? DEFAULT_PERIOD_FORMAT)
  const foulLimit = normalizeFoulLimit(game?.team_foul_limit ?? DEFAULT_TEAM_FOUL_LIMIT)
  const timePeriod = timeMode ? clockPeriod(clock, nowMs) : 1
  const flow = useMemo(
    () => computeGameFlow(events, players, { targetScore, periodFormat, teamFoulLimit: foulLimit, periodMode, timePeriod }),
    [events, players, targetScore, periodFormat, foulLimit, periodMode, timePeriod],
  )
  const periodDurations = useMemo(() => {
    const all = allPeriodElapsed(clock, nowMs)
    while (all.length < flow.teamStats.length) all.push(0)
    return all
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clock, nowMs, clockActive, flow.teamStats.length])
  const periodBadge = timeMode
    ? clockPeriodLabel(periodFormat, flow.currentPeriod)
    : formatPeriodBadge(flow.currentPeriod, targetScore, periodFormat)

  // Correction (Minus) mode helpers
  const CORRECTABLE: { label: string; types: EventType[] }[] = [
    { label: 'FT', types: ['ft_made'] },
    { label: '2PT', types: ['fg2_made'] },
    { label: '3PT', types: ['fg3_made'] },
    { label: 'FT Miss', types: ['ft_miss'] },
    { label: '2PT Miss', types: ['fg2_miss'] },
    { label: '3PT Miss', types: ['fg3_miss'] },
    { label: 'OR', types: ['reb_off'] },
    { label: 'DF', types: ['reb_def'] },
    { label: 'AST', types: ['ast'] },
    { label: 'STL', types: ['stl'] },
    { label: 'BLK', types: ['blk'] },
    { label: 'FOUL', types: ['pf'] },
    { label: 'TOV', types: ['tov'] },
  ]
  const playerStatCount = (types: EventType[]) =>
    activePlayerId ? activeEvents.filter((e) => e.game_player_id === activePlayerId && types.includes(e.event_type)).length : 0
  const corrections = useMemo(
    () => events.filter((e) => e.voided && e.void_reason === 'correction')
      .sort((a, b) => ((a.voided_at ?? '') < (b.voided_at ?? '') ? 1 : -1)),
    [events],
  )
  const statName = (t: EventType) => CORRECTABLE.find((c) => c.types.includes(t))?.label ?? EVENT_LABELS[t]
  const eventPeriodLabel = (e: GameEvent) => clockPeriodLabel(periodFormat, e.period_number ?? e.period ?? 1)

  async function handleCorrect(types: EventType[]) {
    if (!gameId || !activePlayerId || !isRecordKeeper) return
    const uid = await getLocalUserId(user?.id ?? null)
    const name = playerNameById.get(activePlayerId) ?? 'Player'
    const removed = await correctPlayerStatLocal({ game_id: gameId, game_player_id: activePlayerId, event_types: types, corrected_by: uid })
    setCorrectMsg(removed
      ? '− Corrected ' + statName(removed.event_type) + ' · ' + name + ' · ' + eventPeriodLabel(removed)
      : name + ' has no ' + statName(types[0]) + ' to remove')
  }

  async function clockAction(kind: 'start' | 'pause' | 'next' | 'previous') {
    if (!gameId) return
    const fn = kind === 'start' ? startClock : kind === 'pause' ? pauseClock : kind === 'next' ? nextTimePeriod : previousTimePeriod
    await applyClockActionLocal(gameId, kind, fn)
    setNowMs(Date.now())
  }

  const playerNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const p of players) map.set(p.id, p.guest_name ?? 'Player')
    return map
  }, [players])

  async function handleAddPlayer(e: FormEvent) {
    e.preventDefault()
    const name = newPlayerName.trim()
    if (!gameId || !name) return
    const side = newPlayerSide
    const jersey = newPlayerJersey === '' ? null : gamePosition(Number(newPlayerJersey))
    setNewPlayerName('')
    setNewPlayerJersey('')
    const added = await addGamePlayerLocal({
      game_id: gameId,
      guest_name: name,
      side,
      on_court: await defaultOnCourtForSide(gameId, side),
      jersey_number: jersey,
    })
    setSelectedPlayerId(added.id)
  }

  async function handleLog(eventType: EventType) {
    if (!gameId || !activePlayerId) return
    const uid = await getLocalUserId(user?.id ?? null)
    await recordEventAndUpdateScoreLocal({
      game_id: gameId,
      game_player_id: activePlayerId,
      recorded_by: uid,
      event_type: eventType,
    })
    void trackEvent('stat_logged', { game_id: gameId, event_type: eventType })
  }

  async function handleUndo() {
    if (!gameId) return
    await voidLatestGameEventLocal(gameId)
  }

  async function startGame() {
    if (!gameId || !game || game.status === 'live') return
    const wasScheduled = game.status === 'scheduled'
    await updateGameLocal(gameId, { status: 'live' })
    // Competition Started alert: participants + active followers of the court, organizer,
    // participating teams or players are notified (never anyone who unfollowed).
    if (wasScheduled) {
      try { await createCompetitionAlertLocal(gameId) } catch { /* alert is best-effort; the game still starts */ }
    }
    if (wasScheduled) void trackEvent('game_started', { game_id: gameId, is_team_game: Boolean(game.team_id), explicit_start: true })
  }

  async function endGame() {
    if (!gameId || !game || game.status === 'completed') return
    const next = 'completed'
    await updateGameLocal(gameId, { status: next, home_score: homeScore, away_score: awayScore })
    await advanceBracketFromGameLocal(gameId, homeScore, awayScore)
    if (next === 'completed') {
      void trackEvent('game_completed', { game_id: gameId, home_score: homeScore, away_score: awayScore, events: activeEvents.length })
      try {
        const [allGames, allPlayers, allEvents, profiles] = await Promise.all([
          db.games.toArray(),
          db.game_players.toArray(),
          db.game_events.toArray(),
          db.profiles.toArray(),
        ])
        const hl = computePostGameHighlights({
          game: { ...game, status: 'completed', home_score: homeScore, away_score: awayScore },
          players,
          events,
          allGames,
          allPlayers,
          allEvents,
          profiles,
          currentUserId: localUid,
        })
        if (hl) setCelebrationHighlights(hl)
      } catch { /* non-blocking celebration */ }
    }
  }

  if (!gameId) {
    return <p className="text-sm text-muted">Game not found.</p>
  }
  if (game === undefined) {
    return <p className="text-sm text-muted">Loading game…</p>
  }
  if (!game) {
    return (
      <section className="space-y-3">
        <p className="font-bold">Game not found on this device.</p>
        <BackButton to="/" label="Back to Games" />
      </section>
    )
  }

  const resumeBlocked = timeMode && game.status === 'live' && periodExpired(clock, nowMs)
  const sheetPlayer = sheetPlayerId ? players.find((p) => p.id === sheetPlayerId) ?? null : null
  const openShareCard = (variant: ShareCardVariant, playerId: string | null = null) => {
    setShareVariant(variant)
    setSharePlayerId(playerId)
    setShareOpen(true)
  }

  const handleSendClaimLink = async (player: GamePlayer) => {
    const claim = await createGameStatClaim({
      game,
      player,
      players,
      events,
      homeLabel,
      awayLabel,
      createdBy: localUid || game.created_by,
    })
    const origin = typeof window !== 'undefined' ? window.location.origin : undefined
    const url = buildClaimUrl(claim, origin)
    const waText = buildClaimWhatsAppMessage(claim, url)
    const waUrl = buildWhatsAppShareUrl(waText)
    setClaimBanner({ playerName: claim.player_name, url, waUrl })
    try {
      await navigator.clipboard?.writeText(waText)
    } catch {
      // Clipboard may be unavailable; banner still shows WhatsApp & Copy actions.
    }
  }

  const recent = activeEvents.slice(-5).reverse()

  return (
    <section className="quicklog-page space-y-3.5">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <BackButton to="/" label="Games" aria-label="← Games" />
        {!isSpectator && (
        <div className="flex shrink-0 items-center gap-2.5" data-testid="game-controls">
          {game.status === 'scheduled' && (
            <button
              type="button"
              onClick={() => void startGame()}
              className="btn min-h-11 rounded-full px-6 py-2.5 text-sm font-black"
              data-testid="game-start"
            >
              Start
            </button>
          )}
          {game.status === 'live' && (
            clock.running ? (
              <button
                type="button"
                onClick={() => void clockAction('pause')}
                className="min-h-11 rounded-full border border-line bg-surface px-4 text-xs font-bold"
                data-testid="game-pause"
              >
                Pause
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void clockAction('start')}
                disabled={resumeBlocked}
                className="min-h-11 rounded-full border border-line bg-surface px-4 text-xs font-bold disabled:opacity-40"
                data-testid="game-resume"
              >
                Resume
              </button>
            )
          )}
          {game.status === 'completed' && (
            <button
              type="button"
              onClick={() => void startGame()}
              className="btn min-h-11 !rounded-full px-4 py-0 text-xs font-bold"
            >
              Final · Resume
            </button>
          )}
          {(game.status === 'live' || players.length > 0) && (
            <div className="relative">
              <button
                type="button"
                onClick={() => setMoreMenuOpen((v) => !v)}
                aria-expanded={moreMenuOpen}
                aria-haspopup="menu"
                aria-label="More game actions"
                data-testid="game-more-menu-toggle"
                className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface text-base font-black text-fg hover:bg-surface-2"
              >
                ⋯
              </button>
              {moreMenuOpen && (
                <div
                  role="menu"
                  aria-label="Game actions"
                  data-testid="game-more-menu"
                  className="absolute right-0 top-12 z-30 min-w-[11rem] overflow-hidden rounded-2xl border border-line bg-surface p-1.5 shadow-xl"
                >
                  {players.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false)
                        openShareCard(game.status === 'completed' ? 'recap' : 'player', players[0]?.id ?? null)
                      }}
                      data-testid="open-share-card-btn"
                      aria-label="Share Story Card"
                      className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-xs font-bold text-fg hover:bg-surface-2"
                    >
                      Share Card
                    </button>
                  )}
                  {game.status === 'live' && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false)
                        void endGame()
                      }}
                      data-testid="game-end"
                      className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-xs font-bold text-danger hover:bg-surface-2"
                    >
                      End game
                    </button>
                  )}
                  {game.status !== 'completed' && isRecordKeeper && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false)
                        setForfeitSide(null)
                        setForfeitModalOpen(true)
                      }}
                      data-testid="game-mark-forfeit"
                      className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-xs font-bold text-danger hover:bg-surface-2"
                    >
                      Mark Forfeit (Walkover)
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
        )}
      </div>

      {isSpectator && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            data-testid="spectator-badge"
            className="inline-flex items-center gap-1.5 rounded-full bg-brand-fill px-2.5 py-1 text-[10px] font-black tracking-wide text-white"
          >
            {game.status === 'live' && <span className="h-1.5 w-1.5 rounded-full bg-white" aria-hidden />}
            {game.status === 'live' ? 'LIVE SPECTATOR' : 'SPECTATOR'} · View only
          </span>
        </div>
      )}

      {game.status === 'scheduled' && (
        <p className="rounded-xl border border-line bg-surface px-4 py-2.5 text-center text-xs font-semibold text-muted" role="status" data-testid="scheduled-banner">
          {isSpectator ? 'Not started yet · you will see live stats here when it starts' : 'Not started · tap Start to begin'}
        </p>
      )}

      {/* Competition Court Map, Leave-By Timer & Role-Scoped Live ETA */}
      {(game.is_competition || game.venue_lat != null || game.scheduled_start_at) ? (
        <CompetitionMapPanel
          game={game}
          players={players}
          currentUserId={localUid}
          currentUserName={user?.email?.split('@')[0] || 'Player'}
        />
      ) : (
        game.status === 'scheduled' && isRecordKeeper && (
          <div className="space-y-2" data-testid="set-court-prompt">
            {!setupCourtOpen ? (
              <button
                type="button"
                onClick={() => {
                  setCourtDraft(emptyCompetitionDraft(game.court_name ?? ''))
                  setSetupCourtOpen(true)
                }}
                className="btn-ghost flex min-h-10 w-full items-center justify-between px-3.5 text-xs font-bold"
              >
                <span>📍 Set court pin &amp; tip-off time</span>
                <span className="text-muted">+ Add</span>
              </button>
            ) : (
              <div className="card space-y-2.5">
                <div className="flex items-center justify-between">
                  <h2 className="eyebrow">Set court &amp; tip-off</h2>
                  <button type="button" onClick={() => setSetupCourtOpen(false)} className="btn-ghost min-h-8 px-2.5 text-xs font-bold">
                    Cancel
                  </button>
                </div>
                <CourtLocationPicker value={courtDraft} onChange={setCourtDraft} />
                <button
                  type="button"
                  onClick={async () => {
                    await updateGameLocal(game.id, {
                      is_competition: courtDraft.is_competition,
                      venue_name: courtDraft.venue_name.trim() || null,
                      court_name: courtDraft.venue_name.trim() || game.court_name,
                      venue_address: courtDraft.venue_address.trim() || null,
                      venue_lat: courtDraft.venue_lat,
                      venue_lng: courtDraft.venue_lng,
                      scheduled_start_at: courtDraft.scheduled_start_at,
                      arrival_buffer_mins: courtDraft.arrival_buffer_mins,
                      traffic_level: courtDraft.traffic_level,
                    })
                    setSetupCourtOpen(false)
                  }}
                  className="btn min-h-10 w-full text-xs font-extrabold"
                >
                  Save court &amp; tip-off
                </button>
              </div>
            )}
          </div>
        )
      )}

      {/* Scoreboard */}
      <div className="card quicklog-scoreboard space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-xl font-bold leading-tight tracking-tight">{game.title ?? 'Pickup game'}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1" data-testid="competition-follow-row">
            <p className="min-w-0 truncate text-xs text-muted">
              {game.court_name ?? 'Court not set'} · {game.team_id ? 'Team game' : 'Pickup'}{(game.home_label || game.away_label) ? ' · ' + homeLabel + ' vs ' + awayLabel : ''}
            </p>
            {(game.venue_name?.trim() || game.court_name?.trim()) && (
              <FollowButton compact targetType="court" targetId={courtTargetId(game.venue_name?.trim() || game.court_name)} label={game.venue_name?.trim() || game.court_name} />
            )}
            {localUid && game.created_by !== localUid && (
              <FollowButton compact targetType="organizer" targetId={game.created_by} label="organizer" />
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-baseline gap-2 text-right tabular-nums" aria-label="Scoreboard">
          <div className="flex shrink-0 flex-col items-center gap-1">
            <span className="block max-w-[4.5rem] truncate text-[10px] font-bold uppercase tracking-[0.08em] text-muted">{homeLabel}</span>
            <span className="hero-num" data-testid="home-score">{homeScore}</span>
          </div>
          <span className="shrink-0 self-end pb-1 text-2xl font-bold text-muted">–</span>
          <div className="flex shrink-0 flex-col items-center gap-1">
            <span className="block max-w-[4.5rem] truncate text-[10px] font-bold uppercase tracking-[0.08em] text-muted">{awayLabel}</span>
            <span className="hero-num" data-testid="away-score">{awayScore}</span>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold" data-testid="period-status">
        <GameVerificationLabel game={game} />
        <ScrimmageBadge game={game} />
        <span className="rounded-full border border-line bg-surface px-3 py-1" data-testid="period-badge">
          {periodBadge}
        </span>
        <span className="rounded-full border border-line bg-surface px-3 py-1" data-testid="target-badge">{timeMode ? 'Target ' + targetScore + ' (advisory)' : 'To ' + targetScore}</span>
        <span className="rounded-full border border-line bg-surface px-3 py-1 tabular-nums" data-testid="team-fouls">
          Fouls H {flow.currentFouls.home} · A {flow.currentFouls.away}
        </span>
        {flow.targetReached && game.status !== 'completed' && (
          <span className="rounded-full bg-surface px-2.5 py-1 text-ok">{timeMode ? 'Target reached · advisory only, clock decides periods' : 'Target reached · End game when ready'}</span>
        )}
      </div>
      {(flow.currentBonus.home || flow.currentBonus.away) && game.status !== 'completed' && (
        <div role="status" data-testid="bonus-badge"
          className="rounded-xl border-2 border-warn bg-warn/10 px-3 py-2 text-center text-sm font-black text-warn">
          BONUS · Free Throws
          <span className="block text-[11px] font-bold">
            {[flow.currentBonus.home ? 'Away shoots (Home ' + flow.currentFouls.home + ' fouls)' : null,
              flow.currentBonus.away ? 'Home shoots (Away ' + flow.currentFouls.away + ' fouls)' : null].filter(Boolean).join(' · ')}
            {' · limit ' + foulLimit}
          </span>
        </div>
      )}
        <PeriodClock
          clock={clock}
          nowMs={nowMs}
          status={game.status}
          format={periodFormat}
          canControl={isRecordKeeper}
          onNext={() => void clockAction('next')}
          onPrevious={() => void clockAction('previous')}
        />
        <ActivePeriodTeamRollup
          periodLabel={periodBadge.split(' · ')[0]}
          home={flow.currentTeamStats.home}
          away={flow.currentTeamStats.away}
          homeLabel={homeLabel}
          awayLabel={awayLabel}
          bonus={flow.currentBonus}
        />
      </div>

      {/* Quick-Log: mini court lineup. Tap a player to slide up their stat sheet. */}
      {!isSpectator && (
      <div className="card space-y-3 !px-3 !pb-3 !pt-4" aria-label="Quick-Log controls">
        <div className="flex items-center justify-between gap-3 px-1">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="eyebrow truncate">Quick-Log · Court</span>
            {players.length === 0
              ? <span className="text-xs text-warn">Add a player first</span>
              : <span className="text-xs text-muted">Tap a player to log stats</span>}
          </div>
          {game.status !== 'completed' && isRecordKeeper && (
            <button type="button" onClick={() => setLateOpen(true)} data-testid="add-latecomer"
              className="min-h-10 shrink-0 whitespace-nowrap rounded-full border border-fg px-4 py-2 text-xs font-black">
              + Add player
            </button>
          )}
        </div>

        <MiniCourtLineup
          players={players}
          events={events}
          activePlayerId={activePlayerId}
          sheetOpen={sheetPlayerId !== null}
          homeLabel={homeLabel}
          awayLabel={awayLabel}
          onSelectPlayer={openSheet}
        />
        {subMsg && (
          <p role="status" data-testid="sub-confirmation" className="rounded-lg bg-surface px-3 py-1.5 text-xs font-black">{subMsg}</p>
        )}


        {/* Tap feedback stays visible on the court after the sheet closes */}
        {!sheetPlayer && (
                <p
          role="status"
          aria-live="polite"
          data-testid="last-tap"
          className={'flex min-h-8 items-center rounded-lg px-2.5 text-xs font-bold ' + (lastEvent ? 'bg-surface text-fg' : 'text-muted')}
        >
          {lastEvent
            ? '✓ Logged ' + EVENT_LABELS[lastEvent.event_type] + ' · ' + (playerNameById.get(lastEvent.game_player_id) ?? 'Player')
            : activePlayerId ? 'Tap a stat to log it' : 'Add a player, pick them, then tap +2'}
        </p>


        )}
        {!sheetPlayer && (
                <button
          type="button"
          disabled={!lastEvent}
          onClick={() => void handleUndo()}
          className="btn-ghost h-10 min-h-0 w-full border-warn/50 text-xs font-bold disabled:opacity-40"
        >
          {lastEvent
            ? 'Undo (' + EVENT_LABELS[lastEvent.event_type] + ' · ' + (playerNameById.get(lastEvent.game_player_id) ?? 'Player') + ')'
            : 'Undo'}
        </button>

        )}
      </div>
      )}

      {sheetPlayer && !isSpectator && (
        <PlayerStatSheet
          player={sheetPlayer}
          players={players}
          events={events}
          sideLabel={sheetPlayer.side === 'home' ? homeLabel : awayLabel}
          isRecordKeeper={isRecordKeeper}
          canCorrect={Boolean(isRecordKeeper && game.status !== 'completed')}
          correcting={correcting}
          onToggleCorrecting={() => { setCorrecting((c) => !c); setCorrectMsg(null) }}
          onClose={closeSheet}
          onSubstitute={handleSubstitute}
          onAddBenchPlayer={handleAddBenchPlayer}
          oppositeSideLabel={game.status !== 'completed' && isRecordKeeper ? (sheetPlayer.side === 'home' ? awayLabel : homeLabel) : undefined}
          onSwitchSide={game.status !== 'completed' && isRecordKeeper ? handleSwitchSide : undefined}
          feedback={(
            <>
        {correcting && isRecordKeeper && (
          <p role="status" data-testid="correct-hint" className="rounded-lg border border-warn/60 bg-warn/10 px-3 py-1.5 text-xs font-black">
            Correction mode: tap − to remove {playerNameById.get(activePlayerId ?? '') ?? 'the selected player'}&apos;s latest matching stat. Stats never go below 0.
          </p>
        )}
        {correctMsg && (
          <p role="status" data-testid="correct-confirmation" className="rounded-lg bg-surface px-3 py-1.5 text-xs font-black">{correctMsg}</p>
        )}


                <p
          role="status"
          aria-live="polite"
          data-testid="last-tap"
          className={'flex min-h-7 items-center rounded-lg px-2.5 text-xs font-bold ' + (lastEvent ? 'bg-surface-2 text-fg' : 'text-muted')}
        >
          {lastEvent
            ? '✓ Logged ' + EVENT_LABELS[lastEvent.event_type] + ' · ' + (playerNameById.get(lastEvent.game_player_id) ?? 'Player')
            : activePlayerId ? 'Tap a stat to log it' : 'Add a player, pick them, then tap +2'}
        </p>

            </>
          )}
          correctPad={(
          <div className="grid grid-cols-3 gap-2" data-testid="correct-pad" aria-label="Correction buttons">
            {CORRECTABLE.map((c) => {
              const n = playerStatCount(c.types)
              return (
                <button
                  key={c.label}
                  type="button"
                  disabled={!activePlayerId || n === 0}
                  onClick={() => void handleCorrect(c.types)}
                  aria-label={'Remove one ' + c.label + ' from ' + (playerNameById.get(activePlayerId ?? '') ?? 'player')}
                  className="btn-ghost h-11 min-h-0 border-warn/60 text-xs font-bold text-warn active:scale-95 disabled:opacity-30"
                >
                  −{c.label}
                  <span className="block text-[10px] font-bold text-muted">{n} logged</span>
                </button>
              )
            })}
          </div>
        
          )}
          statPad={(
            <>

          <>
            {/* Hero Scoring Split: prominent +1 FT / +2 / +3 Strong black buttons; smaller Miss underneath */}
            <div className="grid grid-cols-3 gap-2" data-testid="scoring-split-pad">
              {SCORE_PAIRS.map((pair) => (
                <div key={pair.make.type} className="flex flex-col gap-1.5">
                  <button
                    type="button"
                    disabled={!activePlayerId}
                    data-testid={'stat-btn-' + pair.make.type}
                    onClick={() => void handleLog(pair.make.type)}
                    className="btn-strong h-14 w-full text-lg font-black tracking-tight active:scale-95"
                  >
                    {pair.make.label}
                  </button>
                  <button
                    type="button"
                    disabled={!activePlayerId}
                    aria-label={pair.miss.ariaLabel}
                    data-testid={'stat-btn-' + pair.miss.type}
                    onClick={() => void handleLog(pair.miss.type)}
                    className="flex h-8 w-full items-center justify-center rounded-lg border border-line bg-surface-2 px-1.5 text-[11px] font-semibold text-muted transition hover:border-fg/40 hover:text-fg active:scale-95 disabled:opacity-40"
                  >
                    {pair.miss.label}
                  </button>
                </div>
              ))}
            </div>

            {/* Secondary stats: Rebounds (OR / DF) & Box stats (AST, STL, BLK, FOUL, TOV) visually smaller */}
            <div className="grid grid-cols-2 gap-1.5" data-testid="rebound-split-pad">
              {REBOUND_ACTIONS.map((a) => (
                <button
                  key={a.type}
                  type="button"
                  disabled={!activePlayerId}
                  aria-label={a.ariaLabel}
                  data-testid={'stat-btn-' + a.type}
                  onClick={() => void handleLog(a.type)}
                  className="btn-ghost flex h-9 min-h-0 flex-row items-center justify-center gap-1.5 py-1 leading-none active:scale-95 disabled:opacity-40"
                >
                  <span className="text-xs font-black">{a.label}</span>
                  <span className="text-[10px] font-semibold text-muted">{a.sublabel}</span>
                </button>
              ))}
            </div>

            <div className="grid grid-cols-5 gap-1.5">
              {[...STAT_ACTIONS_TOP, ...STAT_ACTIONS_BOTTOM].map((a) => (
                <button
                  key={a.type}
                  type="button"
                  disabled={!activePlayerId}
                  data-testid={'stat-btn-' + a.type}
                  onClick={() => void handleLog(a.type)}
                  className="btn-ghost h-9 min-h-0 px-1 text-[11px] font-bold active:scale-95 disabled:opacity-40"
                >
                  {a.label}
                </button>
              ))}
            </div>
          </>
            </>
          )}
          undo={(
                <button
          type="button"
          disabled={!lastEvent}
          onClick={() => void handleUndo()}
          className="btn-ghost h-10 min-h-0 min-w-0 flex-1 truncate border-warn/50 px-3 text-xs font-bold disabled:opacity-40"
        >
          {lastEvent
            ? 'Undo (' + EVENT_LABELS[lastEvent.event_type] + ' · ' + (playerNameById.get(lastEvent.game_player_id) ?? 'Player') + ')'
            : 'Undo'}
        </button>

          )}
        />
      )}

      {/* Player selector & quick-add: tucked behind + Add player (progressive disclosure) */}
      {!isSpectator && (quickAddOpen || game.status === 'completed') && (
      <div id="quick-add-card" className="card space-y-3" data-testid="quick-add-card">
        <div className="flex items-center justify-between">
          <h2 className="eyebrow">{players.length > 0 ? 'Players' : 'Add players to start logging'}</h2>
          <span className="flex items-center gap-2">
            <span className="text-xs text-muted">{players.length} on court</span>
            {game.status !== 'completed' && <button type="button" onClick={() => setQuickAddOpen(false)} aria-label="Close quick-add"
              className="flex h-8 w-8 items-center justify-center rounded-full border border-line text-sm font-black">×</button>}
          </span>
        </div>

        <form onSubmit={(e) => void handleAddPlayer(e)} className="grid grid-cols-12 gap-2.5">
          <input
            className="input col-span-12 mt-0 min-h-11 py-2 text-sm"
            placeholder="Quick-add player"
            aria-label="Quick-add player name"
            value={newPlayerName}
            onChange={(e) => setNewPlayerName(e.target.value)}
          />
          <CustomSelect
            className="col-span-7"
            triggerClassName="!mt-0 min-h-11 py-2 text-sm"
            aria-label="Player side"
            value={newPlayerSide}
            onChange={(v) => setNewPlayerSide(v as Side)}
            options={[{ value: 'home', label: 'Home' }, { value: 'away', label: 'Away' }]}
          />
          <CustomSelect
            className="col-span-5"
            triggerClassName="!mt-0 min-h-11 py-2 text-sm"
            aria-label="Position today"
            value={newPlayerJersey}
            onChange={setNewPlayerJersey}
            options={[{ value: '', label: 'Pos' }, ...GAME_POSITIONS.map((p) => ({ value: String(p.value), label: p.label }))]}
          />
          <button type="submit" className="btn-ghost col-span-12 min-h-11 text-sm">
            + Add player to game
          </button>
        </form>
      </div>
      )}

      {claimBanner && (
        <div
          className="card flex flex-wrap items-center justify-between gap-2.5 border-brand/30 bg-brand-soft/30 !py-3"
          data-testid="claim-link-banner"
          role="status"
        >
          <div className="min-w-0 flex-1">
            <p className="text-xs font-black text-fg">Claim link ready for {claimBanner.playerName}</p>
            <p className="truncate text-[11px] text-muted">{claimBanner.url}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <a
              href={claimBanner.waUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="claim-banner-whatsapp"
              className="inline-flex h-8 items-center rounded-full bg-[#166534] px-3 text-[11px] font-bold text-white"
            >
              WhatsApp
            </a>
            <button
              type="button"
              onClick={async () => {
                try { await navigator.clipboard?.writeText(claimBanner.url) } catch { /* ignore */ }
              }}
              className="inline-flex h-8 items-center rounded-full border border-line bg-surface px-2.5 text-[11px] font-bold text-fg"
            >
              Copy
            </button>
            <button
              type="button"
              onClick={() => setClaimBanner(null)}
              aria-label="Dismiss claim link banner"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold text-muted hover:text-fg"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      <GameVerificationPanel key={game.id} game={game} userId={user?.id ?? localUid} email={user?.email ?? null} />

      {/* Progressive disclosure: collapse team stats & box score while live; expanded when completed */}
      {game.status !== 'completed' && (
        <button
          type="button"
          onClick={() => setTeamStatsOpen((v) => !v)}
          aria-expanded={teamStatsOpen}
          aria-controls="team-stats-disclosure-panel"
          data-testid="team-stats-toggle"
          className="card flex min-h-11 w-full items-center justify-between gap-3 !py-2.5 text-left"
        >
          <span className="text-xs font-black uppercase tracking-wide text-fg">Team stats &amp; box score</span>
          <span className="flex items-center gap-1.5 text-xs font-bold text-muted">
            <span>{teamStatsOpen ? 'Hide' : 'Show'}</span>
            <span aria-hidden className="text-sm font-black text-brand">{teamStatsOpen ? '▴' : '▾'}</span>
          </span>
        </button>
      )}
      {(game.status === 'completed' || teamStatsOpen) && (
      <div id="team-stats-disclosure-panel">
      <GameStatsPanel
        game={game}
        players={players}
        events={events}
        homeLabel={homeLabel}
        awayLabel={awayLabel}
        boxScore={(
          <LiveBoxScore
            players={players}
            events={events}
            activePlayerId={activePlayerId}
            onSelectPlayer={isSpectator ? undefined : openSheet}
            fouls={flow.fouls}
            currentPeriod={flow.currentPeriod}
            teamStats={flow.teamStats}
            teamTotals={flow.teamTotals}
            homeLabel={homeLabel}
            awayLabel={awayLabel}
            periodDurations={periodDurations}
            onSharePlayerCard={(p) => openShareCard('player', p.id)}
            onSendClaimLink={(p) => void handleSendClaimLink(p)}
          />
        )}
      />
      </div>
      )}

      {/* Progressive disclosure: secondary blocks grouped under one collapsed toggle */}
      <button
        type="button"
        onClick={() => setMoreDetailsOpen((v) => !v)}
        aria-expanded={moreDetailsOpen}
        aria-controls="more-game-details"
        data-testid="more-game-details-toggle"
        className="card flex min-h-11 w-full items-center justify-between gap-3 !py-2.5 text-left"
      >
        <span className="text-xs font-black uppercase tracking-wide text-muted">More game details</span>
        <span className="flex items-center gap-2 text-[11px] font-bold text-muted">
          <span className="truncate">Time per period{corrections.length > 0 ? ' · corrections' : ''}{recent.length > 0 ? ' · recent taps' : ''}</span>
          <span aria-hidden className="text-sm font-black text-brand">{moreDetailsOpen ? '▴' : '▾'}</span>
        </span>
      </button>

      {moreDetailsOpen && (
      <div id="more-game-details" className="space-y-3.5" data-testid="more-game-details">
      {/* Recorded time per period (accountability in both period modes) */}
      <div className="card space-y-3" data-testid="period-durations">
        <h2 className="eyebrow">Time per period</h2>
        {/* Horizontal spreadsheet-style grid: period headers on top, times underneath. */}
        <div className="no-scrollbar overflow-x-auto rounded-xl border border-line">
          <table className="w-full table-fixed border-collapse text-center tabular-nums">
            <thead>
              <tr className="divide-x divide-line border-b border-line bg-surface-2/60">
                {flow.teamStats.map((p) => (
                  <th key={p.period} scope="col" className="whitespace-nowrap px-1 py-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">{p.label}</th>
                ))}
                <th scope="col" className="whitespace-nowrap px-1 py-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-fg">Total</th>
              </tr>
            </thead>
            <tbody>
              <tr className="divide-x divide-line">
                {flow.teamStats.map((p) => (
                  <td key={p.period} className="whitespace-nowrap px-1 py-2.5 text-[13px] font-medium text-fg" data-period={p.period}>{formatElapsed(periodDurations[p.period - 1] ?? 0)}</td>
                ))}
                <td className="whitespace-nowrap px-1 py-2.5 text-[13px] font-black text-fg" data-period="game">{formatElapsed(periodDurations.reduce((a, b) => a + b, 0))}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <span className="sr-only">
          {flow.teamStats.map((p) => p.label + ' ' + formatElapsed(periodDurations[p.period - 1] ?? 0)).join(' · ')}
          {' · Game ' + formatElapsed(periodDurations.reduce((a, b) => a + b, 0))}
        </span>
      </div>

      {/* Audit trail of corrections (Minus flow) */}
      {corrections.length > 0 && (
        <div className="card space-y-1.5" data-testid="audit-trail">
          <h2 className="text-xs font-black uppercase tracking-wide text-muted">Corrections audit trail</h2>
          <ul className="space-y-1 text-xs">
            {corrections.map((e) => (
              <li key={e.id} className="flex justify-between gap-2" data-testid="audit-entry">
                <span className="font-bold">
                  −{statName(e.event_type)} · {playerNameById.get(e.game_player_id) ?? 'Player'} · {eventPeriodLabel(e)}
                </span>
                <span className="text-muted tabular-nums">
                  {new Date(e.voided_at ?? e.updated_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Recent Play-by-Play */}
      {recent.length > 0 && (
        <div className="card space-y-1.5">
          <h2 className="text-xs font-black uppercase tracking-wide text-muted">Recent taps</h2>
          <ul className="space-y-1 text-xs">
            {recent.map((e) => (
              <li key={e.id} className="flex justify-between">
                <span className="font-bold">
                  {EVENT_LABELS[e.event_type]} · {playerNameById.get(e.game_player_id) ?? 'Player'}
                </span>
                <span className="text-muted tabular-nums">{new Date(e.occurred_at).toLocaleTimeString()}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      </div>
      )}

      <AddLatecomerSheet
        open={lateOpen && !isSpectator && game.status !== 'completed'}
        gameId={game.id}
        teamId={game.team_id ?? null}
        homeLabel={homeLabel}
        awayLabel={awayLabel}
        onClose={() => setLateOpen(false)}
        onAdded={(name, side, onCourt) => setSubMsg('+ Added ' + name + ' to ' + (side === 'home' ? homeLabel : awayLabel) + (onCourt ? ' · on court' : ' · bench'))}
      />
      <PostGameSummarySheet
        game={game}
        open={Boolean(celebrationHighlights)}
        onClose={() => setCelebrationHighlights(null)}
        highlights={celebrationHighlights}
        homeLabel={homeLabel}
        awayLabel={awayLabel}
        homeScore={homeScore}
        awayScore={awayScore}
        onShareCard={(pid) => openShareCard('player', pid)}
        onSendClaimLink={(p) => void handleSendClaimLink(p)}
      />

      <ShareCardSheet
        open={shareOpen}
        onClose={() => setShareOpen(false)}
        game={game}
        players={players}
        events={events}
        homeLabel={homeLabel}
        awayLabel={awayLabel}
        profiles={allProfiles}
        initialVariant={shareVariant}
        initialPlayerId={sharePlayerId}
        currentUserId={localUid}
      />
    
      {forfeitModalOpen && game && game.status !== 'completed' && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="Mark forfeit walkover"
        >
          <div className="w-full max-w-md space-y-4 rounded-3xl border border-line bg-surface p-5 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="type-section text-fg">Mark Forfeit (Walkover)</h3>
                <p className="mt-1 text-xs text-muted">
                  Select which team forfeited. The opposing team wins 20–0 (Final FF) and advances in the bracket. No player stats will be added to career averages or leaderboards.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close forfeit modal"
                onClick={() => setForfeitModalOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface-2 text-sm font-bold text-fg"
              >
                ✕
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="quicklog-forfeit-home"
                onClick={() => setForfeitSide('a')}
                className={
                  'min-h-11 rounded-xl border px-3 text-xs font-bold ' +
                  (forfeitSide === 'a' ? 'border-danger bg-danger/15 text-danger' : 'border-line bg-surface-2 text-fg')
                }
              >
                {homeLabel} Forfeits
              </button>
              <button
                type="button"
                data-testid="quicklog-forfeit-away"
                onClick={() => setForfeitSide('b')}
                className={
                  'min-h-11 rounded-xl border px-3 text-xs font-bold ' +
                  (forfeitSide === 'b' ? 'border-danger bg-danger/15 text-danger' : 'border-line bg-surface-2 text-fg')
                }
              >
                {awayLabel} Forfeits
              </button>
            </div>
            {forfeitSide && (
              <button
                type="button"
                data-testid="quicklog-confirm-forfeit"
                onClick={async () => {
                  if (!gameId) return
                  await markBracketMatchForfeitLocal({ gameId, forfeitedSide: forfeitSide, actorUserId: user?.id ?? localUid ?? null })
                  setForfeitModalOpen(false)
                  setForfeitSide(null)
                }}
                className="min-h-11 w-full rounded-full bg-danger px-4 text-xs font-extrabold text-white"
              >
                Confirm Forfeit ({forfeitSide === 'a' ? awayLabel : homeLabel} wins 20–0 FF)
              </button>
            )}
          </div>
        </div>
      )}
</section>
  )
}