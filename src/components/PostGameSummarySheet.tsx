import { SheetModal } from './SheetModal'
import { GameVerificationLabel } from './GameVerification'
import { formatPct } from '../lib/stats'
import type { PostGameHighlights } from '../lib/postGameHighlights'
import type { Game, GamePlayer } from '../lib/types'

interface PostGameSummarySheetProps {
  game?: Game
  open: boolean
  onClose: () => void
  highlights: PostGameHighlights | null
  homeLabel: string
  awayLabel: string
  homeScore: number
  awayScore: number
  onShareCard: (playerId: string) => void
  onSendClaimLink?: (player: GamePlayer) => void
}

/** Compact post-game celebration & 1-tap Share Card / Claim Link handoff sheet. */
export function PostGameSummarySheet({
  game,
  open,
  onClose,
  highlights,
  homeLabel,
  awayLabel,
  homeScore,
  awayScore,
  onShareCard,
  onSendClaimLink,
}: PostGameSummarySheetProps) {
  if (!open || !highlights) return null
  const b = highlights.boxLine
  const firstClaimable = highlights.claimablePlayers[0] ?? null

  return (
    <SheetModal
      open={open}
      onClose={onClose}
      ariaLabel="Game complete highlights"
      testId="postgame-celebration-sheet"
      containerClassName="flex items-end justify-center sm:items-center sm:p-4"
      panelClassName="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-3xl border border-line bg-surface shadow-2xl sm:rounded-3xl"
    >
      <div className="h-1.5 w-full bg-[#e63d3a]" />
      <div className="space-y-3.5 bg-[radial-gradient(ellipse_at_top_right,var(--brand-soft),transparent_65%)] p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:pb-5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="overline text-brand">Game Complete</p>
            <h2 className="mt-0.5 text-lg font-black tracking-tight text-fg">
              {homeLabel} {homeScore} – {awayScore} {awayLabel}
            </h2>
            {game && <GameVerificationLabel game={game} className="mt-1" />}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close post-game summary"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-xs font-black text-fg"
          >
            ✕
          </button>
        </div>

        {/* Focus Player + Playstyle Tag */}
        <div className="rounded-2xl border border-line bg-surface-2/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-black text-fg">{highlights.playerName}</p>
            <span
              data-testid="postgame-playstyle-tag"
              className="inline-flex items-center gap-1 rounded-full border border-brand/30 bg-brand-soft px-2.5 py-0.5 text-[10px] font-extrabold text-brand"
            >
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-brand-fill" />
              {highlights.playstyle.label}
            </span>
          </div>

          {highlights.careerHighs.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5" data-testid="postgame-career-highs">
              {highlights.careerHighs.map((label) => (
                <span
                  key={label}
                  className="inline-flex items-center rounded-full bg-brand-fill px-2.5 py-0.5 text-[11px] font-black text-white shadow-sm"
                >
                  ★ {label}
                </span>
              ))}
            </div>
          )}

          <div className="mt-2.5 grid grid-cols-4 divide-x divide-line rounded-xl border border-line bg-surface text-center tabular-nums">
            <div className="px-1.5 py-2">
              <p className="text-base font-black leading-none text-brand">{b.pts}</p>
              <p className="mt-0.5 text-[10px] font-bold uppercase text-muted">PTS</p>
            </div>
            <div className="px-1.5 py-2">
              <p className="text-base font-black leading-none text-fg">{b.reb}</p>
              <p className="mt-0.5 text-[10px] font-bold uppercase text-muted">REB</p>
            </div>
            <div className="px-1.5 py-2">
              <p className="text-base font-black leading-none text-fg">{b.ast}</p>
              <p className="mt-0.5 text-[10px] font-bold uppercase text-muted">AST</p>
            </div>
            <div className="px-1.5 py-2">
              <p className="text-base font-black leading-none text-fg">{formatPct(b.fgPct)}</p>
              <p className="mt-0.5 text-[10px] font-bold uppercase text-muted">FG%</p>
            </div>
          </div>
        </div>

        {/* 1-tap Handoff Actions */}
        <div className="space-y-2">
          <button
            type="button"
            data-testid="postgame-share-btn"
            onClick={() => {
              onClose()
              onShareCard(highlights.focusPlayer.id)
            }}
            className="btn-brand w-full text-sm font-black"
          >
            Share 9:16 Card
          </button>
          <div className="flex items-stretch gap-2">
            {firstClaimable && onSendClaimLink && (
              <button
                type="button"
                data-testid="postgame-claim-btn"
                onClick={() => {
                  onClose()
                  onSendClaimLink(firstClaimable)
                }}
                className="btn-ghost min-h-10 flex-1 text-xs font-bold"
              >
                Send Claim Link ({firstClaimable.guest_name?.trim() || 'Teammate'})
              </button>
            )}
            <button
              type="button"
              data-testid="postgame-done-btn"
              onClick={onClose}
              className="btn-ghost min-h-10 flex-1 text-xs font-bold"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </SheetModal>
  )
}
