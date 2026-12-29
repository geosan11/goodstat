import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { initials } from '../lib/roster'
import { PlayerAvatar } from './PlayerAvatar'
import { formatPct, PLAYER_CATEGORIES, type FormResult, type LeaderboardCategory } from '../lib/standings'
import {
  boardSnapshotKey,
  diffLeaderboardRanks,
  readRankSnapshot,
  writeRankSnapshot,
  type RankDelta,
} from '../lib/leaderboardRanks'
import { AchievementIcon } from './AchievementIcon'

export type StandingsMode = 'overall' | 'form'
export type StandingsVariant = 'players' | 'courts' | 'teams'
export type PlayerCategory = LeaderboardCategory

/** A normalised row the table can render for players, courts or teams. */
export interface StandingsRow {
  id: string
  name: string
  avatarUrl?: string | null
  verified?: boolean
  mp: number
  w?: number
  l?: number
  pct?: number
  form?: FormResult[]
  /** Courts mode. */
  players?: number
  avgPts?: number
  /** Player stat-category mode. */
  statTotal?: number
  statAvg?: number
  /** FG% mode. */
  fgm?: number
  fga?: number
  fgPct?: number | null
  sub?: string | null
  /** Compact verification mix / confidence for ranked player rows, e.g. "2 Official · 1 Self-logged". */
  verificationMix?: string | null
  confidence?: 'High' | 'Medium' | 'Low' | null
}

export interface StandingsTableProps {
  rows: StandingsRow[]
  variant: StandingsVariant
  title?: string
  category?: PlayerCategory
  onCategoryChange?: (c: PlayerCategory) => void
  mode?: StandingsMode
  onModeChange?: (m: StandingsMode) => void
  highlightId?: string | null
  emptyText?: string
  /** Optional key suffix for rank snapshot persistence (e.g. time range). */
  snapshotScope?: string
  /** Render only the first N ranked rows. Ranks, deltas, the podium and the entry count use all rows. */
  visibleCount?: number
  /** Reveal more rows when "Jump to you" points at a row that is not rendered yet. */
  onRevealRows?: (needed: number) => void
}

const pillBase = 'chip-filter h-9 shrink-0 px-3 text-[11px] font-bold uppercase tracking-[0.06em]'
const pillActive = 'chip-filter-active'
const pillIdle = ''

function Pill({ active, label, onClick }: { active: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={pillBase + ' ' + (active ? pillActive : pillIdle)}>
      {label}
    </button>
  )
}

function RankBadge({ rank }: { rank: number }) {
  const tone =
    rank === 1
      ? 'bg-[#e63d3a] text-white ring-1 ring-amber-400/60 shadow-xs'
      : rank === 2
        ? 'bg-slate-500/20 text-slate-800 dark:bg-slate-300/20 dark:text-slate-100'
        : rank === 3
          ? 'bg-amber-600/20 text-amber-900 dark:bg-amber-400/20 dark:text-amber-200'
          : 'bg-surface-2 text-fg'
  return (
    <span
      className={'inline-flex h-6 min-w-6 items-center justify-center rounded-md px-1 text-xs font-black tabular-nums ' + tone}
      aria-label={'Rank ' + rank}
    >
      {rank}.
    </span>
  )
}

function RankDeltaPill({ delta }: { delta: RankDelta | undefined }) {
  if (!delta || delta.direction === 'same') return null
  if (delta.direction === 'up') {
    return (
      <span
        data-testid="rank-delta-up"
        aria-label={'Moved up ' + delta.delta + (delta.delta === 1 ? ' place' : ' places')}
        className="inline-flex items-center gap-0.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-black tabular-nums text-emerald-700 dark:text-emerald-300"
      >
        ▲ +{delta.delta}
      </span>
    )
  }
  if (delta.direction === 'down') {
    return (
      <span
        data-testid="rank-delta-down"
        aria-label={'Moved down ' + Math.abs(delta.delta) + (Math.abs(delta.delta) === 1 ? ' place' : ' places')}
        className="inline-flex items-center gap-0.5 rounded-full border border-danger/35 bg-danger/10 px-1.5 py-0.5 text-[10px] font-black tabular-nums text-danger"
      >
        ▼ {delta.delta}
      </span>
    )
  }
  return (
    <span
      data-testid="rank-delta-new"
      className="inline-flex items-center rounded-full bg-brand-soft px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.06em] text-brand"
    >
      New
    </span>
  )
}

