/** 15-second Feed video posts: validation, duration labels, poster capture. */

export const FEED_VIDEO_MAX_SECONDS = 15.5
export const FEED_VIDEO_MAX_BYTES = 15 * 1024 * 1024
export const FEED_VIDEO_ACCEPT = 'video/mp4,video/webm,video/quicktime,video/*'
export const FEED_VIDEO_BUCKET = 'feed-videos'

export function validateFeedVideoDuration(duration: number): string | null {
  if (!Number.isFinite(duration) || duration <= 0) {
    return 'Could not read this clip’s length. Try another video.'
  }
  if (duration > FEED_VIDEO_MAX_SECONDS) {
    const shown = Math.round(duration)
    return 'Clips must be 15 seconds or shorter (yours is ' + shown + 's). Trim it to 15s and try again.'
  }
  return null
}

export function validateFeedVideoSize(bytes: number): string | null {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'That video file is empty.'
  if (bytes > FEED_VIDEO_MAX_BYTES) {
    const mb = (bytes / (1024 * 1024)).toFixed(1)
    return 'Videos must be 15 MB or smaller (yours is ' + mb + ' MB). Compress it and try again.'
  }
  return null
}

/** 0:07, 0:12, 0:15 */
export function formatFeedVideoDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const total = Math.round(sec)
  const m = Math.floor(total / 60)
  const r = total % 60
  return m + ':' + String(r).padStart(2, '0')
}

export function roundVideoDuration(sec: number): number {
  return Math.round(sec * 10) / 10
}

function loadVideo(url: string): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video')
    v.preload = 'metadata'
    v.muted = true
    v.playsInline = true
    const fail = () => reject(new Error('Could not read this video. Try an MP4 clip.'))
    v.onloadedmetadata = () => resolve(v)
    v.onerror = fail
    v.src = url
  })
}

export async function readVideoDuration(file: Blob): Promise<number> {
  const url = URL.createObjectURL(file)
  try {
    const v = await loadVideo(url)
    const d = v.duration
    v.removeAttribute('src')
    v.load()
    return d
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Lightweight JPEG poster (~0.2s frame, max width 720px, quality 0.75). */
export async function captureVideoPoster(file: Blob): Promise<string | null> {
  const url = URL.createObjectURL(file)
  try {
    const v = await loadVideo(url)
    const target = Math.min(0.2, Number.isFinite(v.duration) && v.duration > 0 ? v.duration / 2 : 0.2)
    await new Promise<void>((resolve) => {
      const done = () => resolve()
      v.onseeked = done
      try { v.currentTime = target } catch { resolve() }
      window.setTimeout(done, 2500)
    })
    const w = v.videoWidth || 720
    const h = v.videoHeight || 1280
    const scale = Math.min(1, 720 / w)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(w * scale))
    canvas.height = Math.max(1, Math.round(h * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
    v.removeAttribute('src')
    v.load()
    return canvas.toDataURL('image/jpeg', 0.75)
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function dataUrlToBlob(dataUrl: string): Blob | null {
  const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl)
  if (!m) return null
  const mime = m[1] || 'image/jpeg'
  const data = m[3] ?? ''
  if (m[2]) {
    const bin = atob(data)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new Blob([bytes], { type: mime })
  }
  return new Blob([decodeURIComponent(data)], { type: mime })
}

export function videoExtension(mime: string): string {
  if (mime.includes('webm')) return 'webm'
  if (mime.includes('quicktime')) return 'mov'
  return 'mp4'
}
