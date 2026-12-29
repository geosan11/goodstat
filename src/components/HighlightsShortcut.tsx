import { Link } from 'react-router-dom'

/** Compact quick-access pill that jumps to Highlights without adding a 6th nav tab. */
export function HighlightsShortcut({ className = '' }: { className?: string }) {
  return (
    <Link
      to="/highlights"
      data-testid="highlights-shortcut"
      className={'inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 text-xs font-bold text-brand transition-colors hover:bg-brand-soft ' + className}
    >
      <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <polygon points="5 3 19 12 5 21 5 3" />
      </svg>
      Highlights
    </Link>
  )
}
