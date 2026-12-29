/** Bottom sentinel for batch-loaded lists: triggers the next page near the bottom and shows a small loading hint. */
export function ListLoadMore({ sentinelRef, loadingMore, done, testId = 'list-load-more' }: {
  sentinelRef: (node: Element | null) => void
  loadingMore: boolean
  done: boolean
  testId?: string
}) {
  if (done) return null
  return (
    <div ref={sentinelRef} data-testid={testId} aria-live="polite" className="flex min-h-8 items-center justify-center py-2 text-xs font-semibold text-muted">
      {loadingMore ? 'Loading more…' : ''}
    </div>
  )
}
