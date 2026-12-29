import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { FollowButton } from './FollowButton'
import { SheetModal } from './SheetModal'
import { PlayerAvatar } from './PlayerAvatar'
import { AchievementIcon } from './AchievementIcon'
import { courtTargetId } from '../lib/followsAndAlerts'
import { LAGOS_COURTS, lagosCourtAreas, searchLagosCourts, type LagosCourt } from '../data/lagosCourts'
import { computeCourtActivityMap, courtKey, UNLISTED_COURT, type CourtActivity } from '../lib/standings'
import type { Game, GameEvent, GamePlayer, Profile } from '../lib/types'
import { useBatchedRows } from '../lib/listPaging'
import { ListLoadMore } from './ListLoadMore'

type QuickFilter = 'all' | 'active' | 'indoor' | 'outdoor'

interface EnrichedCourt {
  slug: string
  name: string
  area: string
  lga: string
  indoor: boolean | null
  lat?: number | null
  lng?: number | null
  custom: boolean
  activity: CourtActivity | null
}

function formatLastPlayed(iso: string | null): string | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  const diffDays = Math.floor((Date.now() - ms) / (24 * 60 * 60 * 1000))
  if (diffDays <= 0) return 'Today'
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 7) return diffDays + 'd ago'
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export interface CourtsDirectoryProps {
  games?: Game[]
  players?: GamePlayer[]
  events?: GameEvent[]
  profiles?: Profile[]
}

/**
 * Lagos Courts Directory enriched with real local Dexie game activity, live run indicators,
 * King of the Court (from real completed games only), detail sheet, and quick Log Game CTA.
 */
