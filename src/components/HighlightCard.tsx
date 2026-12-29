import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/dexie'
import { PlayerAvatar } from './PlayerAvatar'
import {
  deleteHighlight,
  formatHighlightDuration,
  getHighlightPublicUrl,
  recordHighlightShare,
  shareHighlight,
  toggleHighlightLike,
} from '../lib/highlights'
import type { Game, Highlight, Profile } from '../lib/types'

function formatAge(iso: string): string {
  const diffSec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  if (diffSec < 60) return 'just now'
  if (diffSec < 3600) return Math.floor(diffSec / 60) + 'm ago'
  if (diffSec < 86400) return Math.floor(diffSec / 3600) + 'h ago'
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function HighlightCard({
  highlight,
  author,
  linkedGame,
  currentUserId,
  onOpenComments,
}: {
  highlight: Highlight
  author?: Profile | null
  linkedGame?: Game | null
  currentUserId: string | null
  onOpenComments: (h: Highlight) => void
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [actionErr, setActionErr] = useState<string | null>(null)
  const [shareNote, setShareNote] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  const likes = useLiveQuery(
    () => db.highlight_likes.where('highlight_id').equals(highlight.id).toArray(),
    [highlight.id],
    [],
  )
  const commentCount = useLiveQuery(
    () => db.highlight_comments.where('highlight_id').equals(highlight.id).count(),
    [highlight.id],
    0,
  )
  const shareCount = useLiveQuery(
    () => db.highlight_shares.where('highlight_id').equals(highlight.id).count(),
    [highlight.id],
    0,
  )

  const liked = Boolean(currentUserId && likes.some((l) => l.user_id === currentUserId))
  const isOwner = Boolean(currentUserId && highlight.user_id === currentUserId)
  const authorName = author?.display_name?.trim() || (author?.handle ? '@' + author.handle : 'Hooper')
  const videoSrc = getHighlightPublicUrl(highlight.video_path, highlight.video_url)

  // Pause video automatically when it scrolls out of view.
  useEffect(() => {
    const el = videoRef.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting) && !el.paused) el.pause()
      },
      { threshold: 0.25 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [])

  async function handleLike() {
    if (!currentUserId) {
      setActionErr('Sign in to like highlights.')
      return
    }
    setActionErr(null)
    const res = await toggleHighlightLike(highlight.id, currentUserId)
    if (res.error) setActionErr(res.error)
  }

  async function handleShare() {
    setActionErr(null)
    const res = await shareHighlight(highlight, authorName)
    if (res.outcome === 'copied' || res.outcome === 'shared') {
      setShareNote(res.outcome === 'copied' ? 'Link copied' : 'Shared')
      window.setTimeout(() => setShareNote(null), 2000)
      if (currentUserId) {
        const rec = await recordHighlightShare(highlight.id, currentUserId)
        if (!rec.ok && rec.error) setActionErr(rec.error)
      }
    } else if (res.outcome === 'failed') {
      setActionErr('Could not copy link.')
    }
  }

  async function handleDelete() {
    if (!currentUserId || deleting) return
    setDeleting(true)
    setActionErr(null)
    try {
      const res = await deleteHighlight(highlight, currentUserId)
      if (res.error) setActionErr(res.error)
    } finally {
      setDeleting(false)
    }
  }

  return (
    <article className="card space-y-2.5" data-testid={'highlight-card-' + highlight.id}>
      <header className="flex items-center justify-between gap-2.5">
        <Link to={'/players/u:' + highlight.user_id} className="flex min-w-0 items-center gap-2.5">
          <PlayerAvatar name={authorName} avatarUrl={author?.avatar_url} size="sm" />
          <div className="min-w-0">
            <p className="truncate text-sm font-bold leading-tight text-fg">{authorName}</p>
            <p className="truncate text-[11px] text-muted">
              {author?.handle ? '@' + author.handle + ' · ' : ''}{formatAge(highlight.created_at)}
            </p>
          </div>
        </Link>
        <div className="flex shrink-0 items-center gap-1">
          {linkedGame && (
            <Link
              to={'/games/' + linkedGame.id}
              className="rounded-full bg-surface-2 px-2.5 py-1 text-[11px] font-semibold text-muted hover:text-fg"
            >
              {linkedGame.title?.trim() || 'Linked game'}
            </Link>
          )}
          {isOwner && (
            <button
              type="button"
              onClick={() => void handleDelete()}
              disabled={deleting}
              aria-label="Delete highlight"
              data-testid={'delete-highlight-' + highlight.id}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-xs font-semibold text-muted hover:bg-surface-2 hover:text-danger"
            >
              {deleting ? '…' : 'Delete'}
            </button>
          )}
        </div>
      </header>

      <div className="relative overflow-hidden rounded-2xl bg-black">
        {videoSrc ? (
          <video
            ref={videoRef}
            src={videoSrc}
            controls
            playsInline
            muted
            preload="metadata"
            data-testid="highlight-video"
            className="max-h-[420px] w-full bg-black object-contain"
          />
        ) : (
          <div className="flex aspect-[9/16] max-h-[320px] w-full items-center justify-center bg-surface-2 text-xs text-muted">
            Video unavailable offline
          </div>
        )}
        <span className="pointer-events-none absolute right-2.5 top-2.5 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-bold tabular-nums text-white">
          {formatHighlightDuration(highlight.duration_seconds)}
        </span>
      </div>

      {highlight.caption && (
        <p className="whitespace-pre-wrap break-words text-sm leading-snug text-fg" data-testid="highlight-caption">
          {highlight.caption}
        </p>
      )}

      <div className="flex items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void handleLike()}
            aria-pressed={liked}
            aria-label={liked ? 'Unlike highlight' : 'Like highlight'}
            data-testid="highlight-like-btn"
            className={
              'inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-bold transition-colors ' +
              (liked ? 'bg-brand-soft text-brand' : 'text-muted hover:bg-surface-2 hover:text-fg')
            }
          >
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill={liked ? 'currentColor' : 'none'}
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden
            >
              <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z" />
            </svg>
            <span className="tabular-nums" data-testid="highlight-like-count">{likes.length}</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenComments(highlight)}
            aria-label="Open comments"
            data-testid="highlight-comment-btn"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-bold text-muted transition-colors hover:bg-surface-2 hover:text-fg"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
            </svg>
            <span className="tabular-nums" data-testid="highlight-comment-count">{commentCount}</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => void handleShare()}
          aria-label="Share highlight"
          data-testid="highlight-share-btn"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-bold text-muted transition-colors hover:bg-surface-2 hover:text-fg"
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <circle cx="18" cy="5" r="3" />
            <circle cx="6" cy="12" r="3" />
            <circle cx="18" cy="19" r="3" />
            <line x1="8.59" y1="13.51" x2="15.42" y2="17.49" />
            <line x1="15.41" y1="6.51" x2="8.59" y2="10.49" />
          </svg>
          <span className="tabular-nums" data-testid="highlight-share-count">{shareCount}</span>
          {shareNote && <span className="text-[11px] text-brand">{shareNote}</span>}
        </button>
      </div>

      {actionErr && (
        <p role="alert" className="text-xs font-semibold text-danger" data-testid="highlight-action-error">
          {actionErr}
        </p>
      )}
    </article>
  )
}
