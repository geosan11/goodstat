import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/dexie'
import { StatCompareBars } from './StatCompareBars'
import { VerificationSummary } from './GameVerification'
import { CustomSelect } from './CustomSelect'
import { useProfileAvatars } from './PlayerAvatar'
import { seasonCompareSections, seasonPlayers, type SeasonMode } from '../lib/compare'

/** Season / multi-game player comparison from every game saved on this device. */
export function SeasonPlayerCompare() {
  const games = useLiveQuery(() => db.games.toArray(), [], [])
  const players = useLiveQuery(() => db.game_players.toArray(), [], [])
  const events = useLiveQuery(() => db.game_events.toArray(), [], [])
  const all = useMemo(() => {
    const completedIds = new Set(games.filter((g) => g.status === 'completed' && !g.is_forfeit).map((g) => g.id))
    return seasonPlayers(
      players.filter((p) => completedIds.has(p.game_id)),
      events.filter((e) => completedIds.has(e.game_id)),
    )
  }, [games, players, events])
  const avatars = useProfileAvatars()
  const [mode, setMode] = useState<SeasonMode>('averages')
  const [leftKey, setLeftKey] = useState<string | null>(null)
  const [rightKey, setRightKey] = useState<string | null>(null)

  const left = all.find((p) => p.key === leftKey) ?? all[0] ?? null
  const right = all.find((p) => p.key === rightKey && p.key !== left?.key) ?? all.find((p) => p.key !== left?.key) ?? null

  const chip = (on: boolean) => 'min-h-9 rounded-full px-3.5 text-[11px] font-black uppercase tracking-wide ' + (on ? 'compare-pill-active text-white' : 'bg-surface-2 text-muted')

  const select = (which: 'left' | 'right') => {
    const cur = which === 'left' ? left : right
    const other = which === 'left' ? right : left
    return (
      <label className="min-w-0 flex-1 text-[10px] font-black uppercase tracking-wide text-muted">
        {which === 'left' ? 'Player 1' : 'Player 2'}
        <CustomSelect
          variant="compact"
          className="mt-0.5"
          triggerClassName="min-h-10 py-1.5 text-sm font-bold normal-case tracking-normal"
          aria-label={which === 'left' ? 'Season player 1' : 'Season player 2'}
          value={cur?.key ?? ''}
          onChange={(v) => (which === 'left' ? setLeftKey(v) : setRightKey(v))}
          options={all.map((p) => ({ value: p.key, label: p.name, disabled: p.key === other?.key }))}
        />
      </label>
    )
  }

  const headline = (p: NonNullable<typeof left>) =>
    mode === 'averages' ? (p.games > 0 ? (Math.round((p.total.pts / p.games) * 10) / 10).toFixed(1) : '0.0') : String(p.total.pts)

  return (
    <div className="card space-y-4" data-testid="season-player-compare">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="section-title">Compare Players</h2>
          <p className="text-xs text-muted">Across completed games on this device</p>
        </div>
        {all.length >= 2 && (
          <div className="flex shrink-0 gap-1" role="group" aria-label="Totals or averages">
            <button type="button" className={chip(mode === 'averages')} aria-pressed={mode === 'averages'} onClick={() => setMode('averages')}>Averages</button>
            <button type="button" className={chip(mode === 'totals')} aria-pressed={mode === 'totals'} onClick={() => setMode('totals')}>Totals</button>
          </div>
        )}
      </div>
      {all.length < 2 || !left || !right ? (
        <p className="text-sm text-muted">Log stats for at least two players to compare them.</p>
      ) : (
        <>
          <div className="flex gap-2">{select('left')}{select('right')}</div>
          <VerificationSummary games={games.filter((g) => g.status === 'completed' && !g.is_forfeit)} />
          <StatCompareBars
            left={{ name: left.name, sub: left.games + (left.games === 1 ? ' game' : ' games'), headline: headline(left), headlineLabel: mode === 'averages' ? 'ppg' : 'pts', avatarUrl: left.avatarUrl || avatars.forName(left.name), kind: 'player' }}
            right={{ name: right.name, sub: right.games + (right.games === 1 ? ' game' : ' games'), headline: headline(right), headlineLabel: mode === 'averages' ? 'ppg' : 'pts', avatarUrl: right.avatarUrl || avatars.forName(right.name), kind: 'player' }}
            sections={seasonCompareSections(left, right, mode)}
            footer={<p className="text-[10px] text-muted">Players are matched by account, or by name when added as guests. Bold = leads that stat.</p>}
          />
        </>
      )}
    </div>
  )
}
