import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/dexie'
import { SheetModal } from './SheetModal'
import {
  formatHighlightDuration,
  HIGHLIGHT_ACCEPT,
  HIGHLIGHT_CAPTION_MAX,
  readHighlightDuration,
  uploadAndCreateHighlight,
  validateHighlightDuration,
  validateHighlightFile,
  type UploadStage,
} from '../lib/highlights'
import type { Highlight } from '../lib/types'

export function AddHighlightModal({
  open,
  userId,
  onClose,
  onCreated,
}: {
  open: boolean
  userId: string | null
  onClose: () => void
  onCreated?: (h: Highlight) => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [duration, setDuration] = useState<number | null>(null)
  const [caption, setCaption] = useState('')
  const [gameId, setGameId] = useState('')
  const [checking, setChecking] = useState(false)
  const [stage, setStage] = useState<UploadStage | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const recentGames = useLiveQuery(
    () => db.games.orderBy('played_at').reverse().limit(10).toArray(),
    [],
    [],
  )

  useEffect(() => {
    if (!previewUrl) return
    return () => URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  function reset() {
    setFile(null)
    setPreviewUrl(null)
    setDuration(null)
    setCaption('')
    setGameId('')
    setChecking(false)
    setStage(null)
    setErr(null)
  }

  function handleClose() {
    if (stage) return
    reset()
    onClose()
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0] ?? null
    setErr(null)
    setFile(null)
    setPreviewUrl(null)
    setDuration(null)
    if (!picked) return

    const fileErr = validateHighlightFile(picked)
    if (fileErr) {
      setErr(fileErr)
      return
    }

    setChecking(true)
    try {
      const secs = await readHighlightDuration(picked)
      const durErr = validateHighlightDuration(secs)
      if (durErr) {
        setErr(durErr)
        return
      }
      setFile(picked)
      setDuration(secs)
      setPreviewUrl(URL.createObjectURL(picked))
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Could not read that video clip.')
    } finally {
      setChecking(false)
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!file || duration == null) {
      setErr('Choose a video clip (15s max, 12 MB max).')
      return
    }
    setErr(null)
    try {
      const created = await uploadAndCreateHighlight({
        file,
        durationSeconds: duration,
        caption: caption || null,
        gameId: gameId || null,
        userId,
        onStage: setStage,
      })
      reset()
      onCreated?.(created)
      onClose()
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : 'Could not upload highlight.')
    } finally {
      setStage(null)
    }
  }

  const busy = Boolean(stage) || checking
  const stageLabel =
    stage === 'validating' ? 'Checking clip…' :
    stage === 'uploading' ? 'Uploading to cloud…' :
    stage === 'saving' ? 'Saving highlight…' : ''

  return (
    <SheetModal
      open={open}
      onClose={handleClose}
      ariaLabel="Add Highlight"
      testId="add-highlight-modal"
      panelClassName="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-bg p-4 pb-6 shadow-2xl sm:rounded-3xl"
    >
      <div className="flex items-center justify-between gap-2 pb-2">
        <h2 className="type-section">Add Highlight</h2>
        <button
          type="button"
          onClick={handleClose}
          disabled={Boolean(stage)}
          aria-label="Close Add Highlight"
          className="flex h-11 w-11 items-center justify-center rounded-full text-muted hover:bg-surface-2 hover:text-fg"
        >
          ✕
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3" noValidate>
        <div>
          <label className="block text-xs font-semibold text-muted">
            Video clip (15s max · 12 MB max)
            <input
              type="file"
              accept={HIGHLIGHT_ACCEPT}
              capture="environment"
              onChange={(e) => void handleFileChange(e)}
              disabled={busy}
              data-testid="highlight-file-input"
              className="mt-1.5 block w-full cursor-pointer rounded-xl bg-surface-2 px-3 py-2.5 text-xs text-fg file:mr-3 file:rounded-full file:border-0 file:bg-brand-fill file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-white"
            />
          </label>
          {checking && <p className="mt-1.5 text-xs text-muted">Reading clip length…</p>}
        </div>

        {previewUrl && duration != null && file && (
          <div className="space-y-1.5" data-testid="highlight-preview">
            <video
              src={previewUrl}
              controls
              playsInline
              muted
              preload="metadata"
              className="max-h-56 w-full rounded-2xl bg-black object-contain"
            />
            <p className="text-[11px] font-semibold text-muted tabular-nums">
              {formatHighlightDuration(duration)} · {(file.size / (1024 * 1024)).toFixed(1)} MB
            </p>
          </div>
        )}

        <label className="block text-xs font-semibold text-muted">
          Caption (optional)
          <textarea
            rows={2}
            maxLength={HIGHLIGHT_CAPTION_MAX}
            placeholder="Step-back 3 at Rowe Park…"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            disabled={busy}
            data-testid="highlight-caption-input"
            className="input mt-1 w-full resize-none text-sm font-normal"
          />
        </label>

        {recentGames.length > 0 && (
          <label className="block text-xs font-semibold text-muted">
            Link to a recent game (optional)
            <select
              value={gameId}
              onChange={(e) => setGameId(e.target.value)}
              disabled={busy}
              data-testid="highlight-game-select"
              className="input mt-1 min-h-11 w-full text-sm font-normal"
            >
              <option value="">No linked game</option>
              {recentGames.map((g) => (
                <option key={g.id} value={g.id}>
                  {(g.title?.trim() || 'Pickup game') + ' · ' + new Date(g.played_at).toLocaleDateString()}
                </option>
              ))}
            </select>
          </label>
        )}

        {stage && (
          <div className="space-y-1.5" data-testid="highlight-upload-progress" role="status" aria-live="polite">
            <p className="text-xs font-bold text-fg">{stageLabel}</p>
            <div className="h-2 w-full overflow-hidden rounded-full bg-surface-2">
              <div className="h-full w-2/3 animate-pulse rounded-full bg-brand-fill" />
            </div>
          </div>
        )}

        {err && (
          <p role="alert" data-testid="highlight-upload-error" className="text-xs font-semibold text-danger">
            {err}
          </p>
        )}

        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={handleClose}
            disabled={Boolean(stage)}
            className="btn-ghost min-h-11 flex-1 text-xs font-bold"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !file}
            data-testid="highlight-submit-btn"
            className="btn-brand min-h-11 flex-1 text-xs font-bold"
          >
            {stage ? 'Uploading…' : 'Post Highlight'}
          </button>
        </div>
      </form>
    </SheetModal>
  )
}
