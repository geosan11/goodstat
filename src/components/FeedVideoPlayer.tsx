import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getFeedVideoObjectUrl } from '../db/dexie'
import { formatFeedVideoDuration } from '../lib/feedVideo'
import type { LocalFeedPost } from '../db/dexie'

async function downloadVideo(postId: string, fallbackUrl: string | null) {
  try {
    const url = await getFeedVideoObjectUrl(postId)
    const blobUrl = url ?? fallbackUrl
    if (!blobUrl) return
    const a = document.createElement('a')
    a.href = blobUrl
    a.download = `goodstat-${postId}.mp4`
    document.body.appendChild(a)
    a.click()
    a.remove()
  } catch {
    /* download failed */
  }
}

/** Inline 15s Feed video: poster first, muted, metadata preload, tap to play/pause. */
export function FeedVideoPlayer({ post }: { post: LocalFeedPost }) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const localBlob = useLiveQuery(() => db.feed_video_blobs.get(post.id), [post.id])
  const [src, setSrc] = useState<string | null>(post.video_url ?? null)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)
  const [progress, setProgress] = useState(0)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    setFailed(false)
    setProgress(0)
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
    if (!el || failed) return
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
      {failed ? (
        <div
          className="flex aspect-[4/5] max-h-[320px] w-full flex-col items-center justify-center gap-2 bg-surface-2 px-4 text-center"
          role="status"
          data-testid="feed-video-error"
        >
          <p className="text-sm font-bold text-fg">Video unavailable</p>
          <p className="text-xs text-muted">This 15s clip could not be loaded on this device.</p>
        </div>
      ) : (
        <>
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
            onTimeUpdate={(e) => {
              const el = e.currentTarget
              if (el.duration && Number.isFinite(el.duration) && el.duration > 0) {
                setProgress(Math.min(100, Math.max(0, (el.currentTime / el.duration) * 100)))
              }
            }}
            onError={() => { setPlaying(false); setFailed(true) }}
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
            className="absolute bottom-3 left-2.5 inline-flex min-h-12 min-w-12 items-center justify-center rounded-full bg-black/65 px-3.5 text-xs font-bold text-white"
            aria-label={muted ? 'Unmute video' : 'Mute video'}
            onClick={(e) => { e.stopPropagation(); toggleMute() }}
          >
            {muted ? 'Unmute' : 'Mute'}
          </button>
          <button
            type="button"
            className="absolute bottom-3 right-2.5 inline-flex min-h-12 min-w-12 items-center justify-center rounded-full bg-black/65 px-3 text-xs font-bold text-white"
            aria-label="Download video"
            onClick={(e) => { e.stopPropagation(); void downloadVideo(post.id, src) }}
          >
            <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
          </button>
          {duration != null && (
            <span
              className="absolute bottom-3 right-2.5 rounded-full bg-black/65 px-2.5 py-1 text-xs font-bold tabular-nums text-white"
              data-testid="feed-video-duration"
            >
              {formatFeedVideoDuration(duration)}
            </span>
          )}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-white/20" aria-hidden>
            <div className="h-full bg-white transition-[width] duration-150" style={{ width: progress + '%' }} />
          </div>
        </>
      )}
    </div>
  )
}
