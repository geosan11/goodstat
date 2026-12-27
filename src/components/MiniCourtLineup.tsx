import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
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

/**
 * FIBA regulation court geometry, drawn at 20 SVG units per metre.
 * Full court 28 m x 15 m -> 560 x 300 units, plus a 6-unit margin so the
 * boundary stroke and the centre line's 0.15 m extensions are never clipped.
 * The board keeps a 15:28 aspect ratio, so the SVG is never stretched and
 * every circle stays a true circle.
 */
const M = 20
const PAD = 6
const COURT_W = 15 * M
const COURT_L = 28 * M
const VB_W = COURT_W + PAD * 2
const VB_H = COURT_L + PAD * 2
/** metres across the court (from the left sideline) -> SVG x */
const mx = (m: number) => PAD + m * M
/** metres down the court (from the top baseline) -> SVG y */
const my = (m: number) => PAD + m * M
const f = (n: number) => Number(n.toFixed(2))

const BASKET_Y = 1.575
const THREE_R = 6.75
const THREE_CORNER_X = 0.9
// Where the 6.75 m arc meets the straight corner lines (x = 0.9 m / 14.1 m).
const THREE_JOIN_Y = BASKET_Y + Math.sqrt(THREE_R ** 2 - (7.5 - THREE_CORNER_X) ** 2)
const LANE_L = 7.5 - 2.45
const LANE_R = 7.5 + 2.45
// Lane marks measured from the baseline (FIBA Diagram 2): first mark 1.75 m,
// then 0.85 m gaps, with the 0.4 m neutral-zone block between 2.60 m and 3.00 m.
const LANE_TICKS = [1.75, 3.85, 4.7]
const NEUTRAL_ZONE = { from: 2.6, to: 3.0 }

function HalfCourtLines({ flip }: { flip: boolean }) {
  const r3 = THREE_R * M
  const three = [
    'M' + f(mx(THREE_CORNER_X)) + ' ' + f(my(0)),
    'L' + f(mx(THREE_CORNER_X)) + ' ' + f(my(THREE_JOIN_Y)),
    'A' + f(r3) + ' ' + f(r3) + ' 0 0 0 ' + f(mx(15 - THREE_CORNER_X)) + ' ' + f(my(THREE_JOIN_Y)),
    'L' + f(mx(15 - THREE_CORNER_X)) + ' ' + f(my(0)),
  ].join(' ')
  const nc = 1.25 * M
  const noCharge = [
    'M' + f(mx(7.5 - 1.25)) + ' ' + f(my(1.2)),
    'L' + f(mx(7.5 - 1.25)) + ' ' + f(my(BASKET_Y)),
    'A' + f(nc) + ' ' + f(nc) + ' 0 0 0 ' + f(mx(7.5 + 1.25)) + ' ' + f(my(BASKET_Y)),
    'L' + f(mx(7.5 + 1.25)) + ' ' + f(my(1.2)),
  ].join(' ')
  const ftR = 1.8 * M
  const ftY = my(5.8)
  const cx = mx(7.5)
  const tick = 0.2 * M
  return (
    <g transform={flip ? 'translate(0 ' + VB_H + ') scale(1 -1)' : undefined} data-court-half={flip ? 'bottom' : 'top'}>
      {/* paint / key: 4.9 m wide x 5.8 m deep */}
      <rect
        x={f(mx(LANE_L))} y={f(my(0))} width={f(4.9 * M)} height={f(5.8 * M)}
        fill="var(--court-paint)" stroke="none" data-court-part="paint"
      />
      <g fill="none" stroke="var(--court-line)" strokeWidth="1.4" vectorEffect="non-scaling-stroke">
        <rect x={f(mx(LANE_L))} y={f(my(0))} width={f(4.9 * M)} height={f(5.8 * M)} data-court-part="lane" />
        {/* free-throw circle r 1.8 m: solid away from the basket, dashed inside the paint */}
        <path d={'M' + f(cx - ftR) + ' ' + f(ftY) + ' A' + f(ftR) + ' ' + f(ftR) + ' 0 0 0 ' + f(cx + ftR) + ' ' + f(ftY)} data-court-part="ft-solid" />
        <path
          d={'M' + f(cx - ftR) + ' ' + f(ftY) + ' A' + f(ftR) + ' ' + f(ftR) + ' 0 0 1 ' + f(cx + ftR) + ' ' + f(ftY)}
          strokeDasharray="4 3" data-court-part="ft-dashed"
        />
        {/* no-charge semi-circle r 1.25 m with 0.375 m legs ending 1.2 m from the baseline */}
        <path d={noCharge} data-court-part="no-charge" />
        {/* 3-point line: straight corners 0.9 m from each sideline joined to the 6.75 m arc */}
        <path d={three} data-court-part="three" />
        {/* lane marks + neutral-zone blocks */}
        {LANE_TICKS.map((d) => (
          <g key={d} data-court-part="lane-tick">
            <line x1={f(mx(LANE_L) - tick)} y1={f(my(d))} x2={f(mx(LANE_L))} y2={f(my(d))} />
            <line x1={f(mx(LANE_R))} y1={f(my(d))} x2={f(mx(LANE_R) + tick)} y2={f(my(d))} />
          </g>
        ))}
      </g>
      {[LANE_L, LANE_R].map((side) => (
        <rect
          key={side}
          x={f(side === LANE_L ? mx(LANE_L) - 0.12 * M : mx(LANE_R))}
          y={f(my(NEUTRAL_ZONE.from))}
          width={f(0.12 * M)}
          height={f((NEUTRAL_ZONE.to - NEUTRAL_ZONE.from) * M)}
          fill="var(--court-line)"
          data-court-part="neutral-zone"
        />
      ))}
      {/* backboard (1.8 m wide, 1.2 m from baseline), neck, rim (0.45 m diameter) */}
      <line
        x1={f(mx(7.5 - 0.9))} y1={f(my(1.2))} x2={f(mx(7.5 + 0.9))} y2={f(my(1.2))}
        stroke="var(--court-line-strong)" strokeWidth="2.2" vectorEffect="non-scaling-stroke" data-court-part="backboard"
      />
      <line
        x1={f(cx)} y1={f(my(1.2))} x2={f(cx)} y2={f(my(BASKET_Y) - 0.225 * M)}
        stroke="var(--court-line-strong)" strokeWidth="1.4" vectorEffect="non-scaling-stroke" data-court-part="neck"
      />
      <circle
        cx={f(cx)} cy={f(my(BASKET_Y))} r={f(0.225 * M)}
        fill="none" stroke="var(--court-rim)" strokeWidth="2" vectorEffect="non-scaling-stroke" data-court-part="rim"
      />
    </g>
  )
}

