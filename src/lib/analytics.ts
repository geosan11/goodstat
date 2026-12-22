import { db, newId, nowIso } from '../db/dexie'
import type { AnalyticsEventEntry, AnalyticsEventName } from './types'

const MAX_LOCAL_EVENTS = 500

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
    properties,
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
