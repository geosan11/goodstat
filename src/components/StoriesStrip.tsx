import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { VERIFICATION_LABELS, gameVerification } from '../lib/gameVerification'

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '🏀'
  return parts.slice(0, 2).map((p) => p[0]!.toUpperCase()).join('')
}

function Circle({
  ring,
  children,
}: {
  ring: 'live' | 'plain' | 'dashed'
  children: ReactNode
}) {
  if (ring === 'dashed') {
    return (
      <span className="flex h-[68px] w-[68px] items-center justify-center rounded-full border-2 border-dashed border-line bg-surface text-fg">
        {children}
      </span>
    )
  }
  return (
    <span className={'flex h-[68px] w-[68px] items-center justify-center rounded-full p-[3px] ' + (ring === 'live' ? 'story-ring-live' : 'story-ring')}>
      <span className="flex h-full w-full items-center justify-center rounded-full bg-bg p-[2px]">
        <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-full bg-surface-2 text-sm font-black text-fg">
          {children}
        </span>
      </span>
    </span>
  )
}

function Item({ label, children, detail }: { label: string; children: ReactNode; detail?: ReactNode }) {
  return (
    <span className="flex w-[74px] shrink-0 flex-col items-center gap-1.5">
      {children}
      <span className="w-full truncate text-center text-[11px] font-semibold text-fg">{label}</span>
      {detail}
    </span>
  )
}

/**
 * Instagram-style horizontal strip built ONLY from real local Dexie data:
 * the user's own player card, live/recent games, and local teams.
 */
export function StoriesStrip() {
  const { user } = useAuth()
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setUid) }, [user?.id])
  const profile = useLiveQuery(() => (uid ? db.profiles.get(uid) : undefined), [uid])
  const games = useLiveQuery(() => db.games.orderBy('played_at').reverse().limit(8).toArray(), [], [])
  const teams = useLiveQuery(() => db.teams.toArray(), [], [])

  const cardSet = Boolean(profile && (profile.handle || profile.display_name || profile.avatar_url))
  const firstName = profile?.display_name?.trim().split(/\s+/)[0]
  const ownLabel = firstName || 'Your card'

  const live = games.filter((g) => g.status === 'live')
  const recent = games.filter((g) => g.status !== 'live').slice(0, 4)
  const stripGames = [...live, ...recent].slice(0, 6)

  return (
    <nav aria-label="Your card, games and teams" className="no-scrollbar -mx-4 flex gap-3 overflow-x-auto px-4 pb-1" data-testid="stories-strip">
      <Link to="/profile" className="shrink-0 rounded-2xl" aria-label={cardSet ? 'Your player card' : 'Set up your player card'}>
        <Item label={ownLabel}>
          <span className="relative">
            <Circle ring={cardSet ? 'plain' : 'dashed'}>
              {profile?.avatar_url
                ? <img src={profile.avatar_url} alt="" className="h-full w-full object-cover" />
                : cardSet ? initials(profile?.display_name || profile?.handle || '') : <span className="text-2xl" aria-hidden>🏀</span>}
            </Circle>
            {!cardSet && (
              <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-bg bg-brand-fill text-white" aria-hidden>
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
              </span>
            )}
          </span>
        </Item>
      </Link>

      {stripGames.map((g) => {
        const isLive = g.status === 'live'
        const title = g.title ?? 'Pickup game'
        return (
          <Link key={g.id} to={'/games/' + g.id} className="shrink-0 rounded-2xl"
            aria-label={(isLive ? 'Live game: ' : 'Game: ') + title + ', ' + g.home_score + ' to ' + g.away_score + ', ' + VERIFICATION_LABELS[gameVerification(g)]}>
            <Item label={title} detail={<span className="-mt-1 w-full text-center text-[10px] font-semibold leading-tight text-muted" data-testid="game-verification-label" data-verification={gameVerification(g)}>{VERIFICATION_LABELS[gameVerification(g)]}</span>}>
              <Circle ring={isLive ? 'live' : 'plain'}>
                <span className="flex flex-col items-center leading-none">
                  <span className="text-[13px] font-black tabular-nums">{g.home_score}–{g.away_score}</span>
                  <span className={'mt-1 text-[10px] font-bold uppercase tracking-wide ' + (isLive ? 'text-brand-muted' : 'text-muted')}>
                    {isLive ? 'Live' : g.status === 'completed' ? 'Final' : 'Later'}
                  </span>
                </span>
              </Circle>
            </Item>
          </Link>
        )
      })}

      {teams.map((t) => (
        <Link key={t.id} to="/teams" className="shrink-0 rounded-2xl" aria-label={'Team: ' + t.name}>
          <Item label={t.name}>
            <Circle ring="plain">{initials(t.name)}</Circle>
          </Item>
        </Link>
      ))}

      {teams.length === 0 && (
        <Link to="/teams" className="shrink-0 rounded-2xl" aria-label="New team">
          <Item label="New team">
            <Circle ring="dashed">
              <svg className="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
            </Circle>
          </Item>
        </Link>
      )}
    </nav>
  )
}