function CourtSvg({ solo, soloSide }: { solo: boolean; soloSide: Side }) {
  const bottomOnly = solo && soloSide === 'away'
  return (
    <svg
      viewBox={'0 0 ' + VB_W + ' ' + VB_H}
      preserveAspectRatio="xMidYMid meet"
      aria-hidden
      className="absolute inset-0 h-full w-full"
      data-testid="court-svg"
    >
      {/* hardwood boards */}
      <defs>
        <pattern id="court-boards" width={f(1.2 * M)} height={VB_H} patternUnits="userSpaceOnUse">
          <line x1={f(1.2 * M)} y1="0" x2={f(1.2 * M)} y2={VB_H} stroke="var(--court-board)" strokeWidth="1" />
        </pattern>
      </defs>
      <rect x={PAD} y={PAD} width={COURT_W} height={COURT_L} fill="url(#court-boards)" />
      {bottomOnly ? <HalfCourtLines flip /> : <HalfCourtLines flip={false} />}
      {!solo && <HalfCourtLines flip />}
      <g fill="none" stroke="var(--court-line)" strokeWidth="1.6" vectorEffect="non-scaling-stroke">
        {/* boundary: 15 m x 28 m */}
        <rect x={PAD} y={PAD} width={COURT_W} height={COURT_L} data-court-part="boundary" />
        {!solo && (
          <>
            {/* centre line extends 0.15 m beyond each sideline */}
            <line x1={f(PAD - 0.15 * M)} y1={f(my(14))} x2={f(PAD + COURT_W + 0.15 * M)} y2={f(my(14))} data-court-part="centre-line" />
            <circle cx={f(mx(7.5))} cy={f(my(14))} r={f(1.8 * M)} data-court-part="centre-circle" />
          </>
        )}
      </g>
      {!solo && <circle cx={f(mx(7.5))} cy={f(my(14))} r={f(0.15 * M)} fill="var(--court-line)" data-court-part="centre-dot" />}
    </svg>
  )
}

/** Movement (px) before a press becomes a drag; smaller moves stay a tap that opens the stat sheet. */
const DRAG_THRESHOLD = 8

interface CourtDragHandlers {
  onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => void
  onPointerMove: (e: ReactPointerEvent<HTMLButtonElement>) => void
  onPointerUp: (e: ReactPointerEvent<HTMLButtonElement>) => void
  onPointerCancel: (e: ReactPointerEvent<HTMLButtonElement>) => void
  onClick: () => void
}

