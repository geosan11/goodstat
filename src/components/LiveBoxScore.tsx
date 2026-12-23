import { boxScores, sumBoxScores } from '../lib/stats'
import type { GameEvent, GamePlayer } from '../lib/types'
import type { PeriodFouls } from '../lib/periods'

interface LiveBoxScoreProps {
  players: GamePlayer[]
  events: GameEvent[]
  activePlayerId?: string | null
  onSelectPlayer?: (playerId: string) => void
  /** Phase 5: historical per-period team fouls (kept after the active period resets). */
  fouls?: PeriodFouls[]
  currentPeriod?: number
}

export function LiveBoxScore({ players, events, activePlayerId, onSelectPlayer, fouls, currentPeriod }: LiveBoxScoreProps) {
  const scores = boxScores(events, players.map((p) => p.id))
  const rows = players.map((p) => ({
    player: p,
    box: scores.get(p.id)!,
  }))
  const totals = sumBoxScores(rows.map((r) => r.box), 'game-totals')

  if (players.length === 0) {
    return (
      <div className="card text-sm text-muted">
        Add players above to see the live box score.
      </div>
    )
  }

  return (
    <div className="card overflow-x-auto p-0" data-testid="live-box-score">
      <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
        <h2 className="text-sm font-black uppercase tracking-wide">Live Box Score</h2>
        <span className="text-xs text-muted">Computed locally</span>
      </div>
      <table className="w-full min-w-[520px] border-collapse text-right text-xs tabular-nums">
        <thead>
          <tr className="border-b border-line bg-surface text-muted">
            <th className="px-3 py-2 text-left font-bold">Player</th>
            <th className="px-2 py-2 font-black text-fg">PTS</th>
            <th className="px-2 py-2 font-bold">1PT</th>
            <th className="px-2 py-2 font-bold">2PT</th>
            <th className="px-2 py-2 font-bold">3PT</th>
            <th className="px-2 py-2 font-bold">REB</th>
            <th className="px-2 py-2 font-bold">AST</th>
            <th className="px-2 py-2 font-bold">STL</th>
            <th className="px-2 py-2 font-bold">BLK</th>
            <th className="px-2 py-2 font-bold">PF</th>
            <th className="px-2 py-2 font-bold">TOV</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ player, box }) => {
            const selected = player.id === activePlayerId
            const label = player.guest_name ?? 'Player'
            return (
              <tr
                key={player.id}
                onClick={() => onSelectPlayer?.(player.id)}
                className={
                  'border-b border-line transition-colors ' +
                  (onSelectPlayer ? 'cursor-pointer ' : '') +
                  (selected ? 'bg-surface font-semibold' : '')
                }
              >
                <td className="px-3 py-2 text-left font-bold">
                  <span className="inline-flex items-center gap-1.5">
                    {player.jersey_number != null && (
                      <span className="text-muted">#{player.jersey_number}</span>
                    )}
                    <span>{label}</span>
                    <span className="text-[10px] uppercase text-muted">{player.side === 'home' ? 'H' : 'A'}</span>
                  </span>
                </td>
                <td className="px-2 py-2 font-black text-fg">{box.pts}</td>
                <td className="px-2 py-2">{box.ftm}</td>
                <td className="px-2 py-2">{box.fg2m}</td>
                <td className="px-2 py-2">{box.tpm}</td>
                <td className="px-2 py-2">{box.reb}</td>
                <td className="px-2 py-2">{box.ast}</td>
                <td className="px-2 py-2">{box.stl}</td>
                <td className="px-2 py-2">{box.blk}</td>
                <td className="px-2 py-2">{box.pf}</td>
                <td className="px-2 py-2">{box.tov}</td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="bg-surface font-black">
            <td className="px-3 py-2 text-left">TOTAL</td>
            <td className="px-2 py-2">{totals.pts}</td>
            <td className="px-2 py-2">{totals.ftm}</td>
            <td className="px-2 py-2">{totals.fg2m}</td>
            <td className="px-2 py-2">{totals.tpm}</td>
            <td className="px-2 py-2">{totals.reb}</td>
            <td className="px-2 py-2">{totals.ast}</td>
            <td className="px-2 py-2">{totals.stl}</td>
            <td className="px-2 py-2">{totals.blk}</td>
            <td className="px-2 py-2">{totals.pf}</td>
            <td className="px-2 py-2">{totals.tov}</td>
          </tr>
        </tfoot>
      </table>
      {fouls && fouls.length > 0 && (
        <div className="border-t border-line px-4 py-2.5" data-testid="foul-history">
          <h3 className="mb-1.5 text-[11px] font-black uppercase tracking-wide text-muted">Team fouls by period</h3>
          <table className="w-full border-collapse text-center text-xs tabular-nums">
            <thead>
              <tr className="text-muted">
                <th className="py-1 text-left font-bold">Side</th>
                {fouls.map((f) => (
                  <th key={f.period} className={'py-1 font-bold ' + (f.period === currentPeriod ? 'text-fg underline' : '')}>{f.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(['home', 'away'] as const).map((side) => (
                <tr key={side}>
                  <td className="py-1 text-left font-bold">{side === 'home' ? 'Home' : 'Away'}</td>
                  {fouls.map((f) => {
                    const n = side === 'home' ? f.home : f.away
                    const bonus = side === 'home' ? f.homeBonus : f.awayBonus
                    return (
                      <td key={f.period} className="py-1">
                        {n}{bonus && <span className="ml-0.5 text-[10px] font-black text-warn">(Bonus)</span>}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
