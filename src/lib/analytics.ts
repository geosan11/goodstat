import { db, newId, nowIso } from '../db/dexie'
import type { AnalyticsEventEntry, AnalyticsEventName } from './types'

const MAX_LOCAL_EVENTS = 500
const DEVICE_KEY = 'goodstat-device-id'

/**
 * Anonymous, device-local id used as a Weekly Active Loggers fallback for
 * events recorded before sign-in. Not linked to any identity; survives sign-out.
 */
export function getDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_KEY)
    if (existing) return existing
    const id = newId()
    localStorage.setItem(DEVICE_KEY, id)
    return id
  } catch {
    return 'no-storage'
  }
}

/**
 * Offline-first product analytics. Records core funnel events locally in Dexie
 * and flushes them in batches during normal sync (zero extra network requests).
 */
export async function trackEvent(
  eventName: AnalyticsEventName,
  properties: Record<string, unknown> = {},
): Promise<AnalyticsEventEntry> {
  const entry: AnalyticsEventEntry = {
    id: newId(),
    user_id: null,
    event_name: eventName,
    properties: { device_id: getDeviceId(), ...properties },
    device_id: getDeviceId(),
    client_ts: nowIso(),
  }
  try {
    const count = await db.analytics_events.count()
    if (count >= MAX_LOCAL_EVENTS) {
      const oldest = await db.analytics_events.orderBy('client_ts').limit(count - MAX_LOCAL_EVENTS + 1).primaryKeys()
      await db.analytics_events.bulkDelete(oldest)
    }
    await db.analytics_events.add(entry)
  } catch {
    // Analytics must never block court logging.
  }
  return entry
}