function CourtNode({ player, pos, pts, selected, avatarUrl, dragging, dropTarget, dragHandlers }: {
  avatarUrl: string | null
  player: GamePlayer; pos: Pt; pts: number; selected: boolean
  dragging: boolean
  dropTarget: boolean
  dragHandlers: CourtDragHandlers
}) {
  const name = player.guest_name ?? 'Player'
  return (
    <button
      type="button"
      {...dragHandlers}
      aria-pressed={selected}
      aria-label={name + ', ' + pts + ' pts'}
      data-testid="court-player"
      data-player-id={player.id}
      data-court-player-id={player.id}
      data-side={player.side}
      data-dragging={dragging ? 'true' : undefined}
      data-drop-target={dropTarget ? 'true' : undefined}
      className={'court-node absolute flex min-h-11 w-[4.5rem] -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none select-none flex-col items-center gap-0.5 rounded-xl outline-none transition-transform duration-150 ' + (selected ? 'z-10 scale-110' : '') + (dragging ? ' z-20 scale-105 cursor-grabbing opacity-60' : '') + (dropTarget ? ' z-10 scale-110 rounded-xl ring-4 ring-[#E63D3A] ring-offset-2 ring-offset-transparent' : '')}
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
          className={'absolute -bottom-1 -right-2 min-w-[1.25rem] rounded-full px-1 text-center text-[10px] font-black leading-[1.25rem] tabular-nums ring-2 ring-[var(--surface)] ' + (pts > 0 ? 'bg-brand-fill text-white' : 'bg-surface-2 text-muted')}
        >
          {pts}
        </span>
      </span>
      <span
        aria-hidden
        className={'mt-0.5 block max-w-[4.5rem] truncate rounded-md px-1.5 py-px text-[10px] font-black leading-4 ' + (selected ? 'bg-brand-fill text-white' : 'bg-fg text-bg')}
      >
        {shortLabel(name, player.jersey_number)}
      </span>
    </button>
  )
}


/**
 * Keep a custom slot assignment valid as players are added, removed or substituted:
 * players still on court keep their swapped slot when it still exists, everyone else
 * takes their default slot (or any free slot). With no custom order, the default order is used.
 */
