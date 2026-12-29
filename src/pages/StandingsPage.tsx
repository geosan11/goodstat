import { isHooperProActive } from '../lib/plans'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { StandingsTable, type PlayerCategory, type StandingsRow } from '../components/StandingsTable'
import {
  ALL_COURTS, ALL_STATES, computeCourtPlayerStandings, computeCourtStandings, computeTeamStandings, filterGamesByCourt,
  filterGamesByState, filterGamesByTimeRange, listCourts, listStates, reconcileCourtSelection, stateScopeLabel,
  sortPlayerStandingsByFgPct, sortPlayerStandingsByStat, type PlayerStatKey, type StandingsTimeRange,
  DEFAULT_MIN_GAMES, MIN_GAMES_OPTIONS,
} from '../lib/standings'
import { FollowButton } from '../components/FollowButton'
import { courtTargetId } from '../lib/followsAndAlerts'
import { CourtsDirectory } from '../components/CourtsDirectory'
import { SheetModal } from '../components/SheetModal'
import { BackButton } from '../components/BackButton'
import { VerificationSummary } from '../components/GameVerification'
import { MostImprovedSection } from '../components/MostImprovedSection'
import { computeMostImproved } from '../lib/mostImproved'
import { useBatchedRows } from '../lib/listPaging'
import { ListLoadMore } from '../components/ListLoadMore'

type Tab = 'players' | 'courts' | 'teams'
const TABS: { key: Tab; label: string }[] = [
  { key: 'players', label: 'Players' },
  { key: 'courts', label: 'Courts' },
  { key: 'teams', label: 'Teams' },
]

const TIME_RANGES: { key: StandingsTimeRange; label: string }[] = [
  { key: 'all', label: 'All time' },
  { key: '30d', label: '30d' },
  { key: '7d', label: '7d' },
]

const isStat = (c: PlayerCategory): c is PlayerStatKey => c !== 'overall' && c !== 'form' && c !== 'fgPct'

