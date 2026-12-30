import { useRef, useState, type ChangeEvent } from 'react'
import { EVENT_BANNER_ACCEPT, EVENT_BANNER_HINT, prepareEventBanner } from '../lib/eventBanner'

interface Props {
  value: string | null
  onChange: (url: string | null) => void | Promise<void>
  userId?: string | null
  /** Hide the inline preview (e.g. when the page already shows the banner as a hero). */
  showPreview?: boolean
  label?: string
}

/** Optional event banner / flyer picker with preview, replace and remove. */
export function EventBannerField({ value, onChange, userId, showPreview = true, label = 'Event banner / flyer (optional)' }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [localOnlyNotice, setLocalOnlyNotice] = useState(false)

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setError(null)
    setLocalOnlyNotice(false)
    setBusy(true)
    try {
      const result = await prepareEventBanner(file, { userId })
      await onChange(result.url)
      if (result.source === 'local') setLocalOnlyNotice(true)
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : 'Could not use that image.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div data-testid="event-banner-field" className="space-y-2">
      <div>
        <span className="block text-xs font-semibold text-muted">{label}</span>
        <p className="mt-0.5 text-[11px] text-muted">{EVENT_BANNER_HINT}</p>
      </div>
      {value && showPreview && (
        <img
          src={value}
          alt="Event banner preview"
          data-testid="event-banner-preview"
          className="aspect-[16/9] w-full rounded-xl object-cover"
        />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
          data-testid="event-banner-pick"
          className="btn-ghost inline-flex min-h-[36px] items-center px-3 text-xs"
        >
          {busy ? 'Uploading…' : value ? 'Replace banner' : 'Upload banner'}
        </button>
        {value && (
          <button
            type="button"
            disabled={busy}
            onClick={() => { setError(null); setLocalOnlyNotice(false); void onChange(null) }}
            data-testid="event-banner-remove"
            className="btn-ghost inline-flex min-h-[36px] items-center px-3 text-xs"
          >
            Remove
          </button>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={EVENT_BANNER_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose event banner image"
        data-testid="event-banner-input"
        onChange={handleFile}
      />
      {localOnlyNotice && (
        <p role="status" data-testid="event-banner-local-notice" className="text-[11px] font-semibold text-warn">
          Saved on this device only — sign in online (with the event-banners bucket enabled) to share this banner with others.
        </p>
      )}
      {error && <p role="alert" data-testid="event-banner-error" className="text-xs font-semibold text-danger">{error}</p>}
    </div>
  )
}
