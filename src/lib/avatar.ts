/**
 * Client-side avatar resize/compress. Produces a small square data URL
 * (max 192x192, targeting <= ~30 KB) so the photo lives offline in Dexie and
 * syncs as profiles.avatar_url without a storage bucket.
 */

export const AVATAR_MAX_PX = 192
export const AVATAR_MAX_BYTES = 30 * 1024

export function dataUrlBytes(dataUrl: string): number {
  const i = dataUrl.indexOf(',')
  const b64 = i >= 0 ? dataUrl.slice(i + 1) : dataUrl
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding)
}

/** Center-crop square source rect. */
export function squareCrop(w: number, h: number): { sx: number; sy: number; size: number } {
  const size = Math.min(w, h)
  return { sx: Math.round((w - size) / 2), sy: Math.round((h - size) / 2), size }
}

async function loadImage(file: Blob): Promise<{ img: CanvasImageSource; w: number; h: number; done: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file)
      return { img: bmp, w: bmp.width, h: bmp.height, done: () => bmp.close() }
    } catch { /* fall through to <img> */ }
  }
  const url = URL.createObjectURL(file)
  const img = new Image()
  img.src = url
  await img.decode()
  return { img, w: img.naturalWidth, h: img.naturalHeight, done: () => URL.revokeObjectURL(url) }
}

export async function compressAvatar(file: Blob, maxPx = AVATAR_MAX_PX, maxBytes = AVATAR_MAX_BYTES): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Please choose an image file.')
  const { img, w, h, done } = await loadImage(file)
  try {
    const { sx, sy, size } = squareCrop(w, h)
    let px = Math.min(maxPx, size)
    for (;;) {
      const canvas = document.createElement('canvas')
      canvas.width = px
      canvas.height = px
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('Image processing is not supported on this device.')
      ctx.drawImage(img, sx, sy, size, size, 0, 0, px, px)
      for (const q of [0.82, 0.7, 0.58, 0.46, 0.35]) {
        let out = canvas.toDataURL('image/webp', q)
        if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', q)
        if (dataUrlBytes(out) <= maxBytes) return out
      }
      if (px <= 64) return canvas.toDataURL('image/jpeg', 0.3)
      px = Math.max(64, Math.round(px * 0.75))
    }
  } finally {
    done()
  }
}
