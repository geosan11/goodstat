import { db, updateEventTicketNameLocal } from '../../db/dexie'
import { getSupabase } from '../../lib/supabase'

export async function renameOwnTicket(
  ticketId: string,
  name: string,
): Promise<'ok' | 'queued' | 'error'> {
  const trimmed = name.trim()
  if (trimmed.length < 1 || trimmed.length > 80) return 'error'

  const sb = getSupabase()
  if (sb && navigator.onLine) {
    const { error } = await sb.rpc('rename_own_ticket', {
      p_ticket_id: ticketId,
      p_name: trimmed,
    })
    if (error) return 'error'
    await db.tickets.update(ticketId, {
      attendee_name: trimmed,
      updated_at: new Date().toISOString(),
      _dirty: 0,
    })
    return 'ok'
  }

  await updateEventTicketNameLocal({ ticketId, attendeeName: trimmed })
  return 'queued'
}
