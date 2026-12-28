import { GameVerificationLabel } from '../components/GameVerification'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { createFeedPostLocal, db, deleteFeedPostLocal, FEED_POST_MAX_LENGTH, getLocalUserId } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { StoriesStrip } from '../components/StoriesStrip'
import { StandingsShortcut } from '../components/StandingsShortcut'
import { EventsShortcut } from '../components/EventsShortcut'
import { LiveNowStrip } from '../components/LiveAlerts'
import { LiveAlertsOptIn } from '../components/LiveAlertsOptIn'
import { FeedVideoPlayer } from '../components/FeedVideoPlayer'
import { FeedCourtPulse } from '../components/FeedCourtPulse'
import { CustomSelect } from '../components/CustomSelect'
import type { FeedCategory } from '../lib/types'
import {
  captureVideoPoster,
  FEED_VIDEO_ACCEPT,
  formatFeedVideoDuration,
  readVideoDuration,
  roundVideoDuration,
  validateFeedVideoDuration,
  validateFeedVideoSize,
} from '../lib/feedVideo'

type PendingVideo = {
  file: File
  duration: number
  poster: string | null
  previewUrl: string
}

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
  const [composerOpen, setComposerOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [video, setVideo] = useState<PendingVideo | null>(null)
  const [videoBusy, setVideoBusy] = useState(false)
  const videoInput = useRef<HTMLInputElement | null>(null)

  useEffect(() => () => {
    if (video?.previewUrl) URL.revokeObjectURL(video.previewUrl)
  }, [video?.previewUrl])

  const visible = posts.filter((p) => !p.deleted_at)
  const liveGame = games.find((g) => g.status === 'live') ?? null
  const newestRunAlert = !liveGame ? (visible.find((p) => p.category === 'run_alert') ?? null) : null
  const profileById = new Map(profiles.map((p) => [p.id, p]))
  const gameById = new Map(games.map((g) => [g.id, g]))
  const ownName = profile?.display_name?.trim() || (profile?.handle ? '@' + profile.handle : null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!body.trim() && !video) { setErr('Write something before posting.'); return }
    const actor = await getLocalUserId(user?.id ?? null)
    setErr(null)
    await createFeedPostLocal({
      author_id: actor,
      author_name: ownName,
      body,
      category,
      court_name: court,
      game: gameId ? (gameById.get(gameId) ?? null) : null,
      video: video ? {
        blob: video.file,
        mime: video.file.type || 'video/mp4',
        poster_data_url: video.poster,
        duration_sec: video.duration,
      } : null,
    })
    if (video) URL.revokeObjectURL(video.previewUrl)
    setVideo(null)
    if (videoInput.current) videoInput.current.value = ''
    setBody('')
    setCourt('')
    setGameId('')
    setCategory('general')
  }


  function clearVideo() {
    if (video) URL.revokeObjectURL(video.previewUrl)
    setVideo(null)
    if (videoInput.current) videoInput.current.value = ''
  }

  async function onPickVideo(file: File | undefined) {
    if (!file) return
    setErr(null)
    const sizeErr = validateFeedVideoSize(file.size)
    if (sizeErr) { setErr(sizeErr); if (videoInput.current) videoInput.current.value = ''; return }
    setVideoBusy(true)
    try {
      const duration = await readVideoDuration(file)
      const durErr = validateFeedVideoDuration(duration)
      if (durErr) { setErr(durErr); if (videoInput.current) videoInput.current.value = ''; return }
      const poster = await captureVideoPoster(file)
      const previewUrl = URL.createObjectURL(file)
      setVideo((prev) => {
        if (prev) URL.revokeObjectURL(prev.previewUrl)
        return { file, duration: roundVideoDuration(duration), poster, previewUrl }
      })
    } catch {
      setErr('Could not read this video. Try an MP4 clip of 15 seconds or shorter.')
    } finally {
      setVideoBusy(false)
    }
  }

  async function remove(id: string) {
    if (!uid) return
    await deleteFeedPostLocal(id, uid)
    setConfirmDelete(null)
  }

  return (
    <section className="space-y-3.5">
      <StoriesStrip />
      <LiveNowStrip />

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h1 className="type-title">Feed</h1>
          <div className="flex items-center gap-2">
            <EventsShortcut />
            <StandingsShortcut />
          </div>
        </div>
      </div>

      {liveGame ? (
        <Link
          to={'/games/' + liveGame.id}
          data-testid="feed-hero-live"
          className="card-hero flex items-center justify-between gap-4 transition-transform active:scale-[0.99]"
        >
          <div className="min-w-0">
            <span className="badge-red-sm inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wide">
              <span className="h-1.5 w-1.5 rounded-full bg-white" aria-hidden /> Live now
            </span>
            <p className="type-section mt-1.5 truncate text-fg">{liveGame.title || 'Pickup game'}</p>
            <p className="type-meta mt-0.5 truncate">{liveGame.court_name || 'Court'}</p>
            <GameVerificationLabel game={liveGame} className="mt-1" />
          </div>
          <div className="shrink-0 text-right">
            <p className="text-2xl font-black leading-none tracking-tight tabular-nums text-fg">
              {liveGame.home_score} <span className="text-muted">–</span> {liveGame.away_score}
            </p>
            <p className="type-meta mt-1">Tap to open</p>
          </div>
        </Link>
      ) : newestRunAlert ? (
        <article data-testid="feed-hero-run-alert" className="card-hero space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="badge-red-sm inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wide">
              Run alert
            </span>
            <span className="type-meta">{timeAgo(newestRunAlert.created_at)}{newestRunAlert.court_name ? ' · ' + newestRunAlert.court_name : ''}</span>
          </div>
          <p className="type-section text-fg">{newestRunAlert.body}</p>
        </article>
      ) : null}

      <FeedCourtPulse />

      <form
        onSubmit={(e) => void submit(e)}
        className={'card ' + (composerOpen || body || video || err ? 'space-y-4' : '!p-3.5 space-y-2')}
        aria-label="New post"
        data-testid="feed-composer"
      >
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-2 text-xs font-black">
            {profile?.avatar_url
              ? <img src={profile.avatar_url} alt="" className="h-full w-full object-cover" />
              : initials(ownName ?? '')}
          </span>
          <div className="min-w-0 flex-1">
            {composerOpen || body || video ? (
              <textarea
                autoFocus
                className="input !mt-0 min-h-24 w-full resize-y py-2 text-sm"
                rows={3}
                maxLength={FEED_POST_MAX_LENGTH}
                placeholder="Drop a 15s clip or court update…"
                aria-label="Post text"
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
            ) : (
              <button
                type="button"
                aria-label="Post text"
                data-testid="feed-composer-trigger"
                onClick={() => setComposerOpen(true)}
                className="input !mt-0 flex h-10 min-h-0 w-full items-center truncate py-0 text-left text-sm text-muted"
              >
                <span className="truncate">Drop a 15s clip or court update…</span>
              </button>
            )}
          </div>
          {!(composerOpen || body || video) && (
            <button type="submit" className="btn-brand h-9 min-h-0 shrink-0 px-3.5 text-xs" disabled={videoBusy}>
              Post
            </button>
          )}
        </div>
        {(composerOpen || body || video) && (
          <>
        <div role="radiogroup" aria-label="Post category" className="flex flex-wrap gap-2">
          {FEED_CATEGORIES.map((c) => (
            <button
              key={c.value}
              type="button"
              role="radio"
              aria-checked={category === c.value}
              onClick={() => setCategory(c.value)}
              className={'chip-filter min-h-11 shrink-0 ' + (category === c.value ? 'chip-filter-active' : '')}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={videoInput}
            type="file"
            accept={FEED_VIDEO_ACCEPT}
            className="sr-only"
            aria-label="Choose a video up to 15 seconds"
            data-testid="feed-video-input"
            onChange={(e) => void onPickVideo(e.target.files?.[0])}
          />
          <button
            type="button"
            className="btn-ghost h-8 min-h-0 px-3 text-xs"
            onClick={() => videoInput.current?.click()}
            disabled={videoBusy}
          >
            {videoBusy ? 'Checking video…' : 'Video (15s)'}
          </button>
          <span className="text-xs text-muted">Up to 15 seconds · 15 MB</span>
        </div>
        {video && (
          <div className="relative overflow-hidden rounded-2xl bg-black" data-testid="feed-video-preview">
            <video
              className="aspect-[4/5] max-h-72 w-full object-cover"
              src={video.previewUrl}
              poster={video.poster ?? undefined}
              playsInline
              muted
              preload="metadata"
            />
            <span className="absolute bottom-2.5 right-2.5 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-bold tabular-nums text-white">
              {formatFeedVideoDuration(video.duration)}
            </span>
            <button
              type="button"
              className="absolute right-2 top-2 flex h-11 w-11 items-center justify-center rounded-full bg-black/65 text-lg font-bold text-white"
              aria-label="Remove video"
              onClick={clearVideo}
            >
              ×
            </button>
          </div>
        )}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <input className="input mt-0" placeholder="Court (optional)" aria-label="Post court" maxLength={80}
            value={court} onChange={(e) => setCourt(e.target.value)} />
          <CustomSelect
            triggerClassName="!mt-0"
            aria-label="Link a game"
            value={gameId}
            onChange={setGameId}
            options={[
              { value: '', label: 'Link a game (optional)' },
              ...games.map((g) => ({ value: g.id, label: (g.title ?? 'Pickup game') + ' · ' + g.home_score + '–' + g.away_score })),
            ]}
          />
        </div>
        <button type="submit" className="btn-brand h-10 min-h-0 w-full text-sm" disabled={videoBusy}>Post</button>
        <p className="text-xs text-muted">Saved on this device first, then synced in batches</p>
          </>
        )}
        {err && <p role="alert" className="text-xs text-danger">{err}</p>}
      </form>

      {visible.length === 0 ? (
        <div className="card space-y-2 text-center" data-testid="feed-empty">
          <p className="overline">Nothing here yet</p>
          <h2 className="text-base font-black">Be the first to post</h2>
          <p className="text-sm text-muted">
            Drop court updates, run times, or game recaps here. Posts save on this device, even offline.
          </p>
        </div>
      ) : (
        <ul className="space-y-4" aria-label="Posts">
          {visible.map((p, idx) => {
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
              <div key={p.id} className="space-y-4">
              <li className="card space-y-3" data-testid="feed-post">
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
                {p.body ? <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{p.body}</p> : null}
                {(p.video_duration_sec != null || p.video_url) && <FeedVideoPlayer post={p} />}
                {p.game_id && (
                  linked ? (
                    <Link to={'/games/' + p.game_id} className="flex items-center justify-between gap-3 rounded-2xl bg-surface-2 px-3.5 py-2.5">
                      <span className="min-w-0">
                        <span className="overline block">{gStatus === 'live' ? 'Live card' : gStatus === 'completed' ? 'Final' : 'Scheduled'}</span>
                        <span className="block truncate text-sm font-bold">{gTitle}</span>
                        <GameVerificationLabel game={linked} className="mt-1" />
                      </span>
                      <span className="shrink-0 text-lg font-black tabular-nums">{gHome} – {gAway}</span>
                    </Link>
                  ) : (
                    <div className="flex items-center justify-between gap-3 rounded-2xl bg-surface-2 px-3.5 py-2.5">
                      <span className="min-w-0">
                        <span className="overline block">{gStatus === 'live' ? 'Live card' : gStatus === 'completed' ? 'Final' : 'Game'}</span>
                        <span className="block truncate text-sm font-bold">{gTitle ?? 'Game'}</span>
                        <GameVerificationLabel game={null} className="mt-1" />
                      </span>
                      <span className="shrink-0 text-lg font-black tabular-nums">{gHome ?? 0} – {gAway ?? 0}</span>
                    </div>
                  )
                )}
                {mine && (
                  <div className="flex justify-end">
                    {confirmDelete === p.id ? (
                      <span className="flex items-center gap-2">
                        <button type="button" className="min-h-9 px-2 text-xs font-bold text-muted underline" onClick={() => setConfirmDelete(null)}>Cancel</button>
                        <button type="button" className="btn-ghost min-h-9 px-2.5 text-xs text-danger" onClick={() => void remove(p.id)}>Delete post</button>
                      </span>
                    ) : (
                      <button type="button" className="min-h-9 px-2 text-xs font-bold text-muted underline" onClick={() => setConfirmDelete(p.id)}
                        aria-label={'Delete your post: ' + p.body.slice(0, 40)}>
                        Delete
                      </button>
                    )}
                  </div>
                )}
              </li>
              {idx === 0 && (
                <li className="list-none">
                  <LiveAlertsOptIn mode="prompt" />
                </li>
              )}
              </div>
            )
          })}
        </ul>
      )}
    </section>
  )
}
