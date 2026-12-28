import { useEffect, useRef, useState, type ReactNode } from 'react'
import { SheetModal } from './SheetModal'
import { GameVerificationById } from './GameVerification'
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
  const [moreOpen, setMoreOpen] = useState(false)
  const [subOpen, setSubOpen] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [newName, setNewName] = useState('')
  const [switching, setSwitching] = useState(false)
  const closeRef = useRef<HTMLButtonElement>(null)
  const name = player.guest_name ?? 'Player'

  useEffect(() => {
    setMoreOpen(false)
    setSubOpen(false)
    setShowAll(false)
    setNewName('')
    setSwitching(false)
  }, [player.id])

  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true })
  }, [player.id])

  const box = boxScores(events, [player.id]).get(player.id)
  const summary: [string, number][] = [
    ['PTS', box?.pts ?? 0], ['FT', box?.ftm ?? 0], ['REB', box?.reb ?? 0], ['AST', box?.ast ?? 0], ['STL', box?.stl ?? 0],
    ['BLK', box?.blk ?? 0], ['TO', box?.tov ?? 0], ['PF', box?.pf ?? 0],
  ]
  const boxes = boxScores(events, players.map((p) => p.id))
  const sameSideBench = players.filter((p) => !isOnCourt(p) && p.side === player.side)
  const otherBench = players.filter((p) => !isOnCourt(p) && p.side !== player.side)
  const candidates = showAll ? [...sameSideBench, ...otherBench] : sameSideBench
  const hasMoreActions = isOnCourt(player) || Boolean(onSwitchSide && oppositeSideLabel)

  async function pick(inId: string) {
    setSubOpen(false)
    setMoreOpen(false)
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
    <SheetModal
      open
      onClose={onClose}
      onEscape={() => {
        if (subOpen) { setSubOpen(false); return true }
        if (moreOpen) { setMoreOpen(false); return true }
      }}
      ariaLabel={'Adjust stats for ' + name}
      rootTestId="player-sheet-root"
      backdropTestId="player-sheet-backdrop"
      backdropLabel="Close player sheet"
      testId="player-sheet"
      containerClassName="flex items-end justify-center"
      panelClassName="max-h-[90dvh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-b-0 border-[var(--card-line)] bg-surface px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-2 shadow-[0_-12px_32px_rgba(0,0,0,0.22)]"
    >
      <div aria-hidden className="mx-auto mb-1.5 h-1 w-9 rounded-full bg-line" />
      <div className="flex items-center gap-2.5">
        <PlayerAvatar player={player} size="h-10 w-10" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-black leading-tight" data-testid="sheet-player-name">
            {name}{positionPill(player.jersey_number) && <span className="ml-1.5 inline-flex rounded-md bg-brand-soft px-1.5 py-0.5 align-middle text-[10px] font-black text-brand" data-testid="sheet-position">{positionPill(player.jersey_number)}</span>}
          </p>
          <span className="mt-0.5 inline-block rounded-full bg-brand-soft px-2 py-px text-[10px] font-bold uppercase tracking-wide text-brand">{sideLabel}</span>{' '}
          <GameVerificationById gameId={player.game_id} />
        </div>
        <button ref={closeRef} type="button" aria-label="Close player sheet" onClick={onClose}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-2 text-sm font-black">✕</button>
      </div>

      <div className="mt-2 overflow-hidden rounded-xl bg-surface-2" data-testid="sheet-summary">
        <dl className="grid grid-cols-8 gap-1 px-1 py-1.5 text-center">
          {summary.map(([k, v]) => (
            <div key={k}>
              <dt className="text-[10px] font-bold uppercase text-muted">{k}</dt>
              <dd className={'text-sm font-black tabular-nums ' + (k === 'PTS' && v > 0 ? 'text-brand' : '')} data-testid={'sheet-' + k.toLowerCase()}>{v}</dd>
            </div>
          ))}
        </dl>
        <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-0.5 border-t border-line/70 px-2 py-1 text-[10px] font-bold tabular-nums text-muted" data-testid="sheet-splits-bar">
          <span>FG <strong className="text-fg">{box?.fgm ?? 0}/{box?.fga ?? 0}</strong></span>
          <span>3PT <strong className="text-fg">{box?.tpm ?? 0}/{box?.tpa ?? 0}</strong></span>
          <span>FT <strong className="text-fg">{box?.ftm ?? 0}/{box?.fta ?? 0}</strong></span>
          <span>OR <strong className="text-fg">{box?.reb_off ?? 0}</strong> · DF <strong className="text-fg">{box?.reb_def ?? 0}</strong></span>
        </div>
      </div>

      <div className="mt-2.5 space-y-2">
        {feedback}
        {correcting && isRecordKeeper ? correctPad : statPad}

        {/* Progressive disclosure: Sub out & Switch team live under More */}
        {(hasMoreActions || canCorrect) && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5" data-testid="sheet-utility-row">
            {hasMoreActions ? (
              <button
                type="button"
                aria-expanded={moreOpen}
                data-testid="sheet-more-toggle"
                onClick={() => {
                  setMoreOpen((v) => {
                    if (v) setSubOpen(false)
                    return !v
                  })
                }}
                className={'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition-colors ' + (moreOpen ? 'chip-filter-active' : 'border-line bg-surface text-fg')}
              >
                <span>More</span>
                <span aria-hidden>{moreOpen ? '▴' : '▾'}</span>
              </button>
            ) : <span />}
            {canCorrect && (
              <button type="button" aria-pressed={correcting} data-testid="correct-toggle" onClick={onToggleCorrecting}
                className={'min-h-11 shrink-0 rounded-full border px-3.5 text-xs font-bold ' + (correcting ? 'border-warn bg-warn text-bg' : 'border-line bg-surface')}>
                {correcting ? 'Done correcting' : 'Correct (−)'}
              </button>
            )}
          </div>
        )}

        {moreOpen && hasMoreActions && (
          <div className="space-y-2 rounded-xl border border-line bg-bg p-2.5" data-testid="sheet-more-panel">
            <div className="flex flex-wrap gap-2">
              {isOnCourt(player) && (
                <button
                  type="button"
                  aria-label={'Substitute ' + name}
                  aria-expanded={subOpen}
                  onClick={() => setSubOpen((v) => !v)}
                  className={'min-h-11 flex-1 rounded-full border px-3 text-xs font-bold ' + (subOpen ? 'border-fg bg-fg text-bg' : 'border-line bg-surface')}
                >
                  ⇄ Sub out
                </button>
              )}
              {onSwitchSide && oppositeSideLabel && (
                <button
                  type="button"
                  data-testid="switch-team"
                  disabled={switching}
                  onClick={() => void switchSide()}
                  aria-label={'Switch ' + name + ' to ' + oppositeSideLabel}
                  className="inline-flex min-h-11 flex-1 min-w-0 items-center justify-center gap-1.5 rounded-full border border-brand/50 bg-brand-soft px-3 text-xs font-bold text-brand transition-transform active:scale-[0.98] disabled:opacity-50"
                >
                  <span aria-hidden className="text-xs leading-none">⇄</span>
                  <span className="min-w-0 truncate">{switching ? 'Switching…' : 'Switch to ' + oppositeSideLabel}</span>
                </button>
              )}
            </div>

            {subOpen && (
              <div role="dialog" aria-label={'Sub out ' + name} data-testid="sub-dropdown" className="rounded-xl border border-fg/30 bg-surface">
                <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
                  <span className="truncate text-sm font-black">Sub out {name}</span>
                  <button type="button" className="min-h-11 px-2 text-xs font-bold text-muted underline" onClick={() => setSubOpen(false)}>Close</button>
                </div>
                <ul className="max-h-52 overflow-y-auto" aria-label="Available substitutes">
                  {candidates.map((p) => {
                    const b = boxes.get(p.id)
                    return (
                      <li key={p.id}>
                        <button type="button" onClick={() => void pick(p.id)} className="flex min-h-12 w-full items-center gap-3 px-3 py-1.5 text-left hover:bg-surface-2">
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
          </div>
        )}

        {/* Undo is NEVER hidden behind a second tap */}
        <div className="flex items-center gap-2 pt-0.5" data-testid="sheet-action-row">
          {undo}
          <button type="button" onClick={onClose} className="btn min-h-11 shrink-0 px-5 text-xs font-black">Done</button>
        </div>
      </div>
    </SheetModal>
  )
}