function RowAvatar({ row, variant }: { row: StandingsRow; variant: StandingsVariant }) {
  if (variant !== 'courts' || row.avatarUrl) {
    return <PlayerAvatar name={row.name} avatarUrl={row.avatarUrl} size="sm" className="!h-8 !w-8" />
  }
  return (
    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[10px] font-black text-brand" aria-hidden>
      {variant === 'courts' ? '📍' : initials(row.name)}
    </span>
  )
}

function FormPills({ form }: { form: FormResult[] }) {
  if (form.length === 0) return <span className="text-xs text-muted">—</span>
  return (
    <span className="inline-flex gap-1" aria-label={'Form, oldest to newest: ' + form.join(' ')}>
      {form.map((r, i) => (
        <span
          key={i}
          className={'inline-flex h-5 w-5 items-center justify-center rounded text-[10px] font-black text-white '
            + (r === 'W' ? 'bg-ok' : 'bg-danger')}
        >
          {r}
        </span>
      ))}
    </span>
  )
}

function podiumMetric(row: StandingsRow, cat: PlayerCategory): string {
  if (cat === 'fgPct') return row.fgPct == null ? '—' : row.fgPct.toFixed(1) + '%'
  if (cat !== 'overall' && cat !== 'form') return (row.statAvg ?? 0).toFixed(1) + '/g'
  return formatPct(row.pct ?? 0)
}