export function CourtsDirectory({ games = [], players = [], events = [], profiles = [] }: CourtsDirectoryProps) {
  const navigate = useNavigate()
  const [query, setQuery] = useState('')
  const [area, setArea] = useState<string>('all')
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all')
  const [selected, setSelected] = useState<EnrichedCourt | null>(null)

  const areas = useMemo(() => lagosCourtAreas(), [])

  const activityMap = useMemo(
    () => computeCourtActivityMap(games, players, events, { profiles }),
    [games, players, events, profiles],
  )

  const allCourts = useMemo<EnrichedCourt[]>(() => {
    const matchedKeys = new Set<string>()
    const seeded: EnrichedCourt[] = LAGOS_COURTS.map((c: LagosCourt) => {
      const k = courtKey(c.name)
      const act = activityMap.get(k) ?? null
      if (act) matchedKeys.add(k)
      return {
        slug: c.slug,
        name: c.name,
        area: c.area,
        lga: c.lga,
        indoor: c.indoor,
        lat: c.lat ?? null,
        lng: c.lng ?? null,
        custom: false,
        activity: act,
      }
    })

    // Include user-logged courts not in the Lagos catalog so active local courts are always visible
    const customs: EnrichedCourt[] = []
    for (const [k, act] of activityMap.entries()) {
      if (matchedKeys.has(k) || k === UNLISTED_COURT.toLowerCase()) continue
      customs.push({
        slug: 'custom-' + k.replace(/[^a-z0-9]+/g, '-'),
        name: act.court,
        area: 'Custom Court',
        lga: 'Logged locally',
        indoor: null,
        lat: null,
        lng: null,
        custom: true,
        activity: act,
      })
    }

    return [...customs, ...seeded]
  }, [activityMap])

  const activeCount = useMemo(
    () => allCourts.filter((c) => Boolean(c.activity && (c.activity.completedGames > 0 || c.activity.liveGames > 0))).length,
    [allCourts],
  )

  const courts = useMemo(() => {
    let list = allCourts
    if (quickFilter === 'active') {
      list = list.filter((c) => Boolean(c.activity && (c.activity.completedGames > 0 || c.activity.liveGames > 0)))
    } else if (quickFilter === 'indoor') {
      list = list.filter((c) => c.indoor === true)
    } else if (quickFilter === 'outdoor') {
      list = list.filter((c) => c.indoor === false)
    }
    if (area !== 'all') {
      list = list.filter((c) => c.area === area)
    }
    if (query.trim()) {
      const seededMatches = new Set(
        searchLagosCourts(query, LAGOS_COURTS).map((c) => c.slug),
      )
      const q = query.trim().toLowerCase()
      list = list.filter(
        (c) => seededMatches.has(c.slug) || c.name.toLowerCase().includes(q) || c.area.toLowerCase().includes(q),
      )
    }
    // Sort active courts (live first, then most completed runs) to the top when viewing All or Active
    return [...list].sort((a, b) => {
      const aLive = a.activity?.liveGames ?? 0
      const bLive = b.activity?.liveGames ?? 0
      if (bLive !== aLive) return bLive - aLive
      const aComp = a.activity?.completedGames ?? 0
      const bComp = b.activity?.completedGames ?? 0
      if (bComp !== aComp) return bComp - aComp
      return a.name.localeCompare(b.name)
    })
  }, [allCourts, quickFilter, area, query])

  const batch = useBatchedRows(courts, [quickFilter, area, query.trim().toLowerCase()].join('|'))

  function logAtCourt(courtName: string) {
    setSelected(null)
    navigate('/', { state: { startGame: true, courtName } })
  }

  return (
    <section className="card space-y-3" data-testid="courts-directory" aria-labelledby="courts-directory-title">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="courts-directory-title" className="section-title min-w-0">Lagos Courts Directory</h2>
        <span className="shrink-0 text-[11px] font-bold tabular-nums text-muted">
          {activeCount > 0 ? activeCount + ' active · ' : ''}{LAGOS_COURTS.length} courts
        </span>
      </div>
      <p className="text-xs text-muted">Browse courts, check real logged runs &amp; King of the Court, or start a game.</p>

      <input
        type="search"
        className="input min-h-10 w-full text-sm"
        placeholder="Search courts by name, area or LGA"
        aria-label="Search Lagos courts"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        data-testid="courts-directory-search"
      />

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick court filters">
        {([
          { key: 'all', label: 'All' },
          { key: 'active', label: activeCount > 0 ? 'Active (' + activeCount + ')' : 'Active' },
          { key: 'indoor', label: 'Indoor' },
          { key: 'outdoor', label: 'Outdoor' },
        ] as const).map((f) => (
          <button
            key={f.key}
            type="button"
            aria-pressed={quickFilter === f.key}
            onClick={() => setQuickFilter(f.key)}
            className={'h-8 rounded-full px-3 text-[11px] font-bold transition-colors '
              + (quickFilter === f.key ? 'bg-[#e63d3a] text-white shadow-sm' : 'bg-surface-2 text-muted hover:text-fg')}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]" role="group" aria-label="Filter courts by area">
        {['all', ...areas].map((a) => (
          <button
            key={a}
            type="button"
            aria-pressed={area === a}
            onClick={() => setArea(a)}
            className={'h-8 shrink-0 rounded-full border px-3 text-[11px] font-bold transition-colors '
              + (area === a ? 'border-brand bg-brand-soft text-brand' : 'border-line bg-surface text-muted hover:text-fg')}
          >
            {a === 'all' ? 'All areas' : a}
          </button>
        ))}
      </div>

      {courts.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted" data-testid="courts-directory-empty">
          {quickFilter === 'active' ? 'No courts have logged games yet. Start a run to light up a court.' : 'No Lagos court matches your search.'}
        </p>
      ) : (
        <ul className="space-y-2" data-testid="courts-directory-list">
          {courts.slice(0, batch.visibleCount).map((c) => {
            const act = c.activity
            const king = act?.kingOfCourt ?? null
            const lastLabel = formatLastPlayed(act?.lastPlayedAt ?? null)
            return (
              <li
                key={c.slug}
                data-testid="courts-directory-row"
                data-slug={c.slug}
                className='rounded-xl bg-surface p-3 shadow-[var(--card-shadow)] transition-colors'
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelected(c)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="line-clamp-2 text-sm font-extrabold leading-snug text-fg hover:underline">{c.name}</p>
                      {act && act.liveGames > 0 && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-brand-fill px-1.5 py-px text-[9px] font-black uppercase tracking-[0.06em] text-white">
                          Live
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 flex min-w-0 flex-wrap items-center gap-1.5 text-[11px] text-muted">
                      <span className="truncate">{c.area} · {c.lga}</span>
                      {c.indoor !== null && (
                        <span className={'shrink-0 rounded-full px-1.5 py-px text-[10px] font-bold ' + (c.indoor ? 'bg-brand-fill text-white' : 'bg-surface-2 text-fg')}>
                          {c.indoor ? 'Indoor' : 'Outdoor'}
                        </span>
                      )}
                      {act && act.completedGames > 0 && (
                        <span className="shrink-0 rounded-full bg-surface-2 px-1.5 py-px text-[10px] font-bold tabular-nums text-fg">
                          {act.completedGames} {act.completedGames === 1 ? 'run' : 'runs'}
                          {lastLabel ? ' · ' + lastLabel : ''}
                        </span>
                      )}
                    </p>
                  </button>
                  <FollowButton compact targetType="court" targetId={courtTargetId(c.name)} label={c.name} />
                </div>

                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 pt-1">
                  {king ? (
                    <Link
                      to={'/players/' + encodeURIComponent(king.key)}
                      data-testid="court-king-badge"
                      className="inline-flex min-w-0 items-center gap-1.5 rounded-full bg-brand-soft/60 px-2.5 py-1 text-[11px] font-bold text-fg hover:underline"
                    >
                      <span className="text-brand" aria-hidden>
                        <AchievementIcon name="crown" className="h-3.5 w-3.5" />
                      </span>
                      <span className="truncate">
                        King: <strong className="font-extrabold">{king.name}</strong>
                      </span>
                      <span className="shrink-0 text-[10px] font-extrabold tabular-nums text-brand">
                        {king.ppg.toFixed(1)} PPG
                      </span>
                    </Link>
                  ) : (
                    <span className="text-[11px] text-muted">No runs logged yet</span>
                  )}

                  <button
                    type="button"
                    onClick={() => logAtCourt(c.name)}
                    data-testid="court-log-game-btn"
                    className="inline-flex h-7 shrink-0 items-center rounded-full bg-black px-3 text-[11px] font-bold text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-black"
                  >
                    Log game
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {courts.length > 0 && (
        <ListLoadMore sentinelRef={batch.sentinelRef} loadingMore={false} done={batch.done} testId="courts-directory-load-more" />
      )}

      <SheetModal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        ariaLabel={selected ? selected.name + ' court details' : 'Court details'}
        panelClassName="w-full max-w-md rounded-t-2xl sm:rounded-2xl bg-surface p-4 shadow-2xl border border-line max-h-[85vh] overflow-y-auto"
      >
        {selected && (
          <div className="space-y-4" data-testid="court-detail-sheet">
            <div className="flex items-start justify-between gap-2">
              <h2 className="text-base font-black leading-snug text-fg">{selected.name}</h2>
              <button
                type="button"
                onClick={() => setSelected(null)}
                aria-label="Close court details"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-2 text-xs font-bold text-muted hover:text-fg"
              >
                ✕
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-muted">{selected.area} · {selected.lga}</p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {selected.indoor !== null && (
                    <span className={'rounded-full px-2 py-0.5 text-[10px] font-bold ' + (selected.indoor ? 'bg-brand-fill text-white' : 'bg-surface-2 text-fg')}>
                      {selected.indoor ? 'Indoor' : 'Outdoor'}
                    </span>
                  )}
                  {selected.lat != null && selected.lng != null && (
                    <a
                      href={'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(selected.lat + ',' + selected.lng)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center rounded-full bg-surface-2 px-2.5 py-0.5 text-[10px] font-bold text-fg hover:underline"
                    >
                      Directions ↗
                    </a>
                  )}
                </div>
              </div>
              <FollowButton compact targetType="court" targetId={courtTargetId(selected.name)} label={selected.name} />
            </div>

            <div className="grid grid-cols-3 gap-2 rounded-xl bg-surface-2/60 p-3 text-center tabular-nums">
              <div>
                <p className="text-base font-black text-fg">{selected.activity?.completedGames ?? 0}</p>
                <p className="text-[10px] font-bold uppercase tracking-[0.06em] text-muted">Runs</p>
              </div>
              <div>
                <p className="text-base font-black text-fg">{selected.activity?.uniquePlayers ?? 0}</p>
                <p className="text-[10px] font-bold uppercase tracking-[0.06em] text-muted">Players</p>
              </div>
              <div>
                <p className="text-base font-black text-fg">{(selected.activity?.avgPts ?? 0).toFixed(1)}</p>
                <p className="text-[10px] font-bold uppercase tracking-[0.06em] text-muted">Avg Pts</p>
              </div>
            </div>

            {selected.activity && selected.activity.topPerformers.length > 0 ? (
              <div className="space-y-2">
                <h3 className="text-xs font-extrabold uppercase tracking-[0.08em] text-muted">Top Performers Here</h3>
                <ul className="space-y-1 rounded-xl bg-surface-2/40 p-1">
                  {selected.activity.topPerformers.map((p, idx) => (
                    <li key={p.key} className="flex items-center justify-between gap-2 px-3 py-2">
                      <Link
                        to={'/players/' + encodeURIComponent(p.key)}
                        onClick={() => setSelected(null)}
                        className="flex min-w-0 items-center gap-2 hover:underline"
                      >
                        <span className={'inline-flex h-5 min-w-5 items-center justify-center rounded-md px-1 text-[10px] font-black ' + (idx === 0 ? 'bg-[#e63d3a] text-white' : 'bg-surface-2 text-fg')}>
                          #{idx + 1}
                        </span>
                        <PlayerAvatar name={p.name} avatarUrl={p.avatarUrl} size="sm" className="!h-7 !w-7" />
                        <span className="truncate text-xs font-bold text-fg">{p.name}</span>
                      </Link>
                      <span className="shrink-0 text-[11px] font-extrabold tabular-nums text-muted">
                        {p.w}-{p.l} · {p.ppg.toFixed(1)} PPG
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="rounded-xl bg-surface-2/40 p-3 text-center text-xs text-muted">
                No completed games logged at this court yet. Finish a run here to crown the King of the Court.
              </p>
            )}

            <button
              type="button"
              onClick={() => logAtCourt(selected.name)}
              className="flex h-11 w-full items-center justify-center rounded-full bg-black text-sm font-bold text-white transition-opacity hover:opacity-90 dark:bg-white dark:text-black"
            >
              Log a game at {selected.name}
            </button>
          </div>
        )}
      </SheetModal>
    </section>
  )
}
