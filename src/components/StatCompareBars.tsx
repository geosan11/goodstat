import type { ReactNode } from 'react'
import type { CompareRow, CompareSection, PeriodOption } from '../lib/compare'

export interface CompareEntity {
  name: string
  /** Small line under the name, e.g. side label or "3 games". */
  sub?: string | null
  /** Headline number, e.g. points. */
  headline: string | number
  headlineLabel?: string
  avatarUrl?: string | null
  /** Show a circular avatar (players) rather than a square badge (teams). */
  kind?: 'team' | 'player'
}

export type Leader = 'left' | 'right' | 'tie' | null

/** Which side leads a row. null when either value is missing. Lower wins for TOV / PF. */
export function rowLeader(row: Pick<CompareRow, 'left' | 'right' | 'lowerIsBetter'>): Leader {
  const l = row.left.value
  const r = row.right.value
  if (l === null || r === null || !Number.isFinite(l) || !Number.isFinite(r)) return null
  if (l === r) return 'tie'
  const leftBetter = row.lowerIsBetter ? l < r : l > r
  return leftBetter ? 'left' : 'right'
}

/**
 * Mirrored bar widths (0–100% of each half), scaled to the larger value so the
 * leader fills its half. Negative or non-finite values count as 0; 0–0 gives 0/0.
 */
export function barWidths(left: number | null, right: number | null): { left: number; right: number } {
  const l = left !== null && Number.isFinite(left) ? Math.max(0, left) : 0
  const r = right !== null && Number.isFinite(right) ? Math.max(0, right) : 0
  const max = Math.max(l, r)
  if (max <= 0) return { left: 0, right: 0 }
  return { left: Math.round((l / max) * 1000) / 10, right: Math.round((r / max) * 1000) / 10 }
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

function EntityBadge({ e, side }: { e: CompareEntity; side: 'left' | 'right' }) {
  const round = e.kind === 'player' ? 'rounded-full' : 'rounded-xl'
  return (
    <div className={'flex min-w-0 flex-1 items-center gap-2.5 ' + (side === 'right' ? 'flex-row-reverse text-right' : '')} data-testid={'compare-' + side + '-entity'}>
      <span
        className={'flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden text-sm font-black ' + round + ' ' +
          (side === 'right' ? 'bg-[#e63d3a] text-white' : 'bg-fg text-bg')}
        aria-hidden="true"
      >
        {e.avatarUrl ? <img src={e.avatarUrl} alt="" data-testid="player-avatar-img" className="h-full w-full object-cover" /> : initials(e.name)}
      </span>
      <span className="min-w-0">
        <span className="block break-words text-sm font-semibold leading-snug" title={e.name} data-testid={'compare-' + side + '-name'}>{e.name}</span>
        {e.sub && <span className="block truncate text-[10px] font-bold uppercase tracking-wide text-muted">{e.sub}</span>}
        <span className="mt-0.5 block text-3xl font-extrabold leading-none tracking-tight tabular-nums" data-testid={'compare-' + side + '-headline'}>
          {e.headline}
          {e.headlineLabel && <span className="ml-1 text-[10px] font-bold uppercase text-muted">{e.headlineLabel}</span>}
        </span>
      </span>
    </div>
  )
}

function StatRow({ row }: { row: CompareRow }) {
  const leader = rowLeader(row)
  const w = barWidths(row.left.value, row.right.value)
  const valCls = (side: 'left' | 'right') => 'min-w-0 truncate text-sm tabular-nums ' + (leader === side ? 'font-black text-fg' : 'font-semibold text-muted')
  return (
    <div className="py-2.5" data-stat-row={row.key} data-leader={leader ?? 'none'}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-baseline gap-2">
        <span className={'text-left ' + valCls('left')} data-testid="compare-left-value">{row.left.text}</span>
        <span className="max-w-[11rem] text-center text-xs font-bold text-fg">
          {row.label}
          {row.hint && <span className="block text-[10px] font-semibold text-muted">{row.hint}</span>}
        </span>
        <span className={'text-right ' + valCls('right')} data-testid="compare-right-value">{row.right.text}</span>
      </div>
      <div className="mt-1.5 flex items-center gap-[3px]" aria-hidden="true">
        <div className="flex h-1.5 flex-1 justify-end overflow-hidden rounded-l-full bg-surface-2">
          <div className="compare-bar-left h-full rounded-l-full transition-[width] duration-300" style={{ width: w.left + '%' }} data-testid="compare-left-bar" data-width={w.left} />
        </div>
        <div className="flex h-1.5 flex-1 justify-start overflow-hidden rounded-r-full bg-surface-2">
          <div className="compare-bar-right h-full rounded-r-full transition-[width] duration-300" style={{ width: w.right + '%' }} data-testid="compare-right-bar" data-width={w.right} />
        </div>
      </div>
    </div>
  )
}

export function PeriodPills({ periods, active, onChange, label = 'Show stats for' }: {
  periods: PeriodOption[]
  active: string
  onChange: (key: string) => void
  label?: string
}) {
  if (periods.length <= 1) return null
  return (
    <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 py-0.5" role="group" aria-label={label} data-testid="compare-period-pills">
      {periods.map((p) => {
        const on = p.key === active
        return (
          <button
            key={p.key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(p.key)}
            className={'min-h-10 shrink-0 rounded-full px-4 py-2 text-[11px] font-bold uppercase tracking-[0.06em] transition-colors ' +
              (on ? 'compare-pill-active text-white' : 'bg-surface-2 text-muted hover:text-fg')}
          >
            {p.label}
          </button>
        )
      })}
    </div>
  )
}

/** Flashscore-style split-bar comparison in goodStat's near-black + accent red theme. */
export function StatCompareBars({ left, right, sections, periods, activePeriod, onPeriodChange, footer }: {
  left: CompareEntity
  right: CompareEntity
  sections: CompareSection[]
  periods?: PeriodOption[]
  activePeriod?: string
  onPeriodChange?: (key: string) => void
  footer?: ReactNode
}) {
  return (
    <div className="space-y-5" data-testid="stat-compare-bars">
      <div className="flex items-center gap-3">
        <EntityBadge e={left} side="left" />
        <span className="shrink-0 text-xs font-black uppercase text-muted">vs</span>
        <EntityBadge e={right} side="right" />
      </div>
      {periods && onPeriodChange && <PeriodPills periods={periods} active={activePeriod ?? periods[0]?.key ?? 'match'} onChange={onPeriodChange} />}
      {sections.map((s) => (
        <section key={s.title} aria-label={s.title} data-compare-section={s.title}>
          <h3 className="section-title mb-1.5">{s.title}</h3>
          <div className="divide-y divide-line/60">
            {s.rows.map((r) => <StatRow key={r.key} row={r} />)}
          </div>
        </section>
      ))}
      {footer}
    </div>
  )
}