function TopThreePodium({ rows, cat, highlightId }: { rows: StandingsRow[]; cat: PlayerCategory; highlightId?: string | null }) {
  if (rows.length < 3) return null
  // Display order: #2 (left), #1 (center, elevated), #3 (right)
  const slots = [
    { row: rows[1]!, rank: 2, height: 'pt-3', badge: 'bg-slate-500/20 text-slate-800 dark:bg-slate-300/20 dark:text-slate-100' },
    { row: rows[0]!, rank: 1, height: 'pt-0', badge: 'bg-[#e63d3a] text-white' },
    { row: rows[2]!, rank: 3, height: 'pt-4', badge: 'bg-amber-600/20 text-amber-900 dark:bg-amber-400/20 dark:text-amber-200' },
  ]
  return (
    <div className="grid grid-cols-3 items-end gap-2 px-4 pt-3 pb-1" data-testid="standings-podium" aria-label="Top 3 leaders">
      {slots.map(({ row, rank, height, badge }) => {
        const isMe = Boolean(highlightId && row.id === highlightId)
        return (
          <Link
            key={row.id}
            to={'/players/' + encodeURIComponent(row.id)}
            className={'group flex min-w-0 flex-col items-center text-center ' + height}
          >
            <div
              className={'flex w-full flex-col items-center rounded-xl px-2 py-2.5 transition-colors '
                + (rank === 1
                  ? 'bg-brand-soft/60'
                  : isMe
                    ? 'bg-brand-soft/35'
                    : 'bg-surface-2/60 group-hover:bg-surface-2')}
            >
              {rank === 1 && (
                <span className="mb-1 text-brand" aria-hidden>
                  <AchievementIcon name="crown" className="h-3.5 w-3.5" />
                </span>
              )}
              <PlayerAvatar name={row.name} avatarUrl={row.avatarUrl} size="sm" className={rank === 1 ? '!h-10 !w-10 ring-2 ring-[#e63d3a]/60' : '!h-8 !w-8'} />
              <span className={'mt-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-[10px] font-black tabular-nums ' + badge}>
                #{rank}
              </span>
              <span className="mt-1 w-full truncate text-[11px] font-extrabold text-fg group-hover:underline">
                {row.name}
              </span>
              <span className="mt-0.5 text-[11px] font-black tabular-nums text-brand">
                {podiumMetric(row, cat)}
              </span>
            </div>
          </Link>
        )
      })}
    </div>
  )
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

const th = 'px-2 py-2 text-right text-[10px] font-semibold uppercase tracking-[0.08em] text-muted'
const td = 'px-2 py-2.5 text-right text-sm tabular-nums'

/** Flashscore-inspired standings table with FLIP rank-movement animations and rank-delta pills. */
export function StandingsTable({
  rows, variant, title, category, onCategoryChange, mode, onModeChange, highlightId, emptyText, snapshotScope, visibleCount, onRevealRows,
}: StandingsTableProps) {
  const [innerMode, setInnerMode] = useState<StandingsMode>('overall')
  const [innerCat, setInnerCat] = useState<PlayerCategory>('overall')
  const cat: PlayerCategory = variant === 'players' ? (category ?? innerCat) : (mode ?? innerMode)
  const setCat = (c: PlayerCategory) => {
    setInnerCat(c)
    onCategoryChange?.(c)
    if (c === 'overall' || c === 'form') { setInnerMode(c); onModeChange?.(c) }
  }
  const fgMode = variant === 'players' && cat === 'fgPct'
  const statMode = variant === 'players' && cat !== 'overall' && cat !== 'form' && cat !== 'fgPct'
  const formMode = cat === 'form'
  const nameHeader = variant === 'courts' ? 'Court' : variant === 'teams' ? 'Team' : 'Player'

  // Row DOM refs for FLIP animations and quick jump to "You"
  const rowEls = useRef<Map<string, HTMLTableRowElement>>(new Map())
  const prevRects = useRef<Map<string, DOMRect>>(new Map())
  const prevOrderKey = useRef<string>('')

  const orderSignature = useMemo(() => rows.map((r) => r.id).join('|'), [rows])
  const snapKey = useMemo(
    () => boardSnapshotKey(variant, (title ?? 'default') + (snapshotScope ? ':' + snapshotScope : ''), cat),
    [variant, title, snapshotScope, cat],
  )

  // Compute rank deltas synchronously from persisted snapshot (or prior in-memory order when switching metrics)
  const [deltaState, setDeltaState] = useState<{
    key: string
    deltas: Record<string, RankDelta>
    lastSnap: Record<string, number> | null
    pulse: number
  }>(() => ({ key: '', deltas: {}, lastSnap: null, pulse: 0 }))

  const renderKey = snapKey + '::' + orderSignature
  let deltas = deltaState.deltas
  let pulseKey = deltaState.pulse
  if (rows.length > 0 && deltaState.key !== renderKey) {
    const stored = readRankSnapshot(snapKey)
    const baseSnap = stored ?? deltaState.lastSnap
    const nextDeltas = diffLeaderboardRanks(baseSnap, rows)
    const nextSnap: Record<string, number> = {}
    rows.forEach((r, idx) => { nextSnap[r.id] = idx + 1 })
    const anyMoved = Object.values(nextDeltas).some((d) => d.direction === 'up' || d.direction === 'down')
    deltas = nextDeltas
    pulseKey = anyMoved ? deltaState.pulse + 1 : deltaState.pulse
    setDeltaState({ key: renderKey, deltas: nextDeltas, lastSnap: nextSnap, pulse: pulseKey })
  }

  useEffect(() => {
    if (rows.length === 0) return
    writeRankSnapshot(snapKey, rows)
  }, [snapKey, orderSignature, rows])

  // Hardware-accelerated FLIP row-reordering animation
  useLayoutEffect(() => {
    const reduced = prefersReducedMotion()
    const nextRects = new Map<string, DOMRect>()
    for (const r of rows) {
      const el = rowEls.current.get(r.id)
      if (el) nextRects.set(r.id, el.getBoundingClientRect())
    }

    if (!reduced && prevOrderKey.current && prevOrderKey.current !== orderSignature) {
      for (const r of rows) {
        const el = rowEls.current.get(r.id)
        const prev = prevRects.current.get(r.id)
        const next = nextRects.get(r.id)
        if (!el || !prev || !next) continue
        const dy = prev.top - next.top
        if (Math.abs(dy) < 1) continue
        el.style.transition = 'none'
        el.style.transform = 'translateY(' + dy + 'px)'
        // Force layout before playing transition
        void el.getBoundingClientRect()
        el.style.transition = 'transform 360ms cubic-bezier(0.22, 1, 0.36, 1)'
        el.style.transform = 'translateY(0)'
      }
    }

    prevRects.current = nextRects
    prevOrderKey.current = orderSignature
  }, [orderSignature, rows])

  const myIndex = highlightId ? rows.findIndex((r) => r.id === highlightId) : -1
  const myRow = myIndex >= 0 ? rows[myIndex] : null
  const myDelta = myRow ? deltas[myRow.id] : undefined

  const pendingJump = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!pendingJump.current || pendingJump.current !== highlightId) return
    const el = rowEls.current.get(pendingJump.current)
    if (el) {
      pendingJump.current = null
      el.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' })
    }
  }, [visibleCount, highlightId])

  function jumpToSelf() {
    if (!highlightId) return
    const el = rowEls.current.get(highlightId)
    if (!el && onRevealRows && myIndex >= 0) {
      pendingJump.current = highlightId
      onRevealRows(myIndex + 1)
      return
    }
    el?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' })
  }

  return (
    <section className="card !p-0 overflow-hidden" data-testid="standings-table" data-variant={variant}>
      {variant !== 'courts' && (
        <div className="flex gap-1.5 overflow-x-auto px-4 pb-2 pt-4 [scrollbar-width:none]" role="group" aria-label="Standings view">
          {variant === 'players'
            ? PLAYER_CATEGORIES.map((c) => <Pill key={c.key} active={cat === c.key} label={c.label} onClick={() => setCat(c.key)} />)
            : (['overall', 'form'] as const).map((m) => <Pill key={m} active={cat === m} label={m} onClick={() => setCat(m)} />)}
        </div>
      )}

      {title && (
        <div className="mx-4 mt-2 flex items-center justify-between gap-2 rounded-xl bg-surface-2 px-4 py-2.5">
          <h2 className="section-title min-w-0 truncate" data-testid="standings-title">{title}</h2>
          <span className="shrink-0 text-[11px] font-bold tabular-nums text-muted">{rows.length} {rows.length === 1 ? 'entry' : 'entries'}</span>
        </div>
      )}

      {variant === 'players' && myRow && (
        <div
          className="mx-4 mt-2.5 flex items-center justify-between gap-2 rounded-xl bg-brand-soft/60 px-3 py-2"
          data-testid="standings-your-rank"
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-[#e63d3a] px-1.5 text-xs font-black tabular-nums text-white">
              #{myIndex + 1}
            </span>
            <span className="min-w-0 truncate text-xs font-extrabold text-fg">Your Rank</span>
            <RankDeltaPill delta={myDelta} />
          </div>
          <button
            type="button"
            onClick={jumpToSelf}
            className="shrink-0 rounded-full border border-brand/30 bg-surface px-2.5 py-1 text-[11px] font-bold text-brand transition-colors hover:bg-surface-2"
          >
            Jump to you
          </button>
        </div>
      )}

      {variant === 'players' && <TopThreePodium rows={rows} cat={cat} highlightId={highlightId} />}

      {rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted" data-testid="standings-table-empty">{emptyText ?? 'No completed games yet.'}</p>
      ) : (
        <div className="overflow-x-auto px-2 pb-3 pt-2">
          <table className="w-full border-separate border-spacing-y-1">
            <thead>
              <tr>
                <th className="w-10 px-2 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">#</th>
                <th className="px-2 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">{nameHeader}</th>
                <th className={th} title="Matches played">MP</th>
                {variant === 'courts' ? (
                  <>
                    <th className={th}>Players</th>
                    <th className={th}>Avg Pts</th>
                  </>
                ) : fgMode ? (
                  <>
                    <th className={th} title="Field goals made / attempted">FGM/A</th>
                    <th className={th} title="Field goal percentage">FG%</th>
                  </>
                ) : statMode ? (
                  <>
                    <th className={th} title="Total across completed games">Tot</th>
                    <th className={th} title="Average per completed game">Avg</th>
                  </>
                ) : formMode ? (
                  <>
                    <th className="px-2 py-2 text-center text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">Last 5</th>
                    <th className={th} title="Win percentage">PCT</th>
                  </>
                ) : (
                  <>
                    <th className={th} title="Wins">W</th>
                    <th className={th} title="Losses">L</th>
                    <th className={th} title="Win percentage">PCT</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {(visibleCount == null ? rows : rows.slice(0, visibleCount)).map((row, i) => {
                const rank = i + 1
                const isMe = Boolean(highlightId && row.id === highlightId)
                const delta = deltas[row.id]
                const pulseClass =
                  delta?.direction === 'up'
                    ? 'rank-pulse-up'
                    : delta?.direction === 'down'
                      ? 'rank-pulse-down'
                      : ''
                const playerHref = variant === 'players' ? '/players/' + encodeURIComponent(row.id) : null
                const nameContent = (
                  <>
                    <RowAvatar row={row} variant={variant} />
                    <span className="flex min-w-0 flex-col">
                    <span className="min-w-0 flex items-center gap-1.5">
                      <span className="truncate text-sm font-bold text-fg">{row.name}</span>
                      {isMe && (
                        <span className="shrink-0 rounded-full bg-[#e63d3a] px-1.5 py-px text-[9px] font-extrabold uppercase tracking-[0.06em] text-white" data-testid="standings-you-badge">
                          You
                        </span>
                      )}
                      {row.verified && (
                        <span
                          data-testid="verified-hooper-badge"
                          title="Verified Hooper"
                          className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-brand-fill text-[9px] font-black text-white"
                        >
                          ✓
                        </span>
                      )}
                    </span>
                    {variant === 'players' && row.confidence && (
                      <span
                        className="mt-0.5 truncate text-[10px] font-semibold leading-tight text-muted"
                        data-testid="standings-confidence"
                        data-confidence={row.confidence}
                        title={'Verification confidence: ' + row.confidence + (row.verificationMix ? ' · ' + row.verificationMix : '')}
                      >
                        {row.confidence} confidence{row.verificationMix ? ' · ' + row.verificationMix : ''}
                      </span>
                    )}
                    </span>
                  </>
                )
                return (
                  <tr
                    key={row.id}
                    ref={(el) => {
                      if (el) rowEls.current.set(row.id, el)
                      else rowEls.current.delete(row.id)
                    }}
                    data-testid="standings-row"
                    data-rank={rank}
                    data-pulse={pulseKey}
                    className={'will-change-transform ' + (isMe ? 'bg-brand-soft/60 ' : '') + pulseClass}
                  >
                    <td className="px-2 py-2.5">
                      <div className="flex items-center gap-1">
                        <RankBadge rank={rank} />
                        <RankDeltaPill delta={delta} />
                      </div>
                    </td>
                    <td className="px-2 py-2.5">
                      {playerHref ? (
                        <Link
                          to={playerHref}
                          className="flex min-h-8 min-w-0 items-center gap-2.5 rounded-md hover:underline focus-visible:underline"
                          aria-label={row.name + ', view player stats'}
                          data-testid="standings-player-link"
                        >
                          {nameContent}
                        </Link>
                      ) : (
                        <span className="flex min-w-0 items-center gap-2.5">{nameContent}</span>
                      )}
                    </td>
                    <td className={td}>{row.mp}</td>
                    {variant === 'courts' ? (
                      <>
                        <td className={td}>{row.players ?? 0}</td>
                        <td className={td + ' font-bold'}>{(row.avgPts ?? 0).toFixed(1)}</td>
                      </>
                    ) : fgMode ? (
                      <>
                        <td className={td}>{(row.fgm ?? 0) + '/' + (row.fga ?? 0)}</td>
                        <td className={td + ' font-black'}>{row.fgPct == null ? '—' : row.fgPct.toFixed(1) + '%'}</td>
                      </>
                    ) : statMode ? (
                      <>
                        <td className={td}>{row.statTotal ?? 0}</td>
                        <td className={td + ' font-black'}>{(row.statAvg ?? 0).toFixed(1)}</td>
                      </>
                    ) : formMode ? (
                      <>
                        <td className="px-2 py-2.5 text-center"><FormPills form={row.form ?? []} /></td>
                        <td className={td + ' font-bold'}>{formatPct(row.pct ?? 0)}</td>
                      </>
                    ) : (
                      <>
                        <td className={td}>{row.w ?? 0}</td>
                        <td className={td}>{row.l ?? 0}</td>
                        <td className={td + ' font-bold'}>{formatPct(row.pct ?? 0)}</td>
                      </>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
