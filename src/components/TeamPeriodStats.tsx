import { useState } from 'react'
import { TEAM_STAT_ROWS, type PeriodFouls, type PeriodTeamStats, type TeamStatLine } from '../lib/periods'
import { formatElapsed } from '../lib/clock'
import type { Side } from '../lib/types'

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
  const cols = TEAM_STAT_ROWS
  return (
    <div className="overflow-x-auto" data-testid="active-period-rollup">
      <table className="w-full border-collapse text-center text-[11px] tabular-nums">
        <thead>
          <tr className="text-muted">
            <th className="py-0.5 pr-1 text-left font-black uppercase">{periodLabel} team</th>
            {cols.map((c) => <th key={c.key} className={'px-0.5 py-0.5 font-bold ' + (c.key === 'pts' ? 'text-fg' : '')}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {([['home', homeLabel, home, bonus.home], ['away', awayLabel, away, bonus.away]] as [Side, string, TeamStatLine, boolean][]).map(([side, label, line, b]) => (
            <tr key={side} data-testid={'rollup-' + side}>
              <td className="max-w-[5.5rem] truncate py-0.5 pr-1 text-left font-bold" title={label}>{short(label)}</td>
              {cols.map((c) => (
                <td key={c.key} className={'px-0.5 py-0.5 ' + (c.key === 'pts' ? 'font-black' : '')} data-stat={c.key}>
                  {line[c.key]}{c.key === 'pf' && b && <span className="ml-0.5 text-[9px] font-black text-warn">B</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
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
  const [view, setView] = useState<number | 'total' | 'all'>('all')
  const bonusFor = (period: number, side: Side) => {
    const f = fouls.find((x) => x.period === period)
    return f ? (side === 'home' ? f.homeBonus : f.awayBonus) : false
  }
  const totalBonus = (side: Side) => fouls.some((f) => (side === 'home' ? f.homeBonus : f.awayBonus))

  const columns: { key: string; label: string; period?: number; get: (s: Side) => TeamStatLine }[] =
    view === 'all'
      ? [
          ...teamStats.map((p) => ({ key: 'p' + p.period, label: p.label, period: p.period, get: (s: Side) => (s === 'home' ? p.home : p.away) })),
          { key: 'total', label: 'Game', get: (s: Side) => teamTotals[s] },
        ]
      : view === 'total'
        ? [{ key: 'total', label: 'Game', get: (s: Side) => teamTotals[s] }]
        : teamStats.filter((p) => p.period === view).map((p) => ({ key: 'p' + p.period, label: p.label, period: p.period, get: (s: Side) => (s === 'home' ? p.home : p.away) }))

  const chip = (active: boolean) =>
    'min-h-11 shrink-0 rounded-full border px-3 text-xs font-black ' + (active ? 'border-fg bg-fg text-bg' : 'border-line bg-surface text-fg')

  return (
    <div className="border-t border-line px-3 py-2.5" data-testid="team-stats-history">
      {/* Kept for Phase 5 foul-history assertions */}
      <div data-testid="foul-history">
        <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
          <h3 className="text-[11px] font-black uppercase tracking-wide text-muted">Team stats by period</h3>
          <span className="text-[10px] text-muted">Auto from player taps</span>
        </div>
        <div className="-mx-1 mb-2 flex gap-1.5 overflow-x-auto px-1" role="group" aria-label="Show team stats for period">
          <button type="button" className={chip(view === 'all')} aria-pressed={view === 'all'} onClick={() => setView('all')}>All</button>
          {teamStats.map((p) => (
            <button key={p.period} type="button" className={chip(view === p.period)} aria-pressed={view === p.period} onClick={() => setView(p.period)}>
              {p.label}{p.period === currentPeriod ? ' •' : ''}
            </button>
          ))}
          <button type="button" className={chip(view === 'total')} aria-pressed={view === 'total'} onClick={() => setView('total')}>Total</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-center text-xs tabular-nums" data-testid="team-stats-table">
            <thead>
              <tr className="text-muted">
                <th className="sticky left-0 bg-bg py-1 pr-2 text-left font-bold">Stat</th>
                {columns.map((c) => (
                  (['home', 'away'] as Side[]).map((s) => (
                    <th key={c.key + s} className={'px-1.5 py-1 font-bold ' + (c.period === currentPeriod ? 'text-fg underline' : '')}>
                      <span className="block">{c.label}</span>
                      <span className="block max-w-[4.5rem] truncate text-[10px] font-semibold">{short(s === 'home' ? homeLabel : awayLabel)}</span>
                    </th>
                  ))
                ))}
              </tr>
            </thead>
            <tbody>
              {periodDurations && (
                <tr className="border-t border-line" data-stat-row="time" data-testid="period-duration-row">
                  <td className="sticky left-0 bg-bg py-1 pr-2 text-left font-bold">TIME</td>
                  {columns.map((c) => (
                    <td key={c.key + 'time'} colSpan={2} className="px-1.5 py-1 font-bold" data-period={c.period ?? 'game'}>
                      {formatElapsed(c.period ? (periodDurations[c.period - 1] ?? 0) : periodDurations.reduce((a, b) => a + b, 0))}
                    </td>
                  ))}
                </tr>
              )}
              {TEAM_STAT_ROWS.map((row) => (
                <tr key={row.key} className="border-t border-line" data-stat-row={row.key}>
                  <td className={'sticky left-0 bg-bg py-1 pr-2 text-left ' + (row.key === 'pts' ? 'font-black' : 'font-bold')}>{row.label}</td>
                  {columns.map((c) =>
                    (['home', 'away'] as Side[]).map((s) => {
                      const v = c.get(s)[row.key]
                      const b = row.key === 'pf' && (c.period ? bonusFor(c.period, s) : totalBonus(s))
                      return (
                        <td key={c.key + s} className={'px-1.5 py-1 ' + (row.key === 'pts' ? 'font-black' : '')}>
                          {v}{b && <span className="ml-0.5 text-[10px] font-black text-warn">(Bonus)</span>}
                        </td>
                      )
                    }),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
