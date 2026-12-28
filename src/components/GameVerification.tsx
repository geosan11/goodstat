import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/dexie'
import {
  VERIFICATION_LABELS, canUpgradeVerification, gameVerification, getGameVerificationPermissions,
  setGameVerificationLocal, verificationMix,
} from '../lib/gameVerification'
import type { Game, GameVerificationStatus } from '../lib/types'

type VerificationSource = { verification_status?: GameVerificationStatus | null } | null | undefined

export function GameVerificationLabel({ game, className = '' }: { game: VerificationSource; className?: string }) {
  const status = gameVerification(game)
  const tone = status === 'official'
    ? 'bg-brand-soft text-brand'
    : status === 'coach_confirmed'
      ? 'bg-surface-2 text-fg'
      : 'bg-surface-2 text-muted'
  return (
    <span
      data-testid="game-verification-label"
      data-verification={status}
      title={'Stats: ' + VERIFICATION_LABELS[status]}
      className={'inline-flex max-w-full items-center rounded-full px-2 py-0.5 text-[11px] font-bold leading-tight ' + tone + (className ? ' ' + className : '')}
    >
      {VERIFICATION_LABELS[status]}
    </span>
  )
}

/** Live label for a game referenced by id (match log, feed posts, brackets, claims). */
export function GameVerificationById({ gameId, className = '' }: { gameId: string; className?: string }) {
  const game = useLiveQuery(async () => (await db.games.get(gameId)) ?? null, [gameId])
  if (game === undefined) return null
  return <GameVerificationLabel game={game} className={className} />
}

/** Verification mix for stats rolled up from several games. */
export function VerificationSummary({ games, className = '' }: {
  games: readonly { verification_status?: GameVerificationStatus | null }[]
  className?: string
}) {
  const mix = verificationMix(games)
  if (!mix) return null
  return (
    <p className={'type-meta' + (className ? ' ' + className : '')} data-testid="game-verification-summary">
      Game verification: {mix}
    </p>
  )
}

export function GameVerificationPanel({ game, userId, email }: { game: Game; userId: string | null; email?: string | null }) {
  const permissions = useLiveQuery(
    () => getGameVerificationPermissions(game, { userId, email: email ?? null }),
    [game.id, game.created_by, game.team_id, userId, email],
  )
  const [pending, setPending] = useState<GameVerificationStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const status = gameVerification(game)

  const canCoach = Boolean(permissions && canUpgradeVerification(game, 'coach_confirmed', permissions))
  const canOfficial = Boolean(permissions && canUpgradeVerification(game, 'official', permissions))
  const setter = game.verification_set_by_name || (game.verification_set_by ? 'User ' + game.verification_set_by.slice(0, 8) : null)

  async function confirm() {
    if (!pending || busy) return
    setBusy(true)
    setError(null)
    try {
      await setGameVerificationLocal({ gameId: game.id, status: pending, actor: { userId, email: email ?? null } })
      setSaved('Game marked ' + VERIFICATION_LABELS[pending] + '.')
      setPending(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update verification.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card space-y-2" aria-label="Game verification" data-testid="game-verification-panel">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="type-section text-fg">Stats verification</h2>
        <GameVerificationLabel game={game} />
      </div>
      {status !== 'self_logged' && setter && (
        <p className="type-meta" data-testid="game-verification-audit">
          Set by {setter}
          {game.verification_set_at ? (
            <> · <time dateTime={game.verification_set_at}>{new Date(game.verification_set_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time></>
          ) : null}
        </p>
      )}
      {status === 'self_logged' && (
        <p className="type-meta">These stats have not been confirmed yet.</p>
      )}

      {pending ? (
        <div className="space-y-2" data-testid="game-verification-confirm">
          <p className="type-body text-fg">
            Mark this game as {VERIFICATION_LABELS[pending]}? Your name and the time will be recorded.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary min-h-11 min-w-11" disabled={busy} onClick={() => void confirm()}>
              {busy ? 'Saving…' : 'Confirm ' + VERIFICATION_LABELS[pending]}
            </button>
            <button type="button" className="btn-quiet min-h-11 min-w-11" disabled={busy} onClick={() => { setPending(null); setError(null) }}>
              Cancel
            </button>
          </div>
        </div>
      ) : (canCoach || canOfficial) ? (
        <div className="flex flex-wrap gap-2">
          {canCoach && (
            <button type="button" className="btn-secondary min-h-11 min-w-11" onClick={() => { setPending('coach_confirmed'); setSaved(null); setError(null) }}>
              Mark coach confirmed
            </button>
          )}
          {canOfficial && (
            <button type="button" className="btn-secondary min-h-11 min-w-11" onClick={() => { setPending('official'); setSaved(null); setError(null) }}>
              Mark official
            </button>
          )}
        </div>
      ) : null}

      {permissions && !permissions.canMarkOfficial && status !== 'official' && (
        <p className="type-meta">
          {permissions.linkedToEvent
            ? 'Only the event host, an accepted event organizer, or a table official can mark this game Official.'
            : 'Official is available only to the host, accepted organizers, or table officials of a linked event.'}
        </p>
      )}
      {saved && <p role="status" className="type-meta">{saved}</p>}
      {error && <p role="alert" className="type-meta text-danger">{error}</p>}
    </section>
  )
}
