import { Link } from 'react-router-dom'

/** Compact quick-access pill that jumps to Standings & Leaderboards. */
export function StandingsShortcut({ className = '' }: { className?: string }) {
  return (
    <Link
      to="/standings"
      data-testid="standings-shortcut"
      className={'inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 text-xs font-bold text-brand transition-colors hover:bg-brand-soft ' + className}
    >
      <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M7 4h10v5a5 5 0 0 1-10 0z" />
        <path d="M7 6H4.5a2.5 2.5 0 0 0 2.7 4M17 6h2.5a2.5 2.5 0 0 1-2.7 4" />
        <path d="M12 14v3.5M8.5 20h7M9.5 17.5h5" />
      </svg>
      Standings
    </Link>
  )
}