function reconcileSlots(
  stored: Record<string, string> | null,
  defaults: { id: string; slot: string }[],
  slotKeys: Set<string>,
): Record<string, string> {
  const out: Record<string, string> = {}
  if (!stored) {
    for (const d of defaults) out[d.id] = d.slot
    return out
  }
  const taken = new Set<string>()
  for (const d of defaults) {
    const s = stored[d.id]
    if (s && slotKeys.has(s) && !taken.has(s)) {
      out[d.id] = s
      taken.add(s)
    }
  }
  const pending = defaults.filter((d) => !(d.id in out))
  for (const d of pending) {
    if (!taken.has(d.slot)) {
      out[d.id] = d.slot
      taken.add(d.slot)
    }
  }
  const free = [...slotKeys].filter((k) => !taken.has(k))
  for (const d of defaults) {
    if (d.id in out) continue
    const s = free.shift()
    if (s) out[d.id] = s
  }
  return out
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
  // Custom slot assignment from drag-swaps: player id -> slot key ("home:2" / "away:0").
  // null = default formation order. Kept across re-renders and reconciled when players change.
  const [slotAssignment, setSlotAssignment] = useState<Record<string, string> | null>(null)
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [dropTargetId, setDropTargetId] = useState<string | null>(null)
  const dragRef = useRef<{ id: string; pointerId: number; x: number; y: number; active: boolean } | null>(null)
  const suppressClickRef = useRef(false)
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

  // Formation slots keep their geometry; only which player occupies which slot can change.
  const slotPos = new Map<string, Pt>()
  const defaults: { id: string; slot: string }[] = []
  const addSide = (list: GamePlayer[], side: Side) => {
    formationPositions(list.length, side, solo).forEach((pos, i) => slotPos.set(side + ':' + i, pos))
    list.slice(0, 5).forEach((p, i) => defaults.push({ id: p.id, slot: side + ':' + i }))
  }
  addSide(home, 'home')
  addSide(away, 'away')
  const assignment = reconcileSlots(slotAssignment, defaults, new Set(slotPos.keys()))
  const byId = new Map(players.map((p) => [p.id, p]))
  const placed = defaults
    .map((d) => ({ player: byId.get(d.id)!, slot: assignment[d.id] ?? d.slot }))
    .sort((a, b) => defaults.findIndex((d) => d.slot === a.slot) - defaults.findIndex((d) => d.slot === b.slot))

  const swapPlayers = (a: string, b: string) => {
    if (a === b || !(a in assignment) || !(b in assignment)) return
    setSlotAssignment({ ...assignment, [a]: assignment[b], [b]: assignment[a] })
  }

  /** On-court node under the pointer, ignoring the dragged node itself. */
  const nodeAt = (x: number, y: number, selfId: string): string | null => {
    if (typeof document.elementFromPoint !== 'function') return null
    const self = document.querySelector<HTMLElement>('[data-court-player-id="' + CSS.escape(selfId) + '"]')
    const prev = self?.style.pointerEvents
    if (self) self.style.pointerEvents = 'none'
    let hit: Element | null = null
    try { hit = document.elementFromPoint(x, y) } finally { if (self) self.style.pointerEvents = prev ?? '' }
    const node = hit?.closest('[data-court-player-id]')
    const id = node?.getAttribute('data-court-player-id') ?? null
    return id && id !== selfId && id in assignment ? id : null
  }

  const endDrag = () => {
    dragRef.current = null
    setDraggingId(null)
    setDropTargetId(null)
  }

  const dragHandlersFor = (id: string): CourtDragHandlers => ({
    onPointerDown: (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return
      suppressClickRef.current = false
      dragRef.current = { id, pointerId: e.pointerId, x: e.clientX, y: e.clientY, active: false }
    },
    onPointerMove: (e) => {
      const d = dragRef.current
      if (!d || d.id !== id || d.pointerId !== e.pointerId) return
      if (!d.active) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_THRESHOLD) return
        d.active = true
        try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* not supported */ }
        setDraggingId(id)
      }
      setDropTargetId(nodeAt(e.clientX, e.clientY, id))
    },
    onPointerUp: (e) => {
      const d = dragRef.current
      if (!d || d.id !== id || d.pointerId !== e.pointerId) return
      if (d.active) {
        suppressClickRef.current = true
        const target = nodeAt(e.clientX, e.clientY, id)
        if (target) swapPlayers(id, target)
        try { e.currentTarget.releasePointerCapture(e.pointerId) } catch { /* not supported */ }
      }
      endDrag()
    },
    onPointerCancel: (e) => {
      const d = dragRef.current
      if (!d || d.id !== id || d.pointerId !== e.pointerId) return
      if (d.active) suppressClickRef.current = true
      endDrag()
    },
    onClick: () => {
      if (suppressClickRef.current) {
        suppressClickRef.current = false
        return
      }
      onSelectPlayer(id)
    },
  })

  const renderPlaced = () =>
    placed.map(({ player: p, slot }) => (
      <CourtNode
        key={p.id}
        avatarUrl={avatars.forPlayer(p)}
        player={p}
        pos={slotPos.get(slot)!}
        pts={boxes.get(p.id)?.pts ?? 0}
        selected={sheetOpen && p.id === activePlayerId}
        dragging={draggingId === p.id}
        dropTarget={dropTargetId === p.id}
        dragHandlers={dragHandlersFor(p.id)}
      />
    ))
  const overflow = [...home.slice(5).map((p) => ({ p, side: 'home' as Side })), ...away.slice(5).map((p) => ({ p, side: 'away' as Side }))]
  const benchCount = (s: Side) => players.filter((p) => p.side === s && !isOnCourt(p)).length

  return (
    <div className="space-y-2" data-testid="mini-court-lineup" data-solo={solo ? 'true' : 'false'}>
      <div
        className="court-card court-board relative mx-auto overflow-hidden rounded-2xl"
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
        {renderPlaced()}
      </div>
      {overflow.length > 0 && (
        <div className="flex flex-wrap gap-1.5" data-testid="court-overflow" aria-label="More players on court">
          {overflow.map(({ p, side }) => {
            const selected = sheetOpen && p.id === activePlayerId
            return (
              <button key={p.id} type="button" onClick={() => onSelectPlayer(p.id)} aria-pressed={selected} data-testid="court-player"
                aria-label={(p.guest_name ?? 'Player') + ', ' + (boxes.get(p.id)?.pts ?? 0) + ' pts'}
                className={'inline-flex min-h-11 items-center gap-2 rounded-full border py-1 pl-1 pr-3.5 text-xs font-black ' + (selected ? 'border-brand bg-brand-fill text-white' : 'border-line bg-surface')}>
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
