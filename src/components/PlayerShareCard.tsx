import { useRef, useState } from 'react'
import { BrandMark } from './BrandMark'
import { compressAvatar } from '../lib/avatar'
import { formatHeightFtInCm } from '../lib/onboarding'
import { canvasToPngBlob, shareOrDownloadCard, triggerBlobDownload } from '../lib/shareCards'

export interface PlayerShareCardProps {
  name: string
  username?: string | null
  jerseyNumber?: number | null
  position?: string | null
  role?: string | null
  heightCm?: number | null
  weightKg?: number | null
  homeCourt?: string | null
  state?: string | null
  photoUrl?: string | null
  courtRank?: number | null
  stateRank?: number | null
  ppg?: number | null
  rpg?: number | null
  apg?: number | null
  onPhoto?: (dataUrl: string) => void | Promise<void>
}

function positive(n: number | null | undefined): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0
}

export function PlayerShareCard(props: PlayerShareCardProps) {
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const height = formatHeightFtInCm(props.heightCm)
  const weight = positive(props.weightKg) ? Math.round(props.weightKg) + ' kg' : null
  const ranks = [
    positive(props.courtRank) ? { label: 'Court rank', value: '#' + props.courtRank } : null,
    positive(props.stateRank) ? { label: 'State rank', value: '#' + props.stateRank } : null,
    positive(props.ppg) ? { label: 'PPG', value: props.ppg.toFixed(1) } : null,
    positive(props.rpg) ? { label: 'RPG', value: props.rpg.toFixed(1) } : null,
    positive(props.apg) ? { label: 'APG', value: props.apg.toFixed(1) } : null,
  ].filter((x): x is { label: string; value: string } => Boolean(x))

  const meta = [
    props.username ? '@' + props.username.replace(/^@/, '') : null,
    props.jerseyNumber != null ? '#' + props.jerseyNumber : null,
    props.position || null,
    props.role || null,
  ].filter(Boolean).join(' · ')

  async function onFile(file: File | undefined) {
    if (!file) return
    setBusy(true)
    setNote(null)
    try {
      const dataUrl = await compressAvatar(file)
      await props.onPhoto?.(dataUrl)
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'Could not use that photo.')
    } finally {
      setBusy(false)
    }
  }

  function caption(): string {
    return [props.name, meta, height, weight, props.homeCourt, props.state].filter(Boolean).join(' · ')
  }

  async function drawCard(): Promise<Blob> {
    const canvas = document.createElement('canvas')
    canvas.width = 1080
    canvas.height = 1350
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Could not draw the card.')
    const styles = getComputedStyle(document.documentElement)
    const brand = styles.getPropertyValue('--brand-fill').trim() || styles.getPropertyValue('--live').trim()
    const bg = styles.getPropertyValue('--surface').trim() || '#ffffff'
    const fg = styles.getPropertyValue('--fg').trim() || '#131313'
    const muted = styles.getPropertyValue('--muted').trim() || '#5c5b58'
    ctx.fillStyle = bg
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = brand
    ctx.fillRect(0, 0, canvas.width, 18)
    ctx.fillStyle = fg
    ctx.font = '800 64px sans-serif'
    ctx.fillText(props.name, 72, 220)
    ctx.fillStyle = muted
    ctx.font = '600 36px sans-serif'
    if (meta) ctx.fillText(meta, 72, 280)
    const line = [height, weight].filter(Boolean).join('   ')
    if (line) {
      ctx.fillStyle = fg
      ctx.font = '700 40px sans-serif'
      ctx.fillText(line, 72, 360)
    }
    const place = [props.homeCourt, props.state].filter(Boolean).join(' · ')
    if (place) {
      ctx.fillStyle = muted
      ctx.font = '600 34px sans-serif'
      ctx.fillText(place, 72, 420)
    }
    let y = 520
    for (const item of ranks) {
      ctx.fillStyle = muted
      ctx.font = '600 32px sans-serif'
      ctx.fillText(item.label, 72, y)
      ctx.fillStyle = fg
      ctx.font = '800 48px sans-serif'
      ctx.fillText(item.value, 420, y)
      y += 80
    }
    ctx.fillStyle = brand
    ctx.fillRect(72, 1180, 160, 10)
    ctx.fillStyle = fg
    ctx.font = '800 36px sans-serif'
    ctx.fillText('goodStat', 72, 1250)
    return canvasToPngBlob(canvas)
  }

  async function share() {
    setNote(null)
    try {
      const blob = await drawCard()
      const file = new File([blob], 'goodstat-player.png', { type: 'image/png' })
      const result = await shareOrDownloadCard(file, { title: props.name, text: caption() })
      if (result === 'downloaded') setNote('Card downloaded.')
    } catch {
      setNote('Could not share the card.')
    }
  }

  async function download() {
    try {
      const blob = await drawCard()
      triggerBlobDownload(blob, 'goodstat-player.png')
      setNote('Card downloaded.')
    } catch {
      setNote('Could not download the card.')
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(caption())
      setNote('Copied.')
    } catch {
      setNote('Could not copy.')
    }
  }

  return (
    <section className="card space-y-3" data-testid="player-share-card">
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-brand-fill text-[#131313]" data-testid="share-card-logo">
          <BrandMark className="h-9 w-9" title="goodStat" />
        </span>
        <p className="text-[13px] font-semibold text-muted">Player card</p>
      </div>

      <div className="flex items-center gap-3">
        <button
          type="button"
          className="relative h-16 w-16 shrink-0 overflow-hidden rounded-full border border-line bg-surface-2"
          onClick={() => fileRef.current?.click()}
          aria-label="Upload player photo"
        >
          {props.photoUrl ? (
            <img src={props.photoUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-xs font-bold text-muted">Photo</span>
          )}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="sr-only"
          aria-label="Player photo file"
          onChange={(e) => { void onFile(e.target.files?.[0]); e.currentTarget.value = '' }}
        />
        <div className="min-w-0">
          <p className="truncate text-[17px] font-extrabold text-fg">{props.name}</p>
          {meta && <p className="truncate text-[13px] font-semibold text-muted">{meta}</p>}
          <button type="button" className="link-quiet mt-1 inline-flex min-h-11 items-center text-xs" onClick={() => fileRef.current?.click()} disabled={busy}>
            {busy ? 'Saving photo…' : 'Upload photo'}
          </button>
        </div>
      </div>

      {(height || weight) && (
        <p className="text-[15px] font-semibold text-fg" data-testid="share-card-measures">
          {[height, weight].filter(Boolean).join(' · ')}
        </p>
      )}
      {(props.homeCourt || props.state) && (
        <p className="text-[13px] font-semibold text-muted">{[props.homeCourt, props.state].filter(Boolean).join(' · ')}</p>
      )}

      {ranks.length > 0 && (
        <div className="grid grid-cols-3 gap-2" data-testid="share-card-ranks">
          {ranks.map((item) => (
            <div key={item.label} className="rounded-xl bg-surface-2 px-2 py-2 text-center">
              <p className="text-base font-black tabular-nums text-fg">{item.value}</p>
              <p className="text-[11px] font-bold text-muted">{item.label}</p>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-3 gap-2">
        <button type="button" className="btn-brand min-h-11 text-xs" onClick={() => void share()}>Share</button>
        <button type="button" className="btn-ghost min-h-11 text-xs" onClick={() => void copy()}>Copy</button>
        <button type="button" className="btn-ghost min-h-11 text-xs" onClick={() => void download()}>Download</button>
      </div>
      {note && <p role="status" className="text-xs font-semibold text-muted">{note}</p>}
    </section>
  )
}
