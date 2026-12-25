import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { createFeedPostLocal, db, deleteFeedPostLocal, FEED_POST_MAX_LENGTH, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { StoriesStrip } from '../components/StoriesStrip'
import { StandingsShortcut } from '../components/StandingsShortcut'
import { EventsShortcut } from '../components/EventsShortcut'
import { LiveNowStrip } from '../components/LiveAlerts'
import { LiveAlertsOptIn } from '../components/LiveAlertsOptIn'
import type { FeedCategory } from '../lib/types'

const FEED_CATEGORIES: { value: FeedCategory; label: string }[] = [
  { value: 'general', label: 'General' },
  { value: 'court_info', label: 'Court info' },
  { value: 'run_alert', label: 'Run alert' },
  { value: 'game_recap', label: 'Game recap' },
]
const categoryLabel = (c: FeedCategory) => FEED_CATEGORIES.find((x) => x.value === c)?.label ?? 'General'

function timeAgo(iso: string) {
  const diff = Date.now() - Date.parse(iso)
  const m = Math.round(diff / 60000)
  if (m < 1) return 'Just now'
  if (m < 60) return m + 'm'
  const h = Math.round(m / 60)
  if (h < 24) return h + 'h'
  const d = Math.round(h / 24)
  if (d < 7) return d + 'd'
  return new Date(iso).toLocaleDateString()
}

function initials(name: string) {
  const parts = name.replace(/^@/, '').trim().split(/\s+/).filter(Boolean)
  return parts.length ? parts.slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') : '🏀'
}

/** Home/feed page: players drop posts and court information. Offline-first via Dexie. */
export function FeedPage() {
  const { user } = useAuth()
  const [uid, setUid] = useState<string | null>(null)
  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setUid) }, [user?.id])
  const profile = useLiveQuery(() => (uid ? db.profiles.get(uid) : undefined), [uid])
  const posts = useLiveQuery(() => db.feed_posts.orderBy('created_at').reverse().toArray(), [], [])
  const games = useLiveQuery(() => db.games.orderBy('played_at').reverse().toArray(), [], [])
  const profiles = useLiveQuery(() => db.profiles.toArray(), [], [])

  const [body, setBody] = useState('')
  const [category, setCategory] = useState<FeedCategory>('general')
  const [court, setCourt] = useState('')
  const [gameId, setGameId] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  const visible = posts.filter((p) => !p.deleted_at)
  const profileById = new Map(profiles.map((p) => [p.id, p]))
  const gameById = new Map(games.map((g) => [g.id, g]))
  const ownName = profile?.display_name?.trim() || (profile?.handle ? '@' + profile.handle : null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!body.trim()) { setErr('Write something before posting.'); return }
    const actor = await getLocalUserId(user?.id ?? null)
    setErr(null)
    await createFeedPostLocal({
      author_id: actor,
      author_name: ownName,
      body,
      category,
      court_name: court,
      game: gameId ? (gameById.get(gameId) ?? null) : null,
    })
    setBody('')
    setCourt('')
    setGameId('')
    setCategory('general')
  }

  async function remove(id: string) {
    if (!uid) return
    await deleteFeedPostLocal(id, uid)
    setConfirmDelete(null)
  }

  return (
    <section className="space-y-5">
      <StoriesStrip />
      <LiveNowStrip />

      <div className="flex items-baseline justify-between">
        <h1 className="page-title">Feed</h1>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2"><EventsShortcut /><StandingsShortcut /></div>
          <Link to="/" className="link-quiet text-sm">Games</Link>
        </div>
      </div>

      <form onSubmit={(e) => void submit(e)} className="card space-y-4" aria-label="New post" data-testid="feed-composer">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-2 text-xs font-black">
            {profile?.avatar_url
              ? <img src={profile.avatar_url} alt="" className="h-full w-full object-cover" />
              : initials(ownName ?? '')}
          </span>
          <div className="min-w-0">
            <p className="overline">Share with players</p>
            <p className="truncate text-sm font-bold">{ownName ?? 'Your post'}</p>
          </div>
        </div>
        <textarea
          className="input min-h-24 resize-y"
          rows={3}
          maxLength={FEED_POST_MAX_LENGTH}
          placeholder="Drop a court update, run time, or game recap…"
          aria-label="Post text"
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        <div role="radiogroup" aria-label="Post category" className="flex flex-wrap gap-2">
          {FEED_CATEGORIES.map((c) => (
            <button
              key={c.value}
              type="button"
              role="radio"
              aria-checked={category === c.value}
              onClick={() => setCategory(c.value)}
              className={'min-h-11 shrink-0 rounded-full border px-3.5 text-xs font-bold ' +
                (category === c.value ? 'border-[#6e0d25] bg-[#6e0d25] text-white' : 'border-line bg-surface-2 text-fg')}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <input className="input mt-0" placeholder="Court (optional)" aria-label="Post court" maxLength={80}
            value={court} onChange={(e) => setCourt(e.target.value)} />
          <select className="input mt-0" aria-label="Link a game" value={gameId} onChange={(e) => setGameId(e.target.value)}>
            <option value="">Link a game (optional)</option>
            {games.map((g) => (
              <option key={g.id} value={g.id}>{(g.title ?? 'Pickup game') + ' · ' + g.home_score + '–' + g.away_score}</option>
            ))}
          </select>
        </div>
        {err && <p role="alert" className="text-xs text-live">{err}</p>}
        <button type="submit" className="btn-brand min-h-12 w-full text-sm">Post</button>
        <p className="text-xs text-muted">Saved on this device first, then synced in batches</p>
      </form>

      <LiveAlertsOptIn />

      {visible.length === 0 ? (
        <div className="card space-y-2 text-center" data-testid="feed-empty">
          <p className="overline">Nothing here yet</p>
          <h2 className="text-lg font-black">Be the first to post</h2>
          <p className="text-sm text-muted">
            Drop court updates, run times, or game recaps here. Posts save on this device, even offline.
          </p>
        </div>
      ) : (
        <ul className="space-y-4" aria-label="Posts">
          {visible.map((p) => {
            const author = profileById.get(p.author_id)
            const name = p.author_id === uid
              ? (ownName ?? 'You')
              : (p.author_name || author?.display_name || (author?.handle ? '@' + author.handle : 'Player'))
            const mine = Boolean(uid && p.author_id === uid)
            const linked = p.game_id ? gameById.get(p.game_id) : undefined
            const gTitle = linked ? (linked.title ?? 'Pickup game') : p.game_title
            const gHome = linked ? linked.home_score : p.game_home_score
            const gAway = linked ? linked.away_score : p.game_away_score
            const gStatus = linked ? linked.status : p.game_status
            return (
              <li key={p.id} className="card space-y-3" data-testid="feed-post">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-2 text-xs font-black">
                    {author?.avatar_url
                      ? <img src={author.avatar_url} alt="" className="h-full w-full object-cover" />
                      : initials(name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-black">{name}</p>
                    <p className="truncate text-xs text-muted">
                      {timeAgo(p.created_at)}{p.court_name ? ' · ' + p.court_name : ''}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full bg-brand-soft px-2.5 py-1 text-[11px] font-bold text-brand-muted">
                    {categoryLabel(p.category)}
                  </span>
                </div>
                <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed">{p.body}</p>
                {p.game_id && (
                  linked ? (
                    <Link to={'/games/' + p.game_id} className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface-2 px-3.5 py-2.5">
                      <span className="min-w-0">
                        <span className="overline block">{gStatus === 'live' ? 'Live card' : gStatus === 'completed' ? 'Final' : 'Scheduled'}</span>
                        <span className="block truncate text-sm font-bold">{gTitle}</span>
                      </span>
                      <span className="shrink-0 text-xl font-black tabular-nums">{gHome} – {gAway}</span>
                    </Link>
                  ) : (
                    <div className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface-2 px-3.5 py-2.5">
                      <span className="min-w-0">
                        <span className="overline block">{gStatus === 'live' ? 'Live card' : gStatus === 'completed' ? 'Final' : 'Game'}</span>
                        <span className="block truncate text-sm font-bold">{gTitle ?? 'Game'}</span>
                      </span>
                      <span className="shrink-0 text-xl font-black tabular-nums">{gHome ?? 0} – {gAway ?? 0}</span>
                    </div>
                  )
                )}
                {mine && (
                  <div className="flex justify-end">
                    {confirmDelete === p.id ? (
                      <span className="flex items-center gap-2">
                        <button type="button" className="min-h-11 px-2 text-xs font-bold text-muted underline" onClick={() => setConfirmDelete(null)}>Cancel</button>
                        <button type="button" className="btn-ghost min-h-11 px-3 text-xs text-live" onClick={() => void remove(p.id)}>Delete post</button>
                      </span>
                    ) : (
                      <button type="button" className="min-h-11 px-2 text-xs font-bold text-muted underline" onClick={() => setConfirmDelete(p.id)}
                        aria-label={'Delete your post: ' + p.body.slice(0, 40)}>
                        Delete
                      </button>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
