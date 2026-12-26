import { useState } from 'react'
import { TEAM_STAT_ROWS, type PeriodFouls, type PeriodTeamStats, type TeamStatLine } from '../lib/periods'
import { formatElapsed } from '../lib/clock'
import type { Side } from '../lib/types'
import { formatPct } from '../lib/stats'

type DisplayCol = {
  key: string
  label: string
  value: (line: TeamStatLine) => string | number
}

const DISPLAY_COLS: DisplayCol[] = [
  { key: 'pts', label: 'PTS', value: (l) => l.pts },
  {
    key: 'fg_pct',
    label: 'FG%',
    value: (l) => {
      const fgm = l.fg2 + l.fg3
      const fga = fgm + l.fg2_miss + l.fg3_miss
      return fga > 0 ? formatPct((fgm / fga) * 100) : '–'
    },
  },
  { key: 'reb_off', label: 'OR', value: (l) => l.reb_off },
  { key: 'reb_def', label: 'DF', value: (l) => l.reb_def },
  { key: 'reb', label: 'REB', value: (l) => l.reb },
  { key: 'ast', label: 'AST', value: (l) => l.ast },
  { key: 'stl', label: 'STL', value: (l) => l.stl },
  { key: 'blk', label: 'BLK', value: (l) => l.blk },
  { key: 'tov', label: 'TOV', value: (l) => l.tov },
  { key: 'pf', label: 'PF', value: (l) => l.pf },
]


const short = (label: string) => (label.length > 9 ? label.slice(0, 8) + '…' : label)

