import { useEffect, useRef, useState, type ReactNode } from 'react'
import { isOnCourt } from '../lib/roster'
import { boxScores } from '../lib/stats'
import { PlayerAvatar } from './LineupBar'
import { positionPill } from '../lib/gamePosition'
import type { GameEvent, GamePlayer, Side } from '../lib/types'

interface PlayerStatSheetProps {
  player: GamePlayer
  players: GamePlayer[]
  events: GameEvent[]
  sideLabel: string
  isRecordKeeper: boolean
  canCorrect: boolean
  correcting: boolean
  onToggleCorrecting: () => void
  correctPad: ReactNode
  statPad: ReactNode
  feedback: ReactNode
  undo: ReactNode
  onClose: () => void
  onSubstitute: (outId: string, inId: string) => Promise<void> | void
  onAddBenchPlayer: (name: string, side: Side) => Promise<GamePlayer | void> | void
  /** Label of the opposite team; when set (and onSwitchSide given) the switch-team button shows. */
  oppositeSideLabel?: string
  onSwitchSide?: (playerId: string) => Promise<void> | void
}

/** Slide-up bottom sheet with everything to adjust for the tapped court player. */
export function PlayerStatSheet({
  player, players, events, sideLabel, isRecordKeeper, canCorrect, correcting, onToggleCorrecting,
  correctPad, statPad, feedback, undo, onClose, onSubstitute, onAddBenchPlayer,
  oppositeSideLabel, onSwitchSide,
}: PlayerStatSheetProps) {
  const [subOpen, setSubOpen] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [newName, setNewName] = useState('')
  const [switching, setSwitching] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  const name = player.guest_name ?? 'Player'

  useEffect(() => { setSubOpen(false); setShowAll(false); setNewName(''); setSwitching(false) }, [player.id])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (subOpen) setSubOpen(false)
      else onClose()
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeRef.current?.focus({ preventScroll: true })
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [onClose, subOpen])

  const box = boxScores(events, [player.id]).get(player.id)
  const summary: [string, number][] = [
    ['PTS', box?.pts ?? 0], ['FT', box?.ftm ?? 0], ['REB', box?.reb ?? 0], ['AST', box?.ast ?? 0], ['STL', box?.stl ?? 0],
    ['BLK', box?.blk ?? 0], ['TO', box?.tov ?? 0], ['PF', box?.pf ?? 0],
  ]
  const boxes = boxScores(events, players.map((p) => p.id))
  const sameSideBench = players.filter((p) => !isOnCourt(p) && p.side === player.side)
  const otherBench = players.filter((p) => !isOnCourt(p) && p.side !== player.side)
  const candidates = showAll ? [...sameSideBench, ...otherBench] : sameSideBench

  async function pick(inId: string) {
    setSubOpen(false)
    await onSubstitute(player.id, inId)
  }
  async function switchSide() {
    if (!onSwitchSide || switching) return
    setSwitching(true)
    try { await onSwitchSide(player.id) } finally { setSwitching(false) }
  }
  async function addBench() {
    const n = newName.trim()
    if (!n) return
    setNewName('')
    const added = await onAddBenchPlayer(n, player.side)
    if (added) await pick(added.id)
  }

  return (
    <div className="fixed inset-0 z-50" data-testid="player-sheet-root">
      <button type="button" aria-label="Close player sheet" data-testid="player-sheet-backdrop"
        className="sheet-backdrop absolute inset-0 h-full w-full bg-black/45" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={'Adjust stats for ' + name}
        data-testid="player-sheet"
        className="sheet-panel absolute inset-x-0 bottom-0 mx-auto max-h-[88dvh] w-full max-w-xl overflow-y-auto rounded-t-3xl border border-b-0 border-[var(--card-line)] bg-surface px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-2.5 shadow-[0_-12px_32px_rgba(0,0,0,0.22)]"
      >
        <div aria-hidden className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-line" />
        <div className="flex items-center gap-3">
          <PlayerAvatar player={player} size="h-12 w-12" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-black leading-tight" data-testid="sheet-player-name">
              {name}{positionPill(player.jersey_number) && <span className="ml-2 inline-flex rounded-md bg-brand-soft px-1.5 py-0.5 align-middle text-[11px] font-black text-brand" data-testid="sheet-position">{positionPill(player.jersey_number)}</span>}
            </p>
            <span className="mt-0.5 inline-block rounded-full bg-brand-soft px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-brand">{sideLabel}</span>
          </div>
          {isOnCourt(player) && (
            <button type="button" aria-label={'Substitute ' + name} aria-expanded={subOpen}
              onClick={() => setSubOpen((v) => !v)}
              className={'min-h-11 shrink-0 rounded-full border px-3 text-xs font-black ' + (subOpen ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}>
              ⇄ Sub out
            </button>
          )}
          <button ref={closeRef} type="button" aria-label="Close player sheet" onClick={onClose}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-2 text-lg font-black">✕</button>
        </div>

        <dl className="mt-3 grid grid-cols-8 gap-1 rounded-xl bg-surface-2 px-1.5 py-2.5 text-center" data-testid="sheet-summary">
          {summary.map(([k, v]) => (
            <div key={k}>
              <dt className="text-[10px] font-black uppercase text-muted">{k}</dt>
              <dd className={'text-base font-black tabular-nums ' + (k === 'PTS' && v > 0 ? 'text-brand' : '')} data-testid={'sheet-' + k.toLowerCase()}>{v}</dd>
            </div>
          ))}
        </dl>

        {subOpen && (
          <div role="dialog" aria-label={'Sub out ' + name} data-testid="sub-dropdown" className="mt-3 rounded-xl border border-fg/30 bg-bg">
            <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
              <span className="truncate text-sm font-black">Sub out {name}</span>
              <button type="button" className="min-h-11 px-2 text-xs font-bold text-muted underline" onClick={() => setSubOpen(false)}>Close</button>
            </div>
            <ul className="max-h-52 overflow-y-auto" aria-label="Available substitutes">
              {candidates.map((p) => {
                const b = boxes.get(p.id)
                return (
                  <li key={p.id}>
                    <button type="button" onClick={() => void pick(p.id)} className="flex min-h-12 w-full items-center gap-3 px-3 py-1.5 text-left hover:bg-surface">
                      <PlayerAvatar player={p} size="h-9 w-9" />
                      <span className="min-w-0 flex-1 truncate text-sm font-bold">{p.guest_name ?? 'Player'}</span>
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
              <button type="button" className="min-h-11 w-full border-t border-line px-3 text-left text-xs font-bold underline" onClick={() => setShowAll((v) => !v)}>
                {showAll ? 'Show only this side’s bench' : 'Show bench from both sides (' + otherBench.length + ')'}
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

        {onSwitchSide && oppositeSideLabel && (
          <button type="button" data-testid="switch-team" disabled={switching} onClick={() => void switchSide()}
            aria-label={'Switch ' + name + ' to ' + oppositeSideLabel}
            className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 border-brand bg-brand-soft px-4 py-2 text-sm font-black text-brand shadow-sm transition-transform active:scale-[0.98] disabled:opacity-50">
            <span aria-hidden className="text-base leading-none">⇄</span>
            <span className="min-w-0 truncate">{switching ? 'Switching…' : 'Switch to ' + oppositeSideLabel}</span>
          </button>
        )}

        <div className="mt-3 space-y-2">
          {canCorrect && (
            <div className="flex justify-end">
              <button type="button" aria-pressed={correcting} data-testid="correct-toggle" onClick={onToggleCorrecting}
                className={'min-h-11 rounded-full border px-3 text-xs font-black ' + (correcting ? 'border-warn bg-warn text-bg' : 'border-line bg-surface')}>
                {correcting ? 'Done correcting' : 'Correct (−)'}
              </button>
            </div>
          )}
          {feedback}
          {correcting && isRecordKeeper ? correctPad : statPad}
          {undo}
          <button type="button" onClick={onClose} className="btn min-h-12 w-full text-sm font-black">Done</button>
        </div>
      </div>
    </div>
  )
}
