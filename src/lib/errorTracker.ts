import { db, newId, nowIso } from '../db/dexie'
import type { ErrorLogEntry } from './types'

const APP_VERSION = '0.3.0'
const MAX_LOCAL_ERRORS = 100

/**
 * Lightweight offline-first error tracker. Buffers client errors in Dexie
 * (capped at 100 rows) and flushes them in batches during normal sync.
 */
export async function logError(
  error: unknown,
  context: Record<string, unknown> = {},
  severity: ErrorLogEntry['severity'] = 'error',
): Promise<ErrorLogEntry> {
  const message = error instanceof Error
    ? error.message
    : typeof error === 'string'
      ? error
      : 'Unknown error'
  const stack = error instanceof Error && error.stack ? error.stack.slice(0, 1500) : undefined

  const entry: ErrorLogEntry = {
    id: newId(),
    user_id: null,
    source: 'client',
    severity,
    message: message.slice(0, 2000) || 'Unknown error',
    context: {
      ...context,
      ...(stack ? { stack } : {}),
      route: typeof window !== 'undefined' ? window.location.pathname : undefined,
      online: typeof navigator !== 'undefined' ? navigator.onLine : undefined,
    },
    app_version: APP_VERSION,
    created_at: nowIso(),
  }

  try {
    const count = await db.error_logs.count()
    if (count >= MAX_LOCAL_ERRORS) {
      const oldest = await db.error_logs.orderBy('created_at').limit(count - MAX_LOCAL_ERRORS + 1).primaryKeys()
      await db.error_logs.bulkDelete(oldest)
    }
    await db.error_logs.add(entry)
  } catch {
    // Never throw from the error logger itself.
  }
  return entry
}

let installed = false

export function installGlobalErrorHandlers() {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.addEventListener('error', (ev) => {
    void logError(ev.error ?? ev.message, { kind: 'window.error', filename: ev.filename, lineno: ev.lineno })
  })
  window.addEventListener('unhandledrejection', (ev) => {
    void logError(ev.reason, { kind: 'unhandledrejection' })
  })
}
