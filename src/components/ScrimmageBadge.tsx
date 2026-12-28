import { isDefaultScrimmage, scrimmageBadge } from '../lib/scrimmage'
import type { ScrimmageFormatSource } from '../lib/scrimmage'

/** Compact "3v3 · Half-court" pill. Hidden for default 5v5 full-court games so existing cards stay unchanged. */
export function ScrimmageBadge({ game, always = false, className = '' }: { game: ScrimmageFormatSource | null | undefined; always?: boolean; className?: string }) {
  if (!always && isDefaultScrimmage(game)) return null
  return (
    <span
      data-testid="scrimmage-badge"
      className={'inline-flex max-w-full items-center rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-bold leading-tight text-muted ' + className}
    >
      {scrimmageBadge(game)}
    </span>
  )
}
