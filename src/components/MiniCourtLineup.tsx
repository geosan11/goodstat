import { useMemo } from 'react'
import { initials, isOnCourt } from '../lib/roster'
import { boxScores } from '../lib/stats'
import type { GameEvent, GamePlayer, Side } from '../lib/types'
import { PlayerAvatar, useProfileAvatars } from './PlayerAvatar'
import { gamePosition } from '../lib/gamePosition'

export type Pt = { x: number; y: number }

/**
 * Formation slots (percent of the court box) for 1–5 on-court players on one half.
 * Home attacks the top basket; away is mirrored onto the bottom half.
 * Mirrors the Flashscore layout: 2 wing/corner players near the baseline,
 * the centre at the free-throw area, 2 guards near the perimeter.
 */
const HOME_FORMATIONS: Record<number, Pt[]> = {
  1: [{ x: 50, y: 20 }],
  2: [{ x: 28, y: 24 }, { x: 72, y: 24 }],
  3: [{ x: 50, y: 15 }, { x: 21, y: 35 }, { x: 79, y: 35 }],
  4: [{ x: 21, y: 11 }, { x: 79, y: 11 }, { x: 30, y: 37 }, { x: 70, y: 37 }],
  5: [{ x: 21, y: 11 }, { x: 79, y: 11 }, { x: 50, y: 24 }, { x: 26, y: 38 }, { x: 74, y: 38 }],
}

/** Single-side game: the one side spreads over the whole court. */
const SOLO_FORMATIONS: Record<number, Pt[]> = {
  1: [{ x: 50, y: 30 }],
  2: [{ x: 28, y: 36 }, { x: 72, y: 36 }],
  3: [{ x: 50, y: 18 }, { x: 22, y: 58 }, { x: 78, y: 58 }],
  4: [{ x: 21, y: 17 }, { x: 79, y: 17 }, { x: 30, y: 64 }, { x: 70, y: 64 }],
  5: [{ x: 21, y: 15 }, { x: 79, y: 15 }, { x: 50, y: 36 }, { x: 24, y: 68 }, { x: 76, y: 68 }],
}

export function formationPositions(count: number, side: Side, solo = false): Pt[] {
  const n = Math.max(0, Math.min(5, count))
  if (n === 0) return []
  const base = (solo ? SOLO_FORMATIONS : HOME_FORMATIONS)[n]
  if (solo || side === 'home') return base.map((p) => ({ ...p }))
  return base.map((p) => ({ x: 100 - p.x, y: 100 - p.y }))
}

/** Short court label: "#23 da Silva" style — jersey + surname when the name is long. */
export function shortLabel(name: string | null | undefined, jersey: number | null | undefined): string {
  const n = (name ?? 'Player').trim() || 'Player'
  const parts = n.split(/\s+/)
  const short = n.length > 9 && parts.length > 1 ? parts[parts.length - 1] : n
  const pos = gamePosition(jersey)
  if (pos !== null) return 'P' + pos + ' ' + short
  // Legacy jersey numbers (outside 1–5) keep their old prefix.
  return (jersey != null ? jersey + ' ' : '') + short
}

