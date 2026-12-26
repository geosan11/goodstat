import { useEffect, useRef, useState } from 'react'
import { initials, isOnCourt } from '../lib/roster'
import { useProfileAvatars } from './PlayerAvatar'
import { positionPill } from '../lib/gamePosition'
import { boxScores } from '../lib/stats'
import type { GameEvent, GamePlayer, Side } from '../lib/types'

export function PlayerAvatar({ player, size = 'h-11 w-11' }: { player: Pick<GamePlayer, 'guest_name' | 'avatar_url'> & { user_id?: string | null }; size?: string }) {
  const avatars = useProfileAvatars()
  const url = avatars.forPlayer(player)
  if (url) {
    return <img src={url} alt="" data-testid="player-avatar-img" className={size + ' shrink-0 rounded-full object-cover'} />
  }
  return (
    <span aria-hidden data-testid="player-avatar-initials" className={size + ' flex shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-black text-brand'}>
      {initials(player.guest_name)}
    </span>
  )
}

interface LineupBarProps {
  players: GamePlayer[]
  events: GameEvent[]
  activePlayerId: string | null
  homeLabel: string
  awayLabel: string
  onSelectPlayer: (id: string) => void
  onSubstitute: (outId: string, inId: string) => Promise<void> | void
  onAddBenchPlayer: (name: string, side: Side) => Promise<GamePlayer | void> | void
}

/**
 * On-court lineup with progressive-disclosure substitutions: tapping a player's
 * avatar opens a scrollable list of bench players; the bench is never shown otherwise.
 */
