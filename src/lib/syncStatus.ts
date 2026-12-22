export interface SyncStatusInput {
  configured: boolean
  signedIn: boolean
  online: boolean
  busy: boolean
  pending: number
  paused: boolean
}

export interface SyncStatusView {
  label: string
  tone: 'muted' | 'warn' | 'ok' | 'live'
  canRetry: boolean
}

const plural = (n: number) => n + (n === 1 ? ' event' : ' events')

/** Calm, exact sync state wording for the header pill. */
export function formatSyncStatus(i: SyncStatusInput): SyncStatusView {
  if (i.busy) return { label: 'Syncing…', tone: 'warn', canRetry: false }
  if (!i.configured) {
    return { label: i.pending > 0 ? 'Local · ' + plural(i.pending) + ' saved' : 'Local only', tone: 'muted', canRetry: false }
  }
  if (!i.online) {
    return {
      label: i.pending > 0 ? 'Offline · ' + plural(i.pending) + ' saved locally' : 'Offline · all saved locally',
      tone: 'muted',
      canRetry: false,
    }
  }
  if (i.paused && i.signedIn) {
    return { label: 'Sync paused — tap to retry', tone: 'live', canRetry: true }
  }
  if (!i.signedIn) {
    return { label: i.pending > 0 ? 'Saved locally · ' + i.pending + ' waiting for sign-in' : 'Saved locally', tone: 'muted', canRetry: false }
  }
  if (i.pending > 0) return { label: i.pending + ' pending · tap to sync', tone: 'warn', canRetry: true }
  return { label: 'All synced', tone: 'ok', canRetry: false }
}
