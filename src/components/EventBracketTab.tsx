import { useMemo, useState } from 'react'
import { GameVerificationById } from './GameVerification'
import { useNavigate } from 'react-router-dom'
import {
  BRACKET_ROUNDS,
  formatBracketScoreLine,
  formatBracketStatusLabel,
  isBracketLockedForSwap,
  ROUND_LABELS,
  ROUND_SHORT_LABELS,
  sortBracketMatches,
  type R16SlotRef,
} from '../lib/bracket'
import {
  generateEventBracketLocal,
  launchBracketMatchGameLocal,
  markBracketMatchForfeitLocal,
  swapBracketR16SlotsLocal,
  updateBracketTipoffLocal,
} from '../db/dexie'
import type { BracketMatch, BracketRound, GoodstatEvent } from '../lib/types'

interface Props {
  event: GoodstatEvent
  matches: readonly BracketMatch[]
  paidTeamCount?: number
  canManageBracket: boolean
  canOfficialize: boolean
  actorUserId: string
}

export function EventBracketTab({
  event,
  matches,
  paidTeamCount,
  canManageBracket,
  canOfficialize,
  actorUserId,
}: Props) {
  const navigate = useNavigate()
  const [activeRound, setActiveRound] = useState<BracketRound>('r16')
  const [randomize, setRandomize] = useState(false)
  const [swapMode, setSwapMode] = useState(false)
  const [swapFirst, setSwapFirst] = useState<R16SlotRef | null>(null)
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null)
  const [forfeitConfirm, setForfeitConfirm] = useState<'a' | 'b' | null>(null)
  const [tipoffInput, setTipoffInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const sorted = useMemo(() => sortBracketMatches(matches), [matches])
  const locked = useMemo(() => isBracketLockedForSwap(sorted), [sorted])
  const selectedMatch = useMemo(
    () => sorted.find((m) => m.id === selectedMatchId) ?? null,
    [sorted, selectedMatchId],
  )
  const roundMatches = useMemo(
    () => sorted.filter((m) => m.round === activeRound),
    [sorted, activeRound],
  )
  const champion = useMemo(() => {
    const fin = sorted.find((m) => m.round === 'f')
    return fin && (fin.status === 'final' || fin.status === 'forfeit') ? fin.winner_name : null
  }, [sorted])

  async function handleGenerate() {
    setError(null)
    setBusy(true)
    try {
      await generateEventBracketLocal({ eventId: event.id, randomize, actorUserId })
      setSwapMode(false)
      setSwapFirst(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not generate bracket.')
    } finally {
      setBusy(false)
    }
  }

  async function handleSlotTap(matchIndex: number, side: 'a' | 'b') {
    if (!swapMode || locked) return
    if (!swapFirst) {
      setSwapFirst({ matchIndex, side })
      return
    }
    if (swapFirst.matchIndex === matchIndex && swapFirst.side === side) {
      setSwapFirst(null)
      return
    }
    setError(null)
    setBusy(true)
    try {
      await swapBracketR16SlotsLocal(event.id, swapFirst, { matchIndex, side }, { userId: actorUserId })
      setSwapFirst(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not swap slots.')
    } finally {
      setBusy(false)
    }
  }

  function openMatchSheet(match: BracketMatch) {
    setSelectedMatchId(match.id)
    setTipoffInput(match.tipoff_slot ?? '')
    setForfeitConfirm(null)
    setError(null)
  }

  async function handleLaunchGame(match: BracketMatch) {
    setError(null)
    setBusy(true)
    try {
      const gameId = await launchBracketMatchGameLocal({
        matchId: match.id,
        actorUserId,
        courtName: event.court_name,
        eventTitle: event.title,
      })
      setSelectedMatchId(null)
      navigate('/games/' + gameId)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open Quick-Log game.')
    } finally {
      setBusy(false)
    }
  }

  async function handleSaveTipoff(match: BracketMatch) {
    setBusy(true)
    try {
      await updateBracketTipoffLocal(match.id, tipoffInput)
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirmForfeit(match: BracketMatch, forfeitedSide: 'a' | 'b') {
    setError(null)
    setBusy(true)
    try {
      await markBracketMatchForfeitLocal({ matchId: match.id, forfeitedSide, actorUserId })
      setForfeitConfirm(null)
      setSelectedMatchId(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not record forfeit.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4" data-testid="event-bracket-tab">
      {champion && (
        <div className="card-hero flex items-center justify-between gap-3">
          <div>
            <span className="overline">Tournament Champion</span>
            <p className="type-title mt-0.5 text-fg">{champion}</p>
          </div>
          <span className="rounded-full bg-brand-fill px-3 py-1 text-xs font-extrabold text-white">
            16-Team Winner
          </span>
        </div>
      )}

      {canManageBracket && (
        <div className="card space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="type-section text-fg">16-Team Knockout Bracket</h2>
              <p className="type-meta text-muted">
                {actorUserId === event.host_user_id && paidTeamCount != null ? paidTeamCount + '/16 paid teams · ' : ''}15 games (R16 → QF → SF → Final)
              </p>
            </div>
            <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line bg-surface-2 px-3 text-xs font-bold text-fg">
              <input
                type="checkbox"
                checked={randomize}
                onChange={(e) => setRandomize(e.target.checked)}
                disabled={locked || busy}
                className="h-4 w-4 accent-[#E63D3A]"
              />
              Randomize
            </label>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="generate-bracket-btn"
              disabled={locked || busy}
              onClick={handleGenerate}
              className="btn-primary min-h-11 flex-1 px-4 text-xs"
            >
              {sorted.length === 15 ? 'Regenerate Bracket' : 'Generate Bracket'}
            </button>
            {sorted.length === 15 && !locked && (
              <button
                type="button"
                data-testid="toggle-swap-slots-btn"
                onClick={() => {
                  setSwapMode((v) => !v)
                  setSwapFirst(null)
                  setActiveRound('r16')
                }}
                className={
                  'min-h-11 rounded-full border px-4 text-xs font-extrabold transition-colors ' +
                  (swapMode
                    ? 'chip-filter-active border-brand text-brand'
                    : 'border-line bg-surface text-fg hover:bg-surface-2')
                }
              >
                {swapMode ? 'Done Swapping' : 'Swap R16 Slots'}
              </button>
            )}
          </div>

          {locked && (
            <p className="text-xs text-muted">
              Seeding and slot swaps are locked because the first game has tipped off.
            </p>
          )}
          {swapMode && !locked && (
            <p className="text-xs font-semibold text-brand">
              {swapFirst
                ? 'Tap a second Round of 16 team slot to complete the swap.'
                : 'Tap any Round of 16 team slot, then tap another slot to swap them.'}
            </p>
          )}
          {error && <p className="text-xs font-semibold text-danger">{error}</p>}
        </div>
      )}

      {sorted.length === 0 ? (
        <div className="card py-8 text-center">
          <p className="type-section text-fg">Bracket not generated yet</p>
          <p className="mt-1 text-xs text-muted">
            {canManageBracket
              ? 'Tap Generate Bracket above to seed teams by payment order (1 vs 16, 2 vs 15, ...).'
              : 'The organizer will publish the 16-team bracket before tip-off.'}
          </p>
        </div>
      ) : (
        <>
          <div
            role="tablist"
            aria-label="Bracket rounds"
            className="grid grid-cols-4 gap-1 rounded-2xl border border-line bg-surface-2 p-1"
          >
            {BRACKET_ROUNDS.map((r) => (
              <button
                key={r}
                type="button"
                role="tab"
                data-testid={'bracket-round-' + r}
                aria-selected={activeRound === r}
                onClick={() => setActiveRound(r)}
                className={
                  'min-h-11 rounded-xl px-2 text-xs font-extrabold transition-colors ' +
                  (activeRound === r ? 'bg-brand-fill text-white shadow-sm' : 'text-muted hover:text-fg')
                }
              >
                {ROUND_SHORT_LABELS[r]}
              </button>
            ))}
          </div>

          <div className="space-y-3">
            <h3 className="type-section text-fg">{ROUND_LABELS[activeRound]}</h3>
            {roundMatches.map((m) => {
              const statusTone =
                m.status === 'live'
                  ? 'bg-brand-fill text-white'
                  : m.status === 'forfeit'
                    ? 'bg-danger/15 text-danger'
                    : m.status === 'final'
                      ? 'bg-ok/15 text-ok'
                      : 'bg-surface-2 text-muted'
              const isSwapA = swapFirst?.matchIndex === m.match_index && swapFirst.side === 'a'
              const isSwapB = swapFirst?.matchIndex === m.match_index && swapFirst.side === 'b'

              return (
                <div
                  key={m.id}
                  data-testid={'bracket-match-' + m.round + '-' + m.match_index}
                  className="card space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-muted">
                      {ROUND_SHORT_LABELS[m.round]} · Game {m.match_index + 1}
                      {m.tipoff_slot ? ' · ' + m.tipoff_slot : ''}
                    </span>
                    <span className={'rounded-full px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider ' + statusTone}>
                      {formatBracketStatusLabel(m.status)}
                    </span>
                  </div>

                  {swapMode && m.round === 'r16' && !locked ? (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => handleSlotTap(m.match_index, 'a')}
                        className={
                          'min-h-11 rounded-xl border px-3 py-2 text-left text-xs font-bold ' +
                          (isSwapA ? 'border-brand bg-brand/10 text-brand' : 'border-line bg-surface-2 text-fg')
                        }
                      >
                        {m.team_a_seed ? '#' + m.team_a_seed + ' ' : ''}{m.team_a_name ?? 'TBD'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSlotTap(m.match_index, 'b')}
                        className={
                          'min-h-11 rounded-xl border px-3 py-2 text-left text-xs font-bold ' +
                          (isSwapB ? 'border-brand bg-brand/10 text-brand' : 'border-line bg-surface-2 text-fg')
                        }
                      >
                        {m.team_b_seed ? '#' + m.team_b_seed + ' ' : ''}{m.team_b_name ?? 'TBD'}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => openMatchSheet(m)}
                      className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border border-line bg-surface-2/50 px-3 py-2.5 text-left hover:bg-surface-2"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className={'truncate text-sm font-extrabold ' + (m.winner_side === 'a' ? 'text-fg' : 'text-muted')}>
                          {m.team_a_seed ? '#' + m.team_a_seed + ' ' : ''}{m.team_a_name ?? 'TBD'}
                          {m.winner_side === 'a' && m.status === 'forfeit' ? ' · W (FF)' : ''}
                        </p>
                        <p className={'truncate text-sm font-extrabold ' + (m.winner_side === 'b' ? 'text-fg' : 'text-muted')}>
                          {m.team_b_seed ? '#' + m.team_b_seed + ' ' : ''}{m.team_b_name ?? 'TBD'}
                          {m.winner_side === 'b' && m.status === 'forfeit' ? ' · W (FF)' : ''}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="font-mono text-sm font-black tabular-nums text-fg">
                          {formatBracketScoreLine(m)}
                        </p>
                        <p className="text-[11px] font-semibold text-muted">Details</p>
                      </div>
                    </button>
                  )}
                  {m.linked_game_id && <div><GameVerificationById gameId={m.linked_game_id} /></div>}
                </div>
              )
            })}
          </div>
        </>
      )}

      {/* Bracket Match Detail Sheet */}
      {selectedMatch && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-3 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-label="Bracket match details"
        >
          <div className="w-full max-w-md space-y-4 rounded-3xl border border-line bg-surface p-5 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span className="overline">
                  {ROUND_LABELS[selectedMatch.round]} · Game {selectedMatch.match_index + 1}
                </span>
                <h3 className="type-section mt-0.5 text-fg">
                  {selectedMatch.team_a_name ?? 'TBD'} vs {selectedMatch.team_b_name ?? 'TBD'}
                </h3>
                <p className="mt-0.5 text-xs text-muted">
                  Status: {formatBracketStatusLabel(selectedMatch.status)} · Score: {formatBracketScoreLine(selectedMatch)}
                </p>
                {selectedMatch.linked_game_id && <GameVerificationById gameId={selectedMatch.linked_game_id} className="mt-1" />}
              </div>
              <button
                type="button"
                onClick={() => { setSelectedMatchId(null); setForfeitConfirm(null) }}
                aria-label="Close match details"
                className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-surface-2 text-sm font-bold text-fg"
              >
                ✕
              </button>
            </div>

            {canManageBracket && (
              <div className="flex items-end gap-2">
                <label className="block flex-1 text-xs font-semibold text-muted">
                  Tip-off slot
                  <input
                    className="input mt-1 min-h-11 text-sm"
                    value={tipoffInput}
                    onChange={(e) => setTipoffInput(e.target.value)}
                    placeholder="e.g. 10:30 AM · Court A"
                  />
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleSaveTipoff(selectedMatch)}
                  className="btn-secondary min-h-11 px-4 text-xs"
                >
                  Save
                </button>
              </div>
            )}

            {canOfficialize && (
              <div className="space-y-2.5">
                {selectedMatch.status !== 'forfeit' && (
                  <button
                    type="button"
                    data-testid="launch-bracket-game-btn"
                    disabled={busy}
                    onClick={() => handleLaunchGame(selectedMatch)}
                    className="btn-primary min-h-11 w-full text-xs"
                  >
                    {selectedMatch.linked_game_id ? 'Open Linked Quick-Log Game' : 'Start Quick-Log Game'}
                  </button>
                )}

                {selectedMatch.status !== 'final' && selectedMatch.status !== 'forfeit' && (
                  <div className="rounded-2xl border border-line bg-surface-2/60 p-3 space-y-2">
                    <p className="text-xs font-extrabold text-fg">Mark Forfeit (Walkover)</p>
                    <p className="text-[11px] text-muted">
                      Advances the opposing team as Final (FF) 20–0 without writing any player stats to career averages or leaderboards.
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        data-testid="forfeit-team-a-btn"
                        onClick={() => setForfeitConfirm('a')}
                        className={
                          'min-h-11 rounded-xl border px-3 text-xs font-bold ' +
                          (forfeitConfirm === 'a' ? 'border-danger bg-danger/15 text-danger' : 'border-line bg-surface text-fg')
                        }
                      >
                        {selectedMatch.team_a_name ?? 'Team A'} Forfeits
                      </button>
                      <button
                        type="button"
                        data-testid="forfeit-team-b-btn"
                        onClick={() => setForfeitConfirm('b')}
                        className={
                          'min-h-11 rounded-xl border px-3 text-xs font-bold ' +
                          (forfeitConfirm === 'b' ? 'border-danger bg-danger/15 text-danger' : 'border-line bg-surface text-fg')
                        }
                      >
                        {selectedMatch.team_b_name ?? 'Team B'} Forfeits
                      </button>
                    </div>
                    {forfeitConfirm && (
                      <button
                        type="button"
                        data-testid="confirm-forfeit-btn"
                        disabled={busy}
                        onClick={() => handleConfirmForfeit(selectedMatch, forfeitConfirm)}
                        className="min-h-11 w-full rounded-full bg-danger px-4 text-xs font-extrabold text-white"
                      >
                        Confirm Walkover ({forfeitConfirm === 'a' ? (selectedMatch.team_b_name ?? 'Team B') : (selectedMatch.team_a_name ?? 'Team A')} wins 20–0 FF)
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {error && <p className="text-xs font-semibold text-danger">{error}</p>}
          </div>
        </div>
      )}
    </div>
  )
}
