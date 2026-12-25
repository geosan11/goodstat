import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getFeedVideoObjectUrl } from '../db/dexie'
import { formatFeedVideoDuration } from '../lib/feedVideo'
import type { LocalFeedPost } from '../db/dexie'

/** Inline 15s Feed video: poster first, muted, metadata preload, tap to play/pause. */
export function FeedVideoPlayer({ post }: { post: LocalFeedPost }) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const localBlob = useLiveQuery(() => db.feed_video_blobs.get(post.id), [post.id])
  const [src, setSrc] = useState<string | null>(post.video_url ?? null)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)

  useEffect(() => {
    let cancelled = false
    void getFeedVideoObjectUrl(post.id).then((url) => {
      if (cancelled) return
      if (url) setSrc(url)
      else setSrc(post.video_url ?? null)
    })
    return () => { cancelled = true }
  }, [post.id, post.video_url, localBlob?.post_id])

  const poster = post.video_poster_url || localBlob?.poster_data_url || undefined
  const duration = post.video_duration_sec ?? localBlob?.duration_sec ?? null

  async function togglePlay() {
    const el = videoRef.current
    if (!el) return
    if (el.paused) {
      try { await el.play() } catch { /* autoplay policies: stay paused */ }
    } else {
      el.pause()
    }
  }

  function toggleMute() {
    const el = videoRef.current
    const next = !muted
    setMuted(next)
    if (el) el.muted = next
  }

  if (!src && !poster) return null

  return (
    <div className="relative overflow-hidden rounded-2xl bg-black" data-testid="feed-video">
      <video
        ref={videoRef}
        className="aspect-[4/5] max-h-[480px] w-full bg-black object-cover"
        src={src ?? undefined}
        poster={poster}
        playsInline
        muted={muted}
        loop
        preload="metadata"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onClick={() => void togglePlay()}
      />
      {!playing && (
        <button
          type="button"
          className="absolute inset-0 flex items-center justify-center"
          aria-label="Play video"
          onClick={() => void togglePlay()}
        >
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/55 text-white shadow-lg">
            <svg className="ml-0.5 h-7 w-7" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <path d="M8 5.5v13l11-6.5-11-6.5z" />
            </svg>
          </span>
        </button>
      )}
      <button
        type="button"
        className="absolute bottom-2.5 left-2.5 min-h-9 rounded-full bg-black/65 px-3 text-[11px] font-bold text-white"
        aria-label={muted ? 'Unmute video' : 'Mute video'}
        onClick={(e) => { e.stopPropagation(); toggleMute() }}
      >
        {muted ? 'Unmute' : 'Mute'}
      </button>
      {duration != null && (
        <span
          className="absolute bottom-2.5 right-2.5 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-bold tabular-nums text-white"
          data-testid="feed-video-duration"
        >
          {formatFeedVideoDuration(duration)}
        </span>
      )}
    </div>
  )
}
