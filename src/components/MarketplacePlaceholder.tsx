import type { MarketplaceGroup } from '../lib/marketplace'

/** Clean styled placeholder shown when a listing has no photo. */
export function CategoryPlaceholder({ category, group, large = false }: { category: string; group: MarketplaceGroup; large?: boolean }) {
  const basketball = group !== 'gym'
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-brand-soft px-2 text-center text-brand" data-testid="listing-placeholder" aria-hidden>
      <svg className={large ? 'h-20 w-20' : 'h-10 w-10'} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        {basketball ? (
          <>
            <circle cx="12" cy="12" r="8.5" />
            <path d="M3.5 12h17M12 3.5v17M6 6c3 3.2 3 8.8 0 12M18 6c-3 3.2-3 8.8 0 12" />
          </>
        ) : (
          <>
            <path d="M6.5 8v8M17.5 8v8M3.5 9.5v5M20.5 9.5v5M6.5 12h11" />
          </>
        )}
      </svg>
      <span className={'max-w-full truncate font-bold ' + (large ? 'text-sm' : 'text-[10px]')}>{category}</span>
    </div>
  )
}
