import { useEffect, useState, type FormEvent } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { validateHandle } from '../lib/invites'
import { HANDLE_TAKEN_MSG, isHandleTaken } from '../lib/handleUniqueness'
import { formatFgPct, formatShareDate } from '../lib/shareCards'
import { claimStatReceipt, resolveStatClaim, type ClaimReceiptResult } from '../lib/statClaims'
import { ShareCardSheet } from '../components/ShareCardSheet'
import { GameVerificationById } from '../components/GameVerification'
import type { Position, StatClaim } from '../lib/types'

const POSITIONS: Position[] = ['PG', 'SG', 'SF', 'PF', 'C']

export function ClaimStatsPage() {
  const { token } = useParams<{ token: string }>()
  const [searchParams] = useSearchParams()
  const { user } = useAuth()

  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => {
    void getLocalUserId(user?.id ?? null).then(setUid)
  }, [user?.id])

  const profile = useLiveQuery(() => (uid ? db.profiles.get(uid) : undefined), [uid])
  const allProfiles = useLiveQuery(() => db.profiles.toArray(), [])

  const [loading, setLoading] = useState(true)
  const [claim, setClaim] = useState<StatClaim | null>(null)
  const [displayName, setDisplayName] = useState('')
  const [handle, setHandle] = useState('')
  const [position, setPosition] = useState<Position | ''>('')
  const [formInitialized, setFormInitialized] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [claiming, setClaiming] = useState(false)
  const [claimedResult, setClaimedResult] = useState<ClaimReceiptResult | null>(null)
  const [shareOpen, setShareOpen] = useState(false)

  const encodedPayload = searchParams.get('p')

  useEffect(() => {
    let active = true
    setLoading(true)
    setClaimedResult(null)
    setErrorMsg(null)
    if (!token) {
      setClaim(null)
      setLoading(false)
      return
    }
    void resolveStatClaim(token, encodedPayload).then((res) => {
      if (!active) return
      setClaim(res?.claim ?? null)
      setLoading(false)
    })
    return () => { active = false }
  }, [token, encodedPayload])

  useEffect(() => {
    if (!claim || formInitialized) return
    setDisplayName(profile?.display_name || claim.player_name || '')
    setHandle(profile?.handle || '')
    setPosition(profile?.position || '')
    setFormInitialized(true)
  }, [claim, profile, formInitialized])

  async function handleClaim(e: FormEvent) {
    e.preventDefault()
    if (!claim || !uid) return
    setErrorMsg(null)
    const cleanName = displayName.trim()
    if (!cleanName) {
      setErrorMsg('Enter your name so we can stamp your player card.')
      return
    }
    if (handle.trim()) {
      const hErr = validateHandle(handle)
      if (hErr) {
        setErrorMsg(hErr)
        return
      }
    }
    if (handle.trim() && await isHandleTaken(handle, uid)) {
      setErrorMsg(HANDLE_TAKEN_MSG)
      return
    }
    setClaiming(true)
    try {
      const res = await claimStatReceipt({
        claim,
        userId: uid,
        displayName: cleanName,
        handle: handle.trim() || undefined,
        position,
        isSignedIn: Boolean(user),
      })
      setClaim(res.claim)
      if (res.status === 'already_claimed') {
        setErrorMsg('This stat receipt has already been claimed by another player.')
      } else {
        setClaimedResult(res)
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Could not claim these stats.')
    } finally {
      setClaiming(false)
    }
  }

  if (loading) {
    return (
      <section className="space-y-4" data-testid="claim-stats-loading">
        <div className="card text-sm text-muted">Loading verified stat receipt…</div>
      </section>
    )
  }

  if (!claim) {
    return (
      <section className="space-y-4" data-testid="claim-stats-not-found">
        <div className="card space-y-3 text-center">
          <p className="text-xs font-black uppercase tracking-wider text-brand">goodStat · Claim Stats</p>
          <h1 className="page-title">Stat receipt not found</h1>
          <p className="text-sm text-muted">
            This claim link may be incomplete or revoked by the statman. Ask your court organizer to resend it.
          </p>
          <div className="pt-2">
            <Link to="/" className="btn-brand inline-flex items-center justify-center px-6 text-sm font-black">
              Go to goodStat
            </Link>
          </div>
        </div>
      </section>
    )
  }

  const s = claim.stats_snapshot
  const fgPctText = formatFgPct(s.fgm, s.fga, null)
  const isAlreadyClaimedByOther = Boolean(claim.claimed_by_user_id && uid && claim.claimed_by_user_id !== uid)
  const isAlreadyClaimedByMe = Boolean(claim.claimed_by_user_id && uid && claim.claimed_by_user_id === uid)
  const playerWon =
    (s.side === 'home' && s.home_score > s.away_score) ||
    (s.side === 'away' && s.away_score > s.home_score)

  return (
    <section className="mx-auto max-w-lg space-y-4" data-testid="claim-stats-page">
      {/* Verified Receipt Hero Card */}
      <div className="card overflow-hidden !p-0">
        <div className="flex items-center justify-between gap-2 bg-[#131313] px-5 py-3 text-white">
          <span className="text-[11px] font-black uppercase tracking-widest">
            Verified Stat Receipt
          </span>
          {s.is_mvp && (
            <span
              data-testid="claim-mvp-badge"
              className="rounded-full bg-[#e63d3a] px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wide text-[#131313]"
            >
              GAME MVP
            </span>
          )}
        </div>

        <div className="space-y-4 p-5">
          {/* Court + Date + Player Name */}
          <div className="space-y-1">
            <p className="text-xs font-extrabold uppercase tracking-wider text-brand">
              {claim.court_name || 'Lagos Court'}
            </p>
            <h1 className="page-title text-fg" data-testid="claim-player-name">
              {claim.player_name}
            </h1>
            <p className="text-xs text-muted">
              {[claim.game_title, formatShareDate(claim.game_date), s.position].filter(Boolean).join(' · ')}
            </p>
          </div>

          {/* Hero PTS + Score Strip */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-brand/30 bg-brand-soft/40 p-4 text-center">
              <p className="text-[10px] font-black uppercase tracking-wider text-brand">Points</p>
              <p className="mt-1 text-5xl font-black leading-none tabular-nums text-fg" data-testid="claim-hero-pts">
                {s.pts}
              </p>
              <p className="mt-2 text-[11px] font-semibold tabular-nums text-muted">
                FG {s.fgm}/{s.fga} · 3PT {s.tpm}/{s.tpa} · FT {s.ftm}/{s.fta}
              </p>
            </div>

            <div className="flex flex-col justify-center rounded-2xl border border-line bg-surface-2 p-4 text-center">
              <p className={'text-[10px] font-black uppercase tracking-wider ' + (playerWon ? 'text-ok' : 'text-muted')}>
                {playerWon ? 'Final · Win' : 'Final Score'}
              </p>
              <p className="mt-1 text-3xl font-black leading-none tabular-nums text-fg" data-testid="claim-final-score">
                {s.home_score} – {s.away_score}
              </p>
              <p className="mt-2 truncate text-[11px] font-semibold text-muted">
                {s.home_label} vs {s.away_label}
              </p>
              <div className="mt-2"><GameVerificationById gameId={claim.game_id} /></div>
            </div>
          </div>

          {/* 5-stat grid */}
          <div className="grid grid-cols-5 gap-2 text-center" data-testid="claim-stat-grid">
            {[
              {
                label: 'REB',
                value: s.reb,
                sub: (s.oreb ?? 0) > 0 || (s.dreb ?? 0) > 0 ? `${s.oreb ?? 0}O·${s.dreb ?? 0}D` : null,
              },
              { label: 'AST', value: s.ast, sub: null },
              { label: 'STL', value: s.stl, sub: null },
              { label: 'BLK', value: s.blk, sub: null },
              { label: 'FG%', value: fgPctText, sub: null },
            ].map((cell) => (
              <div key={cell.label} className="min-w-0 rounded-xl border border-line bg-surface-2 px-1 py-2.5">
                <p className="whitespace-nowrap text-[15px] font-black tabular-nums text-fg sm:text-lg">{cell.value}</p>
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted">{cell.label}</p>
                {cell.sub && (
                  <p className="mt-0.5 whitespace-nowrap text-[10px] font-bold tabular-nums text-brand">{cell.sub}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Action Panel */}
      {isAlreadyClaimedByOther ? (
        <div className="card space-y-3 text-center" data-testid="claim-already-claimed">
          <span className="inline-flex rounded-full bg-surface-2 px-3 py-1 text-xs font-black uppercase tracking-wider text-muted">
            Already Claimed
          </span>
          <h2 className="text-lg font-black text-fg">This stat line was already claimed</h2>
          <p className="text-sm text-muted">
            {claim.claimed_at
              ? `Claimed on ${formatShareDate(claim.claimed_at)}. Each stat receipt can only be linked to one player profile.`
              : 'Each stat receipt can only be linked to one player profile.'}
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <Link to="/standings" className="btn min-h-11 inline-flex items-center px-5 text-sm font-black">
              View Standings
            </Link>
            <Link to="/" className="inline-flex min-h-11 items-center rounded-xl border border-line bg-surface-2 px-5 text-sm font-bold text-fg">
              Home
            </Link>
          </div>
        </div>
      ) : claimedResult || isAlreadyClaimedByMe ? (
        <div className="card space-y-3.5" data-testid="claim-success-panel">
          <div className="space-y-1">
            <span className="inline-flex rounded-full bg-ok/15 px-3 py-1 text-[11px] font-black uppercase tracking-wider text-ok">
              Stats Claimed
            </span>
            <h2 className="text-lg font-black text-fg">Added to your goodStat player card</h2>
            <p className="text-sm text-muted">
              Your {s.pts} PTS / {s.reb} REB / {s.ast} AST game at {claim.court_name || 'the court'} is now on your profile. Drop your 9:16 receipt on WhatsApp Status or IG Stories.
            </p>
          </div>

          {claimedResult && (
            <button
              type="button"
              onClick={() => setShareOpen(true)}
              data-testid="claim-share-story-btn"
              className="btn-brand w-full text-sm font-black"
            >
              Share My 9:16 Story Card
            </button>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Link
              to={uid ? '/players/' + encodeURIComponent('u:' + uid) : '/players'}
              data-testid="claim-view-profile-link"
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-surface-2 px-3 text-xs font-extrabold text-fg"
            >
              View My Player Card
            </Link>
            <Link
              to="/"
              className="inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-surface-2 px-3 text-xs font-extrabold text-fg"
            >
              Back to Games
            </Link>
          </div>
        </div>
      ) : (
        <form onSubmit={(e) => void handleClaim(e)} className="card space-y-3.5" data-testid="claim-form">
          <div>
            <h2 className="text-base font-black text-fg">Claim your verified card</h2>
            <p className="text-xs text-muted">
              Takes 5 seconds — adds this box score to your career stats and unlocks your 9:16 Story Card.
            </p>
          </div>

          <label className="block text-xs font-bold text-fg">
            Display Name
            <input
              type="text"
              required
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="e.g. Tunde Balogun"
              data-testid="claim-input-name"
              className="input"
            />
          </label>

          <label className="block text-xs font-bold text-fg">
            @handle <span className="font-normal text-muted">(optional)</span>
            <input
              type="text"
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              placeholder="e.g. tunde_buckets"
              data-testid="claim-input-handle"
              className="input"
            />
          </label>

          <div>
            <span className="block text-xs font-bold text-fg">Position</span>
            <div className="mt-1.5 grid grid-cols-5 gap-1.5" role="group" aria-label="Select position">
              {POSITIONS.map((pos) => {
                const active = position === pos
                return (
                  <button
                    key={pos}
                    type="button"
                    onClick={() => setPosition(active ? '' : pos)}
                    data-testid={'claim-pos-' + pos}
                    className={
                      'min-h-11 rounded-xl border text-xs font-black transition-colors ' +
                      (active
                        ? 'border-brand bg-brand-fill text-white'
                        : 'border-line bg-surface-2 text-fg hover:bg-surface')
                    }
                  >
                    {pos}
                  </button>
                )
              })}
            </div>
          </div>

          {errorMsg && (
            <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs font-semibold text-danger">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={claiming || !uid}
            data-testid="claim-submit-btn"
            className="btn-brand w-full text-sm font-black"
          >
            {claiming ? 'Claiming stats…' : 'Claim My Stats & Get My Card'}
          </button>

          {!user && (
            <p className="text-center text-[11px] text-muted">
              Works immediately on this device ·{' '}
              <Link to="/auth" className="font-bold text-brand underline">
                Sign in
              </Link>{' '}
              anytime to sync across phones.
            </p>
          )}
        </form>
      )}

      {claimedResult && (
        <ShareCardSheet
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          game={claimedResult.game}
          players={[claimedResult.player]}
          events={claimedResult.events}
          homeLabel={claimedResult.claim.stats_snapshot.home_label}
          awayLabel={claimedResult.claim.stats_snapshot.away_label}
          profiles={allProfiles}
          initialVariant="player"
          initialPlayerId={claimedResult.player.id}
          currentUserId={uid}
        />
      )}
    </section>
  )
}
