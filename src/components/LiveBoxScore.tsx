import { boxScores, sumBoxScores } from '../lib/stats'
import type { GameEvent, GamePlayer } from '../lib/types'
import type { PeriodFouls, PeriodTeamStats, TeamStatLine } from '../lib/periods'
import { TeamStatsByPeriod } from './TeamPeriodStats'
import { PlayerAvatar, useProfileAvatars } from './PlayerAvatar'
import { positionPill } from '../lib/gamePosition'

interface LiveBoxScoreProps {
  players: GamePlayer[]
  events: GameEvent[]
  activePlayerId?: string | null
  onSelectPlayer?: (playerId: string) => void
  /** Phase 5: historical per-period team fouls (kept after the active period resets). */
  fouls?: PeriodFouls[]
  currentPeriod?: number
  teamStats?: PeriodTeamStats[]
  teamTotals?: { home: TeamStatLine; away: TeamStatLine }
  homeLabel?: string
  periodDurations?: number[]
  awayLabel?: string
  onSharePlayerCard?: (player: GamePlayer) => void
  onSendClaimLink?: (player: GamePlayer) => void
}

const fmtPct = (v: number | null) => (v === null ? '–' : Math.round(v) + '%')

export function LiveBoxScore({ players, events, activePlayerId, onSelectPlayer, fouls, currentPeriod, teamStats, teamTotals, homeLabel = 'Home', awayLabel = 'Away', periodDurations, onSharePlayerCard, onSendClaimLink }: LiveBoxScoreProps) {
  const hasShareActions = Boolean(onSharePlayerCard || onSendClaimLink)
  const avatars = useProfileAvatars()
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
    <div className="card overflow-hidden p-0" data-testid="live-box-score">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <h2 className="text-sm font-black uppercase tracking-wide">Live Box Score</h2>
        <span className="text-xs text-muted">Computed locally</span>
      </div>
      {/* Only the stat columns scroll horizontally; the Player column stays pinned. */}
      <div className="no-scrollbar overflow-x-auto" data-testid="box-score-scroll">
      <table className="w-full min-w-[780px] border-collapse text-right text-xs tabular-nums">
        <thead>
          <tr className="border-b border-line bg-surface text-muted">
            <th className="sticky left-0 z-10 border-r border-line bg-surface shadow-[6px_0_8px_-6px_rgba(0,0,0,0.35)] py-2 pl-4 pr-3 text-left font-bold">Player</th>
            <th className="px-2 py-2 font-black text-fg">PTS</th>
            <th className="px-2 py-2 font-bold">FG</th>
            <th className="px-2 py-2 font-bold">FG%</th>
            <th className="px-2 py-2 font-bold">3PT</th>
            <th className="px-2 py-2 font-bold">3P%</th>
            <th className="px-2 py-2 font-bold">FT</th>
            <th className="px-2 py-2 font-bold">FT%</th>
            <th className="px-2 py-2 font-bold" title="Offensive rebounds">OR</th>
            <th className="px-2 py-2 font-bold" title="Defensive rebounds">DF</th>
            <th className="px-2 py-2 font-black text-fg" title="Total rebounds">REB</th>
            <th className="px-2 py-2 font-bold">AST</th>
            <th className="px-2 py-2 font-bold">STL</th>
            <th className="px-2 py-2 font-bold">BLK</th>
            <th className="px-2 py-2 font-bold">PF</th>
            <th className="px-2 py-2 font-bold">TOV</th>
            {hasShareActions && <th className="px-3 py-2 text-right font-bold">Share</th>}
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
                <td className="sticky left-0 z-10 border-r border-line bg-surface shadow-[6px_0_8px_-6px_rgba(0,0,0,0.35)] py-2.5 pl-4 pr-3 text-left font-semibold">
                  <span className="inline-flex items-center gap-2">
                    <PlayerAvatar name={label} avatarUrl={avatars.forPlayer(player)} size="sm" />
                    {positionPill(player.jersey_number) && (
                      <span className="rounded-md bg-brand-soft px-1.5 py-0.5 text-[10px] font-black text-brand" title="Position today" data-testid="box-position">{positionPill(player.jersey_number)}</span>
                    )}
                    <span>{label}</span>
                    <span className="text-[10px] uppercase text-muted">{player.side === 'home' ? 'H' : 'A'}</span>
                  </span>
                </td>
                <td className="px-2 py-2 font-black text-fg">{box.pts}</td>
                <td className="px-2 py-2 whitespace-nowrap">{box.fgm}/{box.fga}</td>
                <td className="px-2 py-2 text-muted">{fmtPct(box.fg_pct)}</td>
                <td className="px-2 py-2 whitespace-nowrap">{box.tpm}/{box.tpa}</td>
                <td className="px-2 py-2 text-muted">{fmtPct(box.tp_pct)}</td>
                <td className="px-2 py-2 whitespace-nowrap">{box.ftm}/{box.fta}</td>
                <td className="px-2 py-2 text-muted">{fmtPct(box.ft_pct)}</td>
                <td className="px-2 py-2 text-muted">{box.reb_off}</td>
                <td className="px-2 py-2 text-muted">{box.reb_def}</td>
                <td className="px-2 py-2 font-black text-fg">{box.reb}</td>
                <td className="px-2 py-2">{box.ast}</td>
                <td className="px-2 py-2">{box.stl}</td>
                <td className="px-2 py-2">{box.blk}</td>
                <td className="px-2 py-2">{box.pf}</td>
                <td className="px-2 py-2">{box.tov}</td>
                {hasShareActions && (
                  <td className="px-2 py-1.5 text-right" onClick={(e) => e.stopPropagation()}>
                    <span className="inline-flex items-center justify-end gap-1.5">
                      {onSharePlayerCard && (
                        <button
                          type="button"
                          onClick={() => onSharePlayerCard(player)}
                          data-testid={'box-share-card-' + player.id}
                          className="inline-flex min-h-9 items-center rounded-full border border-line bg-surface-2 px-2.5 text-[11px] font-extrabold text-fg hover:bg-surface"
                        >
                          Card
                        </button>
                      )}
                      {onSendClaimLink && (
                        <button
                          type="button"
                          onClick={() => onSendClaimLink(player)}
                          data-testid={'box-claim-link-' + player.id}
                          className="inline-flex min-h-9 items-center rounded-full bg-brand-soft px-2.5 text-[11px] font-black text-brand hover:opacity-90"
                        >
                          Claim
                        </button>
                      )}
                    </span>
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="bg-surface font-black">
            <td className="sticky left-0 z-10 border-r border-line bg-surface shadow-[6px_0_8px_-6px_rgba(0,0,0,0.35)] py-2 pl-4 pr-3 text-left">TOTAL</td>
            <td className="px-2 py-2">{totals.pts}</td>
            <td className="px-2 py-2 whitespace-nowrap">{totals.fgm}/{totals.fga}</td>
            <td className="px-2 py-2">{fmtPct(totals.fg_pct)}</td>
            <td className="px-2 py-2 whitespace-nowrap">{totals.tpm}/{totals.tpa}</td>
            <td className="px-2 py-2">{fmtPct(totals.tp_pct)}</td>
            <td className="px-2 py-2 whitespace-nowrap">{totals.ftm}/{totals.fta}</td>
            <td className="px-2 py-2">{fmtPct(totals.ft_pct)}</td>
            <td className="px-2 py-2">{totals.reb_off}</td>
            <td className="px-2 py-2">{totals.reb_def}</td>
            <td className="px-2 py-2">{totals.reb}</td>
            <td className="px-2 py-2">{totals.ast}</td>
            <td className="px-2 py-2">{totals.stl}</td>
            <td className="px-2 py-2">{totals.blk}</td>
            <td className="px-2 py-2">{totals.pf}</td>
            <td className="px-2 py-2">{totals.tov}</td>
            {hasShareActions && <td className="px-2 py-2" />}
          </tr>
        </tfoot>
      </table>
      </div>
      {fouls && fouls.length > 0 && teamStats && teamTotals && (
        <TeamStatsByPeriod
          teamStats={teamStats}
          teamTotals={teamTotals}
          fouls={fouls}
          currentPeriod={currentPeriod ?? 1}
          homeLabel={homeLabel}
          awayLabel={awayLabel}
          periodDurations={periodDurations}
        />
      )}
    </div>
  )
}