/** Standings & Leaderboards: players per court, courts, and teams. All computed from local Dexie data. */
export function StandingsPage() {
  const { user } = useAuth()
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setUid) }, [user?.id])

  const games = useLiveQuery(() => db.games.toArray(), [])
  const players = useLiveQuery(() => db.game_players.toArray(), [])
  const events = useLiveQuery(() => db.game_events.toArray(), [])
  const teams = useLiveQuery(() => db.teams.toArray(), [])
  const profiles = useLiveQuery(() => db.profiles.toArray(), [])

  const [tab, setTab] = useState<Tab>('players')
  const [court, setCourt] = useState<string>(ALL_COURTS)
  const [state, setState] = useState<string>(ALL_STATES)
  const [category, setCategory] = useState<PlayerCategory>('overall')
  const [timeRange, setTimeRange] = useState<StandingsTimeRange>('all')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [playerQuery, setPlayerQuery] = useState('')
  const [teamMode, setTeamMode] = useState<'overall' | 'form'>('overall')
  const [minGames, setMinGames] = useState<number>(DEFAULT_MIN_GAMES)

  const loading = !games || !players || !events || !teams || !profiles
  const scopedGames = useMemo(() => filterGamesByTimeRange(games ?? [], timeRange), [games, timeRange])
  const states = useMemo(() => listStates(scopedGames), [scopedGames])
  const activeState = state === ALL_STATES || states.some((s) => s.toLowerCase() === state.toLowerCase()) ? state : ALL_STATES
  const stateGames = useMemo(() => filterGamesByState(scopedGames, activeState), [scopedGames, activeState])
  // Court options cascade from the selected state.
  const courts = useMemo(() => listCourts(stateGames), [stateGames])
  const activeCourt = reconcileCourtSelection(court, courts)
  // Courts & Teams boards honour the same state/court scope (time range stays as before: all time).
  const boardGames = useMemo(
    () => filterGamesByCourt(filterGamesByState(scopedGames, activeState), activeCourt),
    [scopedGames, activeState, activeCourt],
  )
  const stateFiltered = activeState !== ALL_STATES
  const activeFilterCount = (activeCourt !== ALL_COURTS ? 1 : 0) + (stateFiltered ? 1 : 0) + (timeRange !== 'all' ? 1 : 0) + (tab === 'players' && playerQuery.trim() ? 1 : 0) + (tab === 'players' && minGames !== DEFAULT_MIN_GAMES ? 1 : 0)
  const scopeLabel = activeCourt !== ALL_COURTS ? activeCourt : stateFiltered ? stateScopeLabel(activeState) : ALL_COURTS
  const selectState = (next: string) => {
    setState(next)
    // Drop a court selection that is not in the newly picked state.
    setCourt((prev) => reconcileCourtSelection(prev, listCourts(filterGamesByState(scopedGames, next))))
  }
  const resetFilters = () => { setCourt(ALL_COURTS); setState(ALL_STATES); setTimeRange('all'); setPlayerQuery(''); setMinGames(DEFAULT_MIN_GAMES) }

  const allPlayerRows = useMemo(() => {
    const base = computeCourtPlayerStandings(stateGames, players ?? [], events ?? [], activeCourt, { profiles: profiles ?? [], minGames })
    const sorted =
      category === 'fgPct'
        ? sortPlayerStandingsByFgPct(base)
        : isStat(category)
          ? sortPlayerStandingsByStat(base, category)
          : base
    const profileById = new Map((profiles ?? []).map((pr) => [pr.id, pr]))
    return sorted.map((p): StandingsRow => {
      const pid = p.key.startsWith('u:') ? p.key.slice(2) : null
      const verified = pid ? isHooperProActive(profileById.get(pid) ?? null) : false
      return {
        id: p.key, name: p.name, avatarUrl: p.avatarUrl, verified, mp: p.mp, w: p.w, l: p.l, pct: p.pct, form: p.form,
        verificationMix: p.verificationMix, confidence: p.confidence,
        statTotal: isStat(category) ? p.stats[category].total : undefined,
        statAvg: isStat(category) ? p.stats[category].avg : undefined,
        fgm: p.fgm, fga: p.fga, fgPct: p.fgPct,
      }
    })
  }, [stateGames, players, events, profiles, activeCourt, category, minGames])

  const playerRows = useMemo(() => {
    const q = playerQuery.trim().toLowerCase()
    if (!q) return allPlayerRows
    return allPlayerRows.filter((r) => r.name.toLowerCase().includes(q))
  }, [allPlayerRows, playerQuery])

  const eligiblePlayerCount = useMemo(
    () => computeCourtPlayerStandings(stateGames, players ?? [], events ?? [], activeCourt, { profiles: profiles ?? [], minGames: 1 }).length,
    [stateGames, players, events, profiles, activeCourt],
  )
  const hiddenBelowMin = Math.max(0, eligiblePlayerCount - allPlayerRows.length)

  const mostImproved = useMemo(() => {
    const rows = computeMostImproved(stateGames, players ?? [], events ?? [], activeCourt, { profiles: profiles ?? [], minGames })
    const q = playerQuery.trim().toLowerCase()
    return q ? rows.filter((r) => r.name.toLowerCase().includes(q)) : rows
  }, [stateGames, players, events, profiles, activeCourt, minGames, playerQuery])

  const courtRows = useMemo(() => computeCourtStandings(boardGames, players ?? [], events ?? []).map((c): StandingsRow => ({
    id: 'c:' + c.court, name: c.court, mp: c.mp, players: c.players, avgPts: c.avgPts,
  })), [boardGames, players, events])

  const teamRows = useMemo(() => computeTeamStandings(teams ?? [], boardGames, players ?? [], events ?? []).map((t): StandingsRow => ({
    id: t.teamId, name: t.name, mp: t.mp, w: t.w, l: t.l, pct: t.pct, form: t.form,
  })), [boardGames, teams, players, events])

  // Rankings are computed from ALL games above; only the rendered rows are batched 10 at a time.
  const playerBatch = useBatchedRows(playerRows, [tab, activeCourt, activeState, category, timeRange, playerQuery.trim().toLowerCase(), minGames].join('|'))
  const courtBatch = useBatchedRows(courtRows, [tab, activeCourt, activeState, timeRange].join('|'))
  const teamBatch = useBatchedRows(teamRows, [tab, activeCourt, activeState, timeRange, teamMode].join('|'))

  const followCourtBatch = useBatchedRows(courtRows, [tab, activeCourt, activeState, timeRange, 'follow-courts'].join('|'))
  const followTeamBatch = useBatchedRows(teamRows, [tab, activeCourt, activeState, timeRange, teamMode, 'follow-teams'].join('|'))

  const hasCompleted = (games ?? []).some((g) => g.status === 'completed' && !g.is_forfeit)

  return (
    <div className="space-y-3" data-testid="standings-page">
      <div className="space-y-2">
        <BackButton to="/" />
        <header>
          <h1 className="page-title">Standings &amp; Leaderboards</h1>
          <p className="mt-1 text-xs text-muted">Ranked from your completed games on this device.</p>
          <VerificationSummary games={boardGames.filter((g) => g.status === 'completed' && !g.is_forfeit)} className="mt-1" />
        </header>
      </div>

      <div className="flex gap-1 rounded-full bg-surface-2 p-1" role="tablist" aria-label="Standings sections">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={'h-9 flex-1 rounded-full px-3 text-xs font-bold transition-colors '
              + (tab === t.key ? 'bg-brand-fill text-white shadow-sm' : 'text-muted hover:text-fg')}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="text-sm text-muted">Loading standings…</p>
      ) : !hasCompleted && tab === 'courts' ? (
        <div className="space-y-3" role="tabpanel">
          <CourtsDirectory games={games ?? []} players={players ?? []} events={events ?? []} profiles={profiles ?? []} />
        </div>
      ) : !hasCompleted ? (
        <div className="card text-center" data-testid="standings-empty">
          <p className="text-base font-bold">No completed games yet</p>
          <p className="mt-1 text-sm text-muted">Finish a game and its players, court and teams will show up here.</p>
          <Link to="/" className="btn mt-4 inline-flex items-center justify-center">Start or log a game</Link>
        </div>
      ) : (
      <>
      <div className="flex items-center justify-between gap-2">
        <p className="type-meta min-w-0 truncate" data-testid="standings-scope">
          {scopeLabel}
          {timeRange !== 'all' ? ' · ' + (TIME_RANGES.find((t) => t.key === timeRange)?.label ?? timeRange) : ''}
          {tab === 'players' && playerQuery.trim() ? ' · “' + playerQuery.trim() + '”' : ''}
        </p>
        <button
          type="button"
          onClick={() => setFiltersOpen(true)}
          aria-expanded={filtersOpen}
          data-testid="standings-filters-toggle"
          className={'chip-filter min-h-11 shrink-0 px-3.5 ' + (activeFilterCount > 0 ? 'chip-filter-active' : '')}
        >
          <span>Filters</span>
          {activeFilterCount > 0 && (
            <span className="badge-red-sm inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-extrabold tabular-nums" data-testid="standings-filters-count">
              {activeFilterCount}
            </span>
          )}
        </button>
      </div>

      <SheetModal
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        ariaLabel="Standings filters"
        testId="standings-filters-sheet"
        containerClassName="flex items-end justify-center"
        panelClassName="max-h-[85dvh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-b-0 border-[var(--card-line)] bg-surface px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-3 shadow-2xl"
      >
        <div aria-hidden className="mx-auto mb-2 h-1 w-9 rounded-full bg-line" />
        <div className="flex items-center justify-between gap-2">
          <h2 className="type-section">Filters</h2>
          <div className="flex items-center gap-2">
            {activeFilterCount > 0 && (
              <button
                type="button"
                data-testid="standings-filters-reset"
                onClick={resetFilters}
                className="btn-quiet min-h-11 px-2 text-xs"
              >
                Reset
              </button>
            )}
            <button
              type="button"
              onClick={() => setFiltersOpen(false)}
              aria-label="Close filters"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-surface-2 text-sm font-black"
            >
              ✕
            </button>
          </div>
        </div>

        <div className="mt-4 space-y-4">
          {tab === 'players' && (
          <div>
            <p className="type-meta mb-2">Player name</p>
            <input
              type="search"
              value={playerQuery}
              onChange={(e) => setPlayerQuery(e.target.value)}
              placeholder="Filter players by name"
              aria-label="Filter players"
              data-testid="standings-player-search"
              className="input !mt-0 min-h-11 w-full text-sm"
            />
          </div>
          )}

          <div>
            <p className="type-meta mb-2">Time range</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Time range">
              {TIME_RANGES.map((tr) => (
                <button
                  key={tr.key}
                  type="button"
                  aria-pressed={timeRange === tr.key}
                  onClick={() => setTimeRange(tr.key)}
                  className={'chip-filter min-h-11 ' + (timeRange === tr.key ? 'chip-filter-active' : '')}
                >
                  {tr.label}
                </button>
              ))}
            </div>
          </div>

          {tab === 'players' && (
          <div>
            <p className="type-meta mb-2">Minimum games</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Minimum games">
              {MIN_GAMES_OPTIONS.map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={minGames === n}
                  onClick={() => setMinGames(n)}
                  data-testid={'standings-min-games-' + n}
                  className={'chip-filter !min-h-8 h-8 ' + (minGames === n ? 'chip-filter-active' : '')}
                >
                  {n}+ {n === 1 ? 'game' : 'games'}
                </button>
              ))}
            </div>
          </div>
          )}

          <div>
                <p className="type-meta mb-2">State</p>
                <div className="flex flex-wrap gap-2" role="group" aria-label="State">
                  {[ALL_STATES, ...states].map((st) => (
                    <button
                      key={st}
                      type="button"
                      aria-pressed={activeState === st}
                      onClick={() => selectState(st)}
                      className={'chip-filter min-h-11 ' + (activeState === st ? 'chip-filter-active' : '')}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="type-meta mb-2">Court</p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Court">
              {[ALL_COURTS, ...courts].map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={activeCourt === c}
                  onClick={() => setCourt(c)}
                  className={'chip-filter min-h-11 ' + (activeCourt === c ? 'chip-filter-active' : '')}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setFiltersOpen(false)}
            className="btn-strong w-full"
          >
            Done
          </button>
        </div>
      </SheetModal>

      {tab === 'players' ? (
        <div className="space-y-3" role="tabpanel">
          {activeCourt !== ALL_COURTS && (
            <div className="flex items-center justify-between gap-2 rounded-xl bg-surface px-3 py-1.5" data-testid="court-filter-follow">
              <span className="min-w-0 truncate text-xs font-bold">{activeCourt}</span>
              <FollowButton compact targetType="court" targetId={courtTargetId(activeCourt)} label={activeCourt} />
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Minimum games">
              {MIN_GAMES_OPTIONS.map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={minGames === n}
                  onClick={() => setMinGames(n)}
                  data-testid={'standings-min-games-pill-' + n}
                  className={'chip-filter !min-h-8 h-8 px-3 text-[11px] font-bold ' + (minGames === n ? 'chip-filter-active' : '')}
                >
                  {n}+
                </button>
              ))}
            </div>
            <p className="type-meta" data-testid="standings-min-games-note">
              {hiddenBelowMin > 0
                ? hiddenBelowMin + (hiddenBelowMin === 1 ? ' player' : ' players') + ' hidden below ' + minGames + (minGames === 1 ? ' game' : ' games')
                : 'Ranked: min ' + minGames + (minGames === 1 ? ' game' : ' games') + ' · verification-weighted rates'}
            </p>
          </div>
          <StandingsTable
            variant="players"
            rows={playerRows}
            title={scopeLabel}
            category={category}
            onCategoryChange={setCategory}
            highlightId={uid ? 'u:' + uid : null}
            snapshotScope={timeRange}
            visibleCount={playerBatch.visibleCount}
            onRevealRows={playerBatch.ensureVisible}
            emptyText={playerQuery.trim() ? 'No player matches your search.' : 'No players recorded in completed games at this court yet.'}
          />
          {playerRows.length > 0 && (
            <ListLoadMore sentinelRef={playerBatch.sentinelRef} loadingMore={false} done={playerBatch.done} testId="standings-players-load-more" />
          )}
          <MostImprovedSection rows={mostImproved} />
        </div>
      ) : tab === 'courts' ? (
        <div className="space-y-3" role="tabpanel">
          <CourtsDirectory games={games ?? []} players={players ?? []} events={events ?? []} profiles={profiles ?? []} />
          <StandingsTable variant="courts" rows={courtRows} title="Courts" visibleCount={courtBatch.visibleCount} emptyText="No completed games at any court yet." />
          {courtRows.length > 0 && (
            <ListLoadMore sentinelRef={courtBatch.sentinelRef} loadingMore={false} done={courtBatch.done} testId="standings-courts-load-more" />
          )}
          {courtRows.length > 0 && (
            <details className="card group !py-2.5" data-testid="standings-follow-courts">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-bold select-none"><span>Follow courts for live start alerts</span><span aria-hidden className="text-xs text-muted transition-transform group-open:rotate-180">▾</span></summary>
              <ul className="mt-2 space-y-0.5">
                {courtRows.slice(0, followCourtBatch.visibleCount).map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="min-w-0 truncate text-xs font-semibold">{c.name}</span>
                    <FollowButton compact targetType="court" targetId={courtTargetId(c.name)} label={c.name} />
                  </li>
                ))}
              </ul>
              <ListLoadMore sentinelRef={followCourtBatch.sentinelRef} loadingMore={false} done={followCourtBatch.done} testId="standings-follow-courts-load-more" />
            </details>
          )}
        </div>
      ) : (
        <div className="space-y-2" role="tabpanel">
          <StandingsTable
            variant="teams"
            rows={teamRows}
            title="Teams"
            mode={teamMode}
            onModeChange={setTeamMode}
            visibleCount={teamBatch.visibleCount}
            emptyText="No named teams in completed games yet. Give the sides names (e.g. “Younger Guys” vs “Veterans”) when starting a game."
          />
          {teamRows.length > 0 && (
            <ListLoadMore sentinelRef={teamBatch.sentinelRef} loadingMore={false} done={teamBatch.done} testId="standings-teams-load-more" />
          )}
          {teamRows.length > 0 && (
            <details className="card group !py-2.5" data-testid="standings-follow-teams">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-bold select-none"><span>Follow teams for live start alerts</span><span aria-hidden className="text-xs text-muted transition-transform group-open:rotate-180">▾</span></summary>
              <ul className="mt-2 space-y-0.5">
                {teamRows.slice(0, followTeamBatch.visibleCount).map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span className="min-w-0 truncate text-xs font-semibold">{t.name}</span>
                    <FollowButton compact targetType="team" targetId={t.id} label={t.name} />
                  </li>
                ))}
              </ul>
              <ListLoadMore sentinelRef={followTeamBatch.sentinelRef} loadingMore={false} done={followTeamBatch.done} testId="standings-follow-teams-load-more" />
            </details>
          )}
        </div>
      )}
      </>
      )}
    </div>
  )
}
