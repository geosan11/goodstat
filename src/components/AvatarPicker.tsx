import { useRef, useState } from 'react'
import { compressAvatar } from '../lib/avatar'

/** Optional profile photo: upload or camera snap, compressed on-device to a small data URL. */
export function AvatarPicker({
  value,
  onChange,
  compact = false,
}: {
  value: string | null
  onChange: (dataUrl: string | null) => void
  compact?: boolean
}) {
  const uploadRef = useRef<HTMLInputElement>(null)
  const cameraRef = useRef<HTMLInputElement>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleFile(file: File | undefined) {
    if (!file) return
    setBusy(true)
    setErr(null)
    try {
      onChange(await compressAvatar(file))
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not read that image.')
    } finally {
      setBusy(false)
      if (uploadRef.current) uploadRef.current.value = ''
      if (cameraRef.current) cameraRef.current.value = ''
    }
  }

  const size = compact ? 'h-14 w-14' : 'h-20 w-20'
  return (
    <div className="flex items-center gap-3" data-testid="avatar-picker">
      {value ? (
        <img src={value} alt="Profile photo" className={size + ' shrink-0 rounded-full border border-line object-cover'} />
      ) : (
        <div className={size + ' flex shrink-0 items-center justify-center rounded-full border border-dashed border-line bg-surface text-xl'} aria-hidden>🏀</div>
      )}
      <div className="flex min-w-0 flex-1 flex-wrap gap-2">
        <button type="button" className="btn-ghost min-h-11 px-3 text-xs font-bold" disabled={busy} onClick={() => uploadRef.current?.click()}>
          {value ? 'Change photo' : 'Upload photo'}
        </button>
        <button type="button" className="btn-ghost min-h-11 px-3 text-xs font-bold" disabled={busy} onClick={() => cameraRef.current?.click()}>
          Take photo
        </button>
        {value && (
          <button type="button" className="min-h-11 px-2 text-xs font-bold text-muted underline" onClick={() => onChange(null)}>
            Remove photo
          </button>
        )}
        <input ref={uploadRef} type="file" accept="image/*" className="hidden" aria-label="Upload profile photo"
          onChange={(e) => void handleFile(e.target.files?.[0])} />
        <input ref={cameraRef} type="file" accept="image/*" capture="user" className="hidden" aria-label="Take profile photo"
          onChange={(e) => void handleFile(e.target.files?.[0])} />
        {err && <p role="alert" className="w-full text-xs text-danger">{err}</p>}
      </div>
    </div>
  )
}