export function LineupBar({ players, events, activePlayerId, homeLabel, awayLabel, onSelectPlayer, onSubstitute, onAddBenchPlayer }: LineupBarProps) {
  const [subForId, setSubForId] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [newName, setNewName] = useState('')
  const panelRef = useRef<HTMLDivElement>(null)

  const subFor = players.find((p) => p.id === subForId) ?? null

  useEffect(() => {
    if (!subForId) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSubForId(null) }
    const onDown = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null
      if (!t) return
      if (panelRef.current?.contains(t)) return
      if (t.closest('[data-sub-trigger="' + subForId + '"]')) return
      setSubForId(null)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [subForId])

  if (players.length === 0) return null

  const boxes = boxScores(events, players.map((p) => p.id))
  const onCourt = players.filter(isOnCourt)
  const sides: Side[] = ['home', 'away']
  const sideLabel = (s: Side) => (s === 'home' ? homeLabel : awayLabel)

  const sameSideBench = subFor ? players.filter((p) => !isOnCourt(p) && p.side === subFor.side) : []
  const otherBench = subFor ? players.filter((p) => !isOnCourt(p) && p.side !== subFor.side) : []
  const candidates = showAll ? [...sameSideBench, ...otherBench] : sameSideBench

  function openSubs(id: string) {
    setShowAll(false)
    setNewName('')
    setSubForId((cur) => (cur === id ? null : id))
  }

  async function pick(inId: string) {
    if (!subFor) return
    const outId = subFor.id
    setSubForId(null)
    await onSubstitute(outId, inId)
  }

  async function addBench() {
    if (!subFor) return
    const name = newName.trim()
    if (!name) return
    setNewName('')
    const added = await onAddBenchPlayer(name, subFor.side)
    if (added) await pick(added.id)
  }

  return (
    <div className="space-y-2" data-testid="lineup-bar" aria-label="Select player">
      {sides.map((side) => {
        const list = onCourt.filter((p) => p.side === side)
        if (list.length === 0 && !players.some((p) => p.side === side)) return null
        return (
          <div key={side} role="group" aria-label={sideLabel(side) + ' on court'}>
            <div className="mb-1 flex items-center justify-between text-[10px] font-black uppercase tracking-wide text-muted">
              <span className="truncate">{sideLabel(side)}</span>
              <span>{list.length} on court{players.filter((p) => p.side === side && !isOnCourt(p)).length > 0 ? ' · ' + players.filter((p) => p.side === side && !isOnCourt(p)).length + ' bench' : ''}</span>
            </div>
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
              {list.map((p) => {
                const selected = p.id === activePlayerId
                const name = p.guest_name ?? 'Player'
                return (
                  <div key={p.id}
                    className={'flex shrink-0 items-center rounded-xl border ' + (selected ? 'border-fg bg-fg text-bg' : 'border-line bg-surface text-fg')}>
                    <button
                      type="button"
                      data-sub-trigger={p.id}
                      aria-label={'Substitute ' + name}
                      aria-expanded={subForId === p.id}
                      onClick={() => openSubs(p.id)}
                      className="relative flex h-12 w-12 items-center justify-center rounded-l-xl"
                    >
                      <PlayerAvatar player={p} size="h-9 w-9" />
                      <span aria-hidden className="absolute -bottom-0 right-0 rounded-full bg-bg px-0.5 text-[10px] font-black leading-none text-fg ring-1 ring-line">⇄</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectPlayer(p.id)}
                      aria-pressed={selected}
                      className="min-h-12 whitespace-nowrap rounded-r-xl pl-1 pr-3 text-sm font-bold"
                    >
                      {positionPill(p.jersey_number) ? positionPill(p.jersey_number) + ' · ' : ''}{name}
                    </button>
                  </div>
                )
              })}
              {list.length === 0 && <span className="py-2 text-xs text-muted">No one on court</span>}
            </div>
          </div>
        )
      })}

      {subFor && (
        <div ref={panelRef} role="dialog" aria-label={'Sub out ' + (subFor.guest_name ?? 'Player')} data-testid="sub-dropdown"
          className="rounded-xl border border-fg/30 bg-bg shadow-lg">
          <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
            <span className="truncate text-sm font-black">Sub out {subFor.guest_name ?? 'Player'}</span>
            <button type="button" className="min-h-11 px-2 text-xs font-bold text-muted underline" onClick={() => setSubForId(null)}>Close</button>
          </div>
          <ul className="max-h-60 overflow-y-auto" aria-label="Available substitutes">
            {candidates.map((p) => {
              const b = boxes.get(p.id)
              return (
                <li key={p.id}>
                  <button type="button" onClick={() => void pick(p.id)}
                    className="flex min-h-12 w-full items-center gap-3 px-3 py-1.5 text-left hover:bg-surface">
                    <PlayerAvatar player={p} size="h-9 w-9" />
                    <span className="min-w-0 flex-1 truncate text-sm font-bold">
                      {p.guest_name ?? 'Player'}
                      {p.side !== subFor.side && <span className="ml-1 text-[10px] uppercase text-muted">{sideLabel(p.side)}</span>}
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted">{b?.pts ?? 0} pts · {b?.pf ?? 0} PF</span>
                  </button>
                </li>
              )
            })}
            {candidates.length === 0 && (
              <li className="px-3 py-2 text-xs text-muted">
                No bench players on this side yet.{otherBench.length > 0 && !showAll ? ' Show players from the other side, or add one below.' : ' Add one below.'}
              </li>
            )}
          </ul>
          {otherBench.length > 0 && (
            <button type="button" className="min-h-11 w-full border-t border-line px-3 text-left text-xs font-bold underline"
              onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Show only ' + sideLabel(subFor.side) + ' bench' : 'Show bench from both sides (' + otherBench.length + ')'}
            </button>
          )}
          <div className="flex gap-2 border-t border-line p-2">
            <input className="input mt-0 min-h-11 flex-1 py-2 text-sm" placeholder="+ Add bench player" aria-label="New bench player name"
              value={newName} onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void addBench() } }} />
            <button type="button" className="btn-ghost min-h-11 px-3 text-xs font-bold" onClick={() => void addBench()}>Sub in</button>
          </div>
        </div>
      )}
    </div>
  )
}
