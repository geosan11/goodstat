import { useMemo, useState, type ReactNode } from 'react'
import { StatCompareBars } from './StatCompareBars'
import { GameVerificationLabel } from './GameVerification'
import { CustomSelect } from './CustomSelect'
import { useProfileAvatars } from './PlayerAvatar'
import { positionPill } from '../lib/gamePosition'
import {
  aggregateLine, eventsInPeriod, gameCompareSections, gameFlowFor, periodOptions, topScorer,
} from '../lib/compare'
import type { Game, GameEvent, GamePlayer } from '../lib/types'

type Tab = 'team' | 'players' | 'box'

const TABS: { key: Tab; label: string; aria: string }[] = [
  { key: 'team', label: 'Team', aria: 'Team Stats' },
  { key: 'players', label: 'Compare', aria: 'Compare Players' },
  { key: 'box', label: 'Box Score', aria: 'Box Score' },
]

const playerName = (p: GamePlayer) => (positionPill(p.jersey_number) ? positionPill(p.jersey_number) + ' · ' : '') + (p.guest_name ?? 'Player')

/** Game stats hub: Team vs Team and Player vs Player split bars + the existing box score. All local. */
export function GameStatsPanel({ game, players, events, homeLabel, awayLabel, boxScore }: {
  game: Game
  players: GamePlayer[]
  events: GameEvent[]
  homeLabel: string
  awayLabel: string
  boxScore: ReactNode
}) {
  const avatars = useProfileAvatars()
  const [tab, setTab] = useState<Tab>('box')
  const [periodKey, setPeriodKey] = useState('match')
  const flow = useMemo(() => gameFlowFor(game, events, players), [game, events, players])
  const periods = useMemo(() => periodOptions(flow.teamStats), [flow.teamStats])
  const activePeriod = periods.some((p) => p.key === periodKey) ? periodKey : 'match'
  const period = periods.find((p) => p.key === activePeriod)?.period ?? null
  const scoped = useMemo(() => eventsInPeriod(events, flow.periodByEventId, period), [events, flow.periodByEventId, period])

  const home = useMemo(() => players.filter((p) => p.side === 'home'), [players])
  const away = useMemo(() => players.filter((p) => p.side === 'away'), [players])
  const homeLine = useMemo(() => aggregateLine(scoped, new Set(home.map((p) => p.id))), [scoped, home])
  const awayLine = useMemo(() => aggregateLine(scoped, new Set(away.map((p) => p.id))), [scoped, away])

  const [leftId, setLeftId] = useState<string | null>(null)
  const [rightId, setRightId] = useState<string | null>(null)
  const defaultLeft = useMemo(() => topScorer(home.length ? home : players, events), [home, players, events])
  const defaultRight = useMemo(() => {
    const pool = away.length ? away : players.filter((p) => p.id !== defaultLeft?.id)
    return topScorer(pool, events)
  }, [away, players, events, defaultLeft])
  const leftP = players.find((p) => p.id === leftId) ?? defaultLeft
  let rightP = players.find((p) => p.id === rightId) ?? defaultRight
  if (rightP && leftP && rightP.id === leftP.id && rightId === null) rightP = players.find((p) => p.id !== leftP.id) ?? rightP
  const leftLine = useMemo(() => aggregateLine(scoped, new Set(leftP ? [leftP.id] : [])), [scoped, leftP])
  const rightLine = useMemo(() => aggregateLine(scoped, new Set(rightP ? [rightP.id] : [])), [scoped, rightP])

  const sideLabel = (p: GamePlayer) => (p.side === 'home' ? homeLabel : awayLabel)

  const selector = (which: 'left' | 'right', current: GamePlayer | null, other: GamePlayer | null) => (
    <label className="min-w-0 flex-1 text-[10px] font-black uppercase tracking-wide text-muted">
      {which === 'left' ? 'Player 1' : 'Player 2'}
      <CustomSelect
        variant="compact"
        className="mt-0.5"
        triggerClassName="min-h-10 py-1.5 text-sm font-bold normal-case tracking-normal"
        aria-label={which === 'left' ? 'Compare player 1' : 'Compare player 2'}
        value={current?.id ?? ''}
        onChange={(v) => (which === 'left' ? setLeftId(v) : setRightId(v))}
        options={(['home', 'away'] as const).flatMap((s) =>
          players.filter((p) => p.side === s).map((p) => ({
            value: p.id,
            label: playerName(p),
            disabled: p.id === other?.id,
            group: s === 'home' ? homeLabel : awayLabel,
          })),
        )}
      />
    </label>
  )

  return (
    <div className="space-y-3.5" data-testid="game-stats-panel">
      <div className="flex items-center gap-2 px-1">
        <span className="type-meta">Game stats</span>
        <GameVerificationLabel game={game} />
      </div>
      <div className="card grid grid-cols-3 gap-1 !p-1.5" role="tablist" aria-label="Game stats views" data-testid="stats-tabs">
        {TABS.map((t) => {
          const on = tab === t.key
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              id={'stats-tab-' + t.key}
              aria-selected={on}
              aria-label={t.aria}
              aria-controls={'stats-panel-' + t.key}
              onClick={() => setTab(t.key)}
              className={'min-h-11 min-w-0 whitespace-nowrap rounded-[18px] px-1.5 py-2 text-center text-[11px] leading-tight font-bold uppercase tracking-wide transition-colors ' +
                (on ? 'bg-fg text-bg' : 'text-muted hover:text-fg')}
            >
              {t.label}
            </button>
          )
        })}
      </div>

      {tab === 'box' && <div role="tabpanel" id="stats-panel-box" aria-labelledby="stats-tab-box">{boxScore}</div>}

      {tab === 'team' && (
        <div role="tabpanel" id="stats-panel-team" aria-labelledby="stats-tab-team" className="card" data-testid="team-compare">
          {players.length === 0 ? <p className="text-sm text-muted">Add players to compare team stats.</p> : (
            <StatCompareBars
              left={{ name: homeLabel, sub: 'Home side', headline: homeLine.pts, headlineLabel: 'pts', kind: 'team' }}
              right={{ name: awayLabel, sub: 'Away side', headline: awayLine.pts, headlineLabel: 'pts', kind: 'team' }}
              sections={gameCompareSections(homeLine, awayLine, { teamShare: true })}
              periods={periods}
              activePeriod={activePeriod}
              onPeriodChange={setPeriodKey}
              footer={<p className="text-[10px] text-muted">Computed locally from logged taps. Bold = leads that stat.</p>}
            />
          )}
        </div>
      )}

      {tab === 'players' && (
        <div role="tabpanel" id="stats-panel-players" aria-labelledby="stats-tab-players" className="card space-y-4" data-testid="player-compare">
          {players.length < 2 || !leftP || !rightP ? <p className="text-sm text-muted">Add at least two players to compare.</p> : (
            <>
              <div className="flex gap-2">
                {selector('left', leftP, rightP)}
                {selector('right', rightP, leftP)}
              </div>
              <StatCompareBars
                left={{ name: leftP.guest_name ?? 'Player', sub: sideLabel(leftP), headline: leftLine.pts, headlineLabel: 'pts', avatarUrl: avatars.forPlayer(leftP), kind: 'player' }}
                right={{ name: rightP.guest_name ?? 'Player', sub: sideLabel(rightP), headline: rightLine.pts, headlineLabel: 'pts', avatarUrl: avatars.forPlayer(rightP), kind: 'player' }}
                sections={gameCompareSections(leftLine, rightLine)}
                periods={periods}
                activePeriod={activePeriod}
                onPeriodChange={setPeriodKey}
                footer={<p className="text-[10px] text-muted">Computed locally from logged taps. Bold = leads that stat.</p>}
              />
            </>
          )}
        </div>
      )}
    </div>
  )
}