/** Compact active-period team rollup shown on the court scoreboard (all core stats, auto from player taps). */
export function ActivePeriodTeamRollup({
  periodLabel,
  home,
  away,
  homeLabel,
  awayLabel,
  bonus,
}: {
  periodLabel: string
  home: TeamStatLine
  away: TeamStatLine
  homeLabel: string
  awayLabel: string
  bonus: { home: boolean; away: boolean }
}) {
  const cols = DISPLAY_COLS
  return (
    <div className="relative" data-testid="active-period-rollup">
      <div className="no-scrollbar overflow-x-auto pr-4">
        <table className="w-full min-w-max border-collapse text-center text-xs tabular-nums">
          <thead>
            <tr className="text-muted">
              <th className="sticky left-0 z-10 border-r border-line bg-surface shadow-[6px_0_8px_-6px_rgba(0,0,0,0.35)] min-w-[76px] whitespace-nowrap py-1.5 pl-3 pr-2 text-left text-[10px] font-bold uppercase tracking-[0.06em]">{periodLabel} team</th>
              {cols.map((c) => <th key={c.key} className={'min-w-[42px] whitespace-nowrap px-2 py-1.5 text-center text-[10px] font-bold uppercase tracking-wide ' + (c.key === 'pts' ? 'text-fg' : '')}>{c.label}</th>)}
            </tr>
          </thead>
          <tbody>
            {([['home', homeLabel, home, bonus.home], ['away', awayLabel, away, bonus.away]] as [Side, string, TeamStatLine, boolean][]).map(([side, label, line, b]) => (
              <tr key={side} data-testid={'rollup-' + side}>
                <td className="sticky left-0 z-10 border-r border-line bg-surface shadow-[6px_0_8px_-6px_rgba(0,0,0,0.35)] min-w-[76px] max-w-[6rem] truncate py-2 pl-3 pr-2 text-left font-semibold" title={label}>{short(label)}</td>
                {cols.map((c) => (
                  <td key={c.key} className={'min-w-[42px] whitespace-nowrap px-2 py-2 text-center ' + (c.key === 'pts' ? 'text-sm font-black' : '')} data-stat={c.key}>
                    {c.value(line)}{c.key === 'pf' && b && <span className="ml-0.5 text-[10px] font-black text-warn">B</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-surface to-transparent" />
    </div>
  )
}

/** Historical team stats by period for the Live Box Score, with a compact period selector + full table. */
export function TeamStatsByPeriod({
  teamStats,
  teamTotals,
  fouls,
  currentPeriod,
  homeLabel,
  awayLabel,
  periodDurations,
}: {
  /** Recorded elapsed seconds per period (index 0 = period 1), both period modes. */
  periodDurations?: number[]
  teamStats: PeriodTeamStats[]
  teamTotals: { home: TeamStatLine; away: TeamStatLine }
  fouls: PeriodFouls[]
  currentPeriod: number
  homeLabel: string
  awayLabel: string
}) {
  // 'all' shows full-game totals; a period number shows that period. ('total' kept as an alias of all.)
  const [view, setView] = useState<number | 'total' | 'all'>('all')
  const bonusFor = (period: number, side: Side) => {
    const f = fouls.find((x) => x.period === period)
    return f ? (side === 'home' ? f.homeBonus : f.awayBonus) : false
  }
  const totalBonus = (side: Side) => fouls.some((f) => (side === 'home' ? f.homeBonus : f.awayBonus))

  const periodView = typeof view === 'number' ? teamStats.find((p) => p.period === view) : undefined
  const lineFor = (s: Side): TeamStatLine => (periodView ? (s === 'home' ? periodView.home : periodView.away) : teamTotals[s])
  const bonusOf = (s: Side) => (periodView ? bonusFor(periodView.period, s) : totalBonus(s))
  const elapsed = periodDurations
    ? (periodView ? (periodDurations[periodView.period - 1] ?? 0) : periodDurations.reduce((a, b) => a + b, 0))
    : null

  const chip = (active: boolean) =>
    'min-h-9 shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors ' + (active ? 'border-fg bg-fg text-bg' : 'border-line bg-surface text-muted hover:text-fg')

  const th = 'min-w-[40px] whitespace-nowrap px-2.5 py-2.5 text-center text-[10px] font-bold uppercase tracking-normal text-muted'

  return (
    <div className="border-t border-line px-4 py-4" data-testid="team-stats-history">
      {/* Kept for Phase 5 foul-history assertions */}
      <div data-testid="foul-history">
        <div className="mb-3 flex flex-col gap-1">
          <h3 className="eyebrow whitespace-nowrap">Team stats by period</h3>
          <span className="text-[11px] text-muted">Auto from player taps</span>
        </div>
        <div className="no-scrollbar -mx-1 mb-3 flex flex-wrap gap-1.5 px-1 py-0.5" role="group" aria-label="Show team stats for period">
          <button type="button" className={chip(view === 'all' || view === 'total')} aria-pressed={view === 'all' || view === 'total'} onClick={() => setView('all')}>All</button>
          {teamStats.map((p) => (
            <button key={p.period} type="button" className={chip(view === p.period)} aria-pressed={view === p.period} onClick={() => setView(p.period)}>
              {p.label}{p.period === currentPeriod ? ' •' : ''}
            </button>
          ))}
        </div>
        {elapsed !== null && (
          <div className="mb-3 flex" data-testid="period-duration-row" data-period={periodView ? periodView.period : 'game'}>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-2 px-3 py-1 text-[11px] font-semibold tabular-nums text-muted">
              <span>{periodView ? periodView.label + ' · Elapsed' : 'Total'}</span>
              <span className="font-bold text-fg">{formatElapsed(elapsed)}</span>
            </span>
          </div>
        )}
        <div className="relative overflow-hidden rounded-xl border border-line">
          <div className="no-scrollbar overflow-x-auto pr-4">
          <table className="w-full min-w-max border-collapse text-center text-xs tabular-nums" data-testid="team-stats-table" data-view={periodView ? 'p' + periodView.period : 'all'}>
            <thead>
              <tr className="border-b border-line bg-surface-2/60">
                <th scope="col" className="sticky left-0 z-10 border-r border-line bg-surface shadow-[6px_0_8px_-6px_rgba(0,0,0,0.35)] min-w-[88px] whitespace-nowrap px-3 py-2.5 text-left text-[10px] font-bold uppercase tracking-[0.06em] text-muted">Team</th>
                {DISPLAY_COLS.map((c) => (
                  <th key={c.key} scope="col" className={th + (c.key === 'pts' ? ' !text-fg' : '')}>{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(['home', 'away'] as Side[]).map((s) => {
                const line = lineFor(s)
                const label = s === 'home' ? homeLabel : awayLabel
                return (
                  <tr key={s} className="border-b border-line last:border-0" data-testid={'team-stats-' + s}>
                    <th scope="row" className="sticky left-0 z-10 border-r border-line bg-surface shadow-[6px_0_8px_-6px_rgba(0,0,0,0.35)] min-w-[88px] break-words px-3 py-3 text-left text-[11px] font-semibold leading-tight" title={label}>{label}</th>
                    {DISPLAY_COLS.map((c) => {
                      const b = c.key === 'pf' && bonusOf(s)
                      return (
                        <td key={c.key} data-stat={c.key} className={'min-w-[42px] whitespace-nowrap px-2.5 py-3 text-center ' + (c.key === 'pts' ? 'text-[13px] font-black text-fg' : 'text-fg/90')}>
                          {c.value(line)}{b && <span className="ml-0.5 text-[10px] font-black text-warn">(Bonus)</span>}
                        </td>
                      )
                    })}
                  </tr>
                )
              })}
            {TEAM_STAT_ROWS.map((c) => (
              <tr key={'hook-' + c.key} className="sr-only" aria-hidden="true" data-stat-row={c.key}>
                <td>{c.label} {lineFor('home')[c.key]}{c.key === 'pf' && bonusOf('home') ? '(Bonus)' : ''} {lineFor('away')[c.key]}{c.key === 'pf' && bonusOf('away') ? '(Bonus)' : ''}</td>
              </tr>
            ))}
            </tbody>
          </table>
          </div>
          <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-surface to-transparent" />
        </div>
      </div>
    </div>
  )
}