function CourtSvg({ solo, soloSide }: { solo: boolean; soloSide: Side }) {
  // Full court 300x540. Half-court lines drawn for top; mirrored for bottom unless solo away (draw bottom only look is fine too).
  const half = (flip: boolean) => (
    <g transform={flip ? 'translate(0 540) scale(1 -1)' : undefined}>
      {/* lane / key */}
      <rect x="110" y="0" width="80" height="150" />
      {/* free-throw circle */}
      <circle cx="150" cy="150" r="40" />
      {/* restricted area */}
      <path d="M112 44 A38 38 0 0 0 188 44" />
      {/* backboard + hoop */}
      <line x1="132" y1="22" x2="168" y2="22" strokeWidth="2" />
      <circle cx="150" cy="32" r="7" />
      {/* 3-point line: corners + arc */}
      <path d="M24 0 L24 70 A134 134 0 0 0 276 70 L276 0" />
    </g>
  )
  return (
    <svg viewBox="0 0 300 540" preserveAspectRatio="none" aria-hidden className="absolute inset-0 h-full w-full" data-testid="court-svg">
      <g fill="none" stroke="var(--court-line)" strokeWidth="1.5" vectorEffect="non-scaling-stroke">
        <rect x="3" y="3" width="294" height="534" rx="4" />
        {solo && soloSide === 'away' ? half(true) : half(false)}
        {!solo && half(true)}
        {!solo && <line x1="3" y1="270" x2="297" y2="270" />}
        {!solo && <circle cx="150" cy="270" r="40" />}
        {solo && <line x1="3" y1={soloSide === 'away' ? 3 : 537} x2="297" y2={soloSide === 'away' ? 3 : 537} />}
      </g>
    </svg>
  )
}

function CourtNode({ player, pos, pts, selected, onSelect, avatarUrl }: {
  avatarUrl: string | null
  player: GamePlayer; pos: Pt; pts: number; selected: boolean; onSelect: (id: string) => void
}) {
  const name = player.guest_name ?? 'Player'
  return (
    <button
      type="button"
      onClick={() => onSelect(player.id)}
      aria-pressed={selected}
      aria-label={name + ', ' + pts + ' pts'}
      data-testid="court-player"
      data-player-id={player.id}
      data-side={player.side}
      className={'court-node absolute flex w-[4.5rem] -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-0.5 rounded-xl outline-none transition-transform duration-150 ' + (selected ? 'z-10 scale-110' : '')}
      style={{ left: pos.x + '%', top: pos.y + '%' }}
    >
      <span className="relative block">
        {avatarUrl ? (
          <img src={avatarUrl} alt="" className={'block h-10 w-10 rounded-full object-cover ring-2 ' + (selected ? 'court-selected-ring' : 'ring-[var(--surface)]')} />
        ) : (
          <span aria-hidden className={'flex h-10 w-10 items-center justify-center rounded-full bg-surface-2 text-sm font-black text-fg ring-2 ' + (selected ? 'court-selected-ring' : 'ring-line')}>
            {player.jersey_number != null ? player.jersey_number : initials(name)}
          </span>
        )}
        <span
          aria-hidden
          data-testid="court-pts"
          className={'absolute -bottom-1 -right-2 min-w-[1.25rem] rounded-full px-1 text-center text-[10px] font-black leading-[1.25rem] tabular-nums ring-2 ring-[var(--surface)] ' + (pts > 0 ? 'bg-brand text-white' : 'bg-surface-2 text-muted')}
        >
          {pts}
        </span>
      </span>
      <span
        aria-hidden
        className={'mt-0.5 block max-w-[4.5rem] truncate rounded-md px-1.5 py-px text-[10px] font-black leading-4 ' + (selected ? 'bg-brand text-white' : 'bg-fg text-bg')}
      >
        {shortLabel(name, player.jersey_number)}
      </span>
    </button>
  )
}

interface MiniCourtLineupProps {
  players: GamePlayer[]
  events: GameEvent[]
  activePlayerId: string | null
  sheetOpen: boolean
  homeLabel: string
  awayLabel: string
  onSelectPlayer: (id: string) => void
}

