import { archiveEventLocal, db, deleteEventLocal } from '../db/dexie'
import { matchesOrganizerInvite, type UserIdentity } from './events'
import { getSupabase, isSupabaseConfigured } from './supabase'
import type { GoodstatEvent } from './types'

export interface EventRetentionCounts {
  paidRegistrations: number
  paidTeamRegistrations: number
  issuedTickets: number
  loggedGames: number
}

export interface EventRetentionState {
  /** True only for draft/unstarted events with no paid records or logged games. */
  canDelete: boolean
  /** True when the event went through (paid records, tickets, logged games, or archived). */
  wentThrough: boolean
  archived: boolean
  reasons: string[]
  counts: EventRetentionCounts
}

function plural(n: number, singular: string): string {
  return n + ' ' + singular + (n === 1 ? '' : 's')
}

/**
 * Computes the delete-vs-archive decision for an event from local Dexie data plus
 * (when online) paid team registrations stored only in Supabase. The server RLS
 * policy + delete trigger remain the final authority.
 */
export async function getEventRetentionState(eventId: string): Promise<EventRetentionState> {
  const [event, regs, tickets, matches] = await Promise.all([
    db.events.get(eventId),
    db.event_registrations.where('event_id').equals(eventId).toArray(),
    db.tickets.where('event_id').equals(eventId).toArray(),
    db.bracket_matches.where('event_id').equals(eventId).toArray(),
  ])
  const paidRegistrations = regs.filter((r) => !r.deleted_at && r.payment_status === 'paid' && r.payment_method !== 'free').length
  const issuedTickets = tickets.filter((t) => !t.deleted_at).length
  const loggedGames = matches.filter((m) => !m.deleted_at && (m.linked_game_id !== null || m.status !== 'scheduled')).length

  let paidTeamRegistrations = 0
  if (isSupabaseConfigured) {
    try {
      const sb = getSupabase()
      if (sb) {
        const { count, error } = await sb
          .from('event_team_registrations')
          .select('id', { count: 'exact', head: true })
          .eq('event_id', eventId)
          .eq('payment_status', 'paid')
        if (!error && typeof count === 'number') paidTeamRegistrations = count
      }
    } catch {
      /* offline: local signals still apply; server guard remains authoritative */
    }
  }

  const archived = Boolean(event && (event.status === 'completed' || event.archived_at))
  const reasons: string[] = []
  if (paidRegistrations > 0) reasons.push(plural(paidRegistrations, 'paid registration'))
  if (paidTeamRegistrations > 0) reasons.push(plural(paidTeamRegistrations, 'paid team registration'))
  if (issuedTickets > 0) reasons.push(plural(issuedTickets, 'issued ticket'))
  if (loggedGames > 0) reasons.push(plural(loggedGames, 'started/completed game'))
  if (archived) reasons.push('Archived in Event History')

  const wentThrough = reasons.length > 0
  return {
    canDelete: !wentThrough,
    wentThrough,
    archived,
    reasons,
    counts: { paidRegistrations, paidTeamRegistrations, issuedTickets, loggedGames },
  }
}

export type RetentionActor = UserIdentity & { userId: string | null }

async function assertCanManageEvent(event: GoodstatEvent, actor: RetentionActor, opts: { hostOnly: boolean }): Promise<void> {
  if (opts.hostOnly && actor.userId && event.host_user_id === actor.userId) return
  if (!opts.hostOnly && actor.userId && event.host_user_id === actor.userId) return
  if (opts.hostOnly) throw new Error('Only the event host can delete this event.')
  const orgs = await db.event_organizers.where('event_id').equals(event.id).toArray()
  const isAcceptedOrg = orgs.some((o) => !o.deleted_at && o.invite_status === 'accepted' && matchesOrganizerInvite(o, actor))
  if (!isAcceptedOrg) {
    throw new Error(opts.hostOnly ? 'Only the event host can delete this event.' : 'Only the event host or an accepted organizer can archive this event.')
  }
}

/** Hard-deletes an empty draft/unstarted event after checking paid/logged records + host role. */
export async function deleteEventForActor(eventId: string, actor: RetentionActor): Promise<void> {
  const event = await db.events.get(eventId)
  if (!event || event.deleted_at) return
  await assertCanManageEvent(event, actor, { hostOnly: true })
  const state = await getEventRetentionState(eventId)
  if (state.archived) throw new Error('Archived events cannot be deleted.')
  if (state.wentThrough) {
    throw new Error('This event went through (' + state.reasons.join(', ') + ') and cannot be deleted. Archive it to History instead.')
  }
  await deleteEventLocal(eventId)
}

/** Archives a paid/completed event into read-only Event History (host or accepted organizer). */
export async function archiveEventForActor(eventId: string, actor: RetentionActor): Promise<void> {
  const event = await db.events.get(eventId)
  if (!event || event.deleted_at) return
  await assertCanManageEvent(event, actor, { hostOnly: false })
  await archiveEventLocal(eventId)
}
