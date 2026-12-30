import { db } from '../db/dexie'
import type { EventChecklistItem, EventOrganizer, EventRegistration, GoodstatEvent } from './types'
import { matchesOrganizerInvite, type UserIdentity } from './events'
import { LIST_PAGE_SIZE, readAscPage, type Page, type PageCursor } from './listPaging'

export type EventFilter = 'all' | 'open' | 'hosting' | 'registered'
export type EventScope = 'upcoming' | 'history'

export function isEventInHistory(ev: Pick<GoodstatEvent, 'status' | 'archived_at'>): boolean {
  return ev.status === 'completed' || Boolean(ev.archived_at)
}

export interface PagedEvent {
  id: string
  event: GoodstatEvent
  registrations: EventRegistration[]
  organizers: EventOrganizer[]
  checklist: EventChecklistItem[]
}

const eventDate = (e: GoodstatEvent) => e.event_date ?? ''

/**
 * Next page of events in the existing order (event_date ascending, id ascending tie-break),
 * with the active filter applied inside the paged set. Related rows are read per event via
 * the event_id indexes instead of loading the full registrations/organizers/checklist tables.
 */
export async function loadEventsPage(
  cursor: PageCursor | null,
  filter: EventFilter,
  uid: string | null,
  identity: UserIdentity,
  size = LIST_PAGE_SIZE,
  scope: EventScope = 'upcoming',
): Promise<Page<PagedEvent>> {
  let registeredIds: Set<string> | null = null
  if (filter === 'registered') {
    const regs = uid ? await db.event_registrations.where('user_id').equals(uid).toArray() : []
    registeredIds = new Set(regs.filter((r) => !r.deleted_at && r.payment_status !== 'refunded').map((r) => r.event_id))
  }
  const include = (ev: GoodstatEvent): boolean | Promise<boolean> => {
    if (ev.deleted_at) return false
    const inHistory = isEventInHistory(ev)
    if (scope === 'history' ? !inHistory : inHistory) return false
    if (filter === 'open') return ev.status === 'open'
    if (filter === 'registered') return Boolean(registeredIds?.has(ev.id))
    if (filter === 'hosting') {
      if (uid && ev.host_user_id === uid) return true
      return db.event_organizers.where('event_id').equals(ev.id).toArray().then((orgs) =>
        orgs.some((o) => !o.deleted_at && o.invite_status === 'accepted' && matchesOrganizerInvite(o, identity)),
      )
    }
    return true
  }

  // readAscPage's include is synchronous, so pre-filter hosting asynchronously by scanning candidates in pages.
  const matched: GoodstatEvent[] = []
  let scan: PageCursor | null = cursor
  let exhausted = false
  while (matched.length <= size && !exhausted) {
    const chunk = await readAscPage<GoodstatEvent>({
      table: db.events as unknown as Parameters<typeof readAscPage<GoodstatEvent>>[0]['table'],
      index: 'event_date',
      keyOf: eventDate,
      cursor: scan,
      size: size + 1,
    })
    for (const ev of chunk.items) {
      scan = { key: eventDate(ev), id: ev.id }
      if (await include(ev)) matched.push(ev)
      if (matched.length > size) break
    }
    if (matched.length > size) break
    if (chunk.done) exhausted = true
    else scan = chunk.cursor
  }
  const pageEvents = matched.slice(0, size)
  const items: PagedEvent[] = []
  for (const event of pageEvents) {
    const [registrations, organizers, checklist] = await Promise.all([
      db.event_registrations.where('event_id').equals(event.id).toArray(),
      db.event_organizers.where('event_id').equals(event.id).toArray(),
      db.event_checklist_items.where('event_id').equals(event.id).toArray(),
    ])
    items.push({ id: event.id, event, registrations, organizers, checklist })
  }
  const tail = pageEvents[pageEvents.length - 1]
  return {
    items,
    cursor: tail ? { key: eventDate(tail), id: tail.id } : cursor,
    done: matched.length <= size,
  }
}