/** Vertical mini basketball court with both teams' on-court players as 1-tap buttons. */
export function MiniCourtLineup({ players, events, activePlayerId, sheetOpen, homeLabel, awayLabel, onSelectPlayer }: MiniCourtLineupProps) {
  const avatars = useProfileAvatars()
  const boxes = useMemo(() => boxScores(events, players.map((p) => p.id)), [events, players])
  if (players.length === 0) {
    return (
      <div className="court-card flex aspect-[3/4] max-h-[26rem] items-center justify-center rounded-2xl p-6 text-center text-sm font-bold text-muted" data-testid="mini-court-empty">
        Add players below to put them on the court.
      </div>
    )
  }
  const onCourt = players.filter(isOnCourt)
  const home = onCourt.filter((p) => p.side === 'home')
  const away = onCourt.filter((p) => p.side === 'away')
  const homeAny = players.some((p) => p.side === 'home')
  const awayAny = players.some((p) => p.side === 'away')
  const solo = !(homeAny && awayAny)
  const soloSide: Side = homeAny ? 'home' : 'away'

  const renderSide = (list: GamePlayer[], side: Side) => {
    const slots = formationPositions(list.length, side, solo)
    return list.slice(0, 5).map((p, i) => (
      <CourtNode key={p.id} avatarUrl={avatars.forPlayer(p)} player={p} pos={slots[i]} pts={boxes.get(p.id)?.pts ?? 0} selected={sheetOpen && p.id === activePlayerId} onSelect={onSelectPlayer} />
    ))
  }
  const overflow = [...home.slice(5).map((p) => ({ p, side: 'home' as Side })), ...away.slice(5).map((p) => ({ p, side: 'away' as Side }))]
  const benchCount = (s: Side) => players.filter((p) => p.side === s && !isOnCourt(p)).length

  return (
    <div className="space-y-2" data-testid="mini-court-lineup" data-solo={solo ? 'true' : 'false'}>
      <div
        className={'court-card relative w-full overflow-hidden rounded-2xl ' + (solo ? 'aspect-[4/5] max-h-[28rem]' : 'court-fit')}
        aria-label="Court lineup"
        role="group"
      >
        <CourtSvg solo={solo} soloSide={soloSide} />
        {solo ? (
          <span className={'court-side-badge absolute left-1.5 ' + (soloSide === 'away' ? 'bottom-1' : 'top-1')} data-testid="court-side-home">
            {soloSide === 'home' ? homeLabel : awayLabel} · {(soloSide === 'home' ? home : away).length} on court
          </span>
        ) : (
          <>
            <span className="court-side-badge absolute left-1.5 top-1" data-testid="court-side-home">
              {homeLabel}{benchCount('home') > 0 ? ' · ' + benchCount('home') + ' bench' : ''}
            </span>
            <span className="court-side-badge absolute bottom-1 right-1.5" data-testid="court-side-away">
              {awayLabel}{benchCount('away') > 0 ? ' · ' + benchCount('away') + ' bench' : ''}
            </span>
          </>
        )}
        {!solo && home.length === 0 && <span className="absolute left-1/2 top-[24%] -translate-x-1/2 text-xs font-bold text-muted">No one on court</span>}
        {!solo && away.length === 0 && <span className="absolute left-1/2 top-[74%] -translate-x-1/2 text-xs font-bold text-muted">No one on court</span>}
        {renderSide(home, 'home')}
        {renderSide(away, 'away')}
      </div>
      {overflow.length > 0 && (
        <div className="flex flex-wrap gap-1.5" data-testid="court-overflow" aria-label="More players on court">
          {overflow.map(({ p, side }) => {
            const selected = sheetOpen && p.id === activePlayerId
            return (
              <button key={p.id} type="button" onClick={() => onSelectPlayer(p.id)} aria-pressed={selected} data-testid="court-player"
                aria-label={(p.guest_name ?? 'Player') + ', ' + (boxes.get(p.id)?.pts ?? 0) + ' pts'}
                className={'inline-flex min-h-11 items-center gap-2 rounded-full border py-1 pl-1 pr-3.5 text-xs font-black ' + (selected ? 'border-brand bg-brand text-white' : 'border-line bg-surface')}>
                <PlayerAvatar name={p.guest_name} avatarUrl={avatars.forPlayer(p)} size="sm" />
                <span>{side === 'home' ? homeLabel : awayLabel} · {shortLabel(p.guest_name, p.jersey_number)} · {boxes.get(p.id)?.pts ?? 0}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
