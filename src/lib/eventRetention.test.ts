import { beforeEach, describe, expect, it } from 'vitest'
import {
  archiveEventLocal,
  archiveEventForActor,
  db,
  deleteEventForActor,
  deleteEventLocal,
  createEventLocal,
  registerForEventLocal,
  updateRegistrationPaymentLocal,
  issueEventTicketLocal,
  getEventRetentionState,
  loadEventsPage,
} from '../lib/eventTestExports'

describe('event deletion vs archive guard', () => {
  beforeEach(async () => {
    await db.delete()
    await db.open()
  })

  const host = { userId: 'host-1', email: 'host@example.com', handle: 'host' }
  const other = { userId: 'someone-else', email: 'other@example.com', handle: 'other' }

  async function makeEvent(title: string) {
    return createEventLocal({
      host_user_id: 'host-1',
      title,
      court_name: 'Rowe Park',
      event_date: '2099-01-01T09:00:00.000Z',
      registration_fee_ngn: 5000,
      max_players: 8,
    })
  }

  it('hard-deletes an empty draft event and queues the Supabase delete', async () => {
    const ev = await makeEvent('Empty Draft')
    const state = await getEventRetentionState(ev.id)
    expect(state).toMatchObject({ canDelete: true, wentThrough: false, archived: false, reasons: [] })

    // Unpaid registrations do not block deletion.
    await registerForEventLocal({ event_id: ev.id, user_id: 'p-1', player_name: 'Unpaid Player', jersey_size: 'L', preferred_position: 1 })
    expect((await getEventRetentionState(ev.id)).canDelete).toBe(true)

    await deleteEventForActor(ev.id, host)
    expect(await db.events.get(ev.id)).toBeUndefined()
    expect(await db.event_registrations.where('event_id').equals(ev.id).count()).toBe(0)
    expect(await db.event_checklist_items.where('event_id').equals(ev.id).count()).toBe(0)
    const queue = await db.sync_queue.toArray()
    expect(queue.some((q) => q.table === 'events' && q.op === 'delete' && q.record_id === ev.id)).toBe(true)
  })

  it('blocks hard deletion when there is a paid registration and archives to History instead', async () => {
    const ev = await makeEvent('Paid Cup')
    const reg = await registerForEventLocal({ event_id: ev.id, user_id: 'p-1', player_name: 'Paid Player', jersey_size: 'L', preferred_position: 1 })
    await updateRegistrationPaymentLocal({ registration_id: reg.id, payment_status: 'paid', actorUserId: 'host-1' })

    const state = await getEventRetentionState(ev.id)
    expect(state.canDelete).toBe(false)
    expect(state.wentThrough).toBe(true)
    expect(state.reasons).toContain('1 paid registration')

    await expect(deleteEventForActor(ev.id, host)).rejects.toThrow(/cannot be deleted/i)
    await expect(deleteEventLocal(ev.id)).rejects.toThrow('event_has_paid_or_logged_records')
    expect(await db.events.get(ev.id)).toBeTruthy()

    await archiveEventForActor(ev.id, host)
    const archived = await db.events.get(ev.id)
    expect(archived?.status).toBe('completed')
    expect(archived?.archived_at).toBeTruthy()
    const queue = await db.sync_queue.toArray()
    expect(queue.some((q) => q.table === 'events' && q.op === 'rpc' && q.payload.fn === 'archive_event')).toBe(true)

    // Moves out of Upcoming into History, preserving paid records.
    const upcoming = await loadEventsPage(null, 'all', 'host-1', host, 10, 'upcoming')
    expect(upcoming.items.map((i) => i.id)).not.toContain(ev.id)
    const history = await loadEventsPage(null, 'all', 'host-1', host, 10, 'history')
    expect(history.items.map((i) => i.id)).toContain(ev.id)
    expect(history.items.find((i) => i.id === ev.id)?.registrations.some((r) => r.payment_status === 'paid')).toBe(true)

    // Archived events cannot be deleted or made editable again.
    await expect(archiveEventLocal(ev.id)).resolves.toMatchObject({ status: 'completed' })
    await expect(deleteEventForActor(ev.id, host)).rejects.toThrow(/Archived events cannot be deleted/i)
  })

  it('blocks deletion when tickets were issued', async () => {
    const ev = await makeEvent('Ticketed Event')
    await issueEventTicketLocal({
      event_id: ev.id,
      user_id: 'buyer-1',
      attendee_name: 'Tunde',
      ticket_type: 'SPECTATOR_REG',
      amount_ngn: 1000,
      issuance_source: 'host_manual_override',
      issued_by: 'host-1',
    })
    const state = await getEventRetentionState(ev.id)
    expect(state.canDelete).toBe(false)
    expect(state.reasons).toContain('1 issued ticket')
    await expect(deleteEventLocal(ev.id)).rejects.toThrow('event_has_paid_or_logged_records')
  })

  it('blocks deletion when a bracket game has started/completed', async () => {
    const ev = await makeEvent('Played Event')
    const ts = new Date().toISOString()
    await db.bracket_matches.put({
      id: 'match-1',
      event_id: ev.id,
      round: 'r16',
      match_index: 0,
      tipoff_slot: null,
      team_a_id: null,
      team_a_name: 'Team A',
      team_a_seed: 1,
      team_b_id: null,
      team_b_name: 'Team B',
      team_b_seed: 16,
      score_a: null,
      score_b: null,
      status: 'live',
      winner_side: null,
      winner_team_id: null,
      winner_name: null,
      forfeited_side: null,
      linked_game_id: 'game-1',
      deleted_at: null,
      created_at: ts,
      updated_at: ts,
      _dirty: 1,
    })
    const state = await getEventRetentionState(ev.id)
    expect(state.canDelete).toBe(false)
    expect(state.reasons).toContain('1 started/completed game')
    await expect(deleteEventLocal(ev.id)).rejects.toThrow('event_has_paid_or_logged_records')
  })

  it('only lets the host delete and rejects non-organizers from archiving', async () => {
    const ev = await makeEvent('Host Only')
    await expect(deleteEventForActor(ev.id, other)).rejects.toThrow(/Only the event host/i)
    await expect(archiveEventForActor(ev.id, other)).rejects.toThrow(/Only the event host or an accepted organizer/i)
  })
})
