import type {
  BracketMatch,
  EventRegistration,
  EventStaff,
  EventTicket,
  GoodstatEvent,
  ScanMode,
  ScanOutcome,
  TicketPassType,
} from './types'
import { normalizeContact, type UserIdentity } from './events'
import { formatBracketStatusLabel, ROUND_SHORT_LABELS, sortBracketMatches } from './bracket'

export const TOURNAMENT_TEAM_CAP = 16
/** Dynamic prize pot share of collected paid team entry fees (adjustable constant). */
export const TOURNAMENT_PRIZE_POT_SHARE = 0.5

export const SPECTATOR_REG_PRICE_NGN = 1000
export const SPECTATOR_VIP_PRICE_NGN = 2500
export const SNACK_PACK_PRICE_NGN = 2000

export const TICKET_TIER_LABELS: Record<TicketPassType, string> = {
  TEAM: 'TEAM',
  SPECTATOR_REG: 'REG',
  SPECTATOR_VIP: 'VIP',
  SNACK_PACK: 'SNACK',
}

export const TICKET_TIER_FULL_NAMES: Record<TicketPassType, string> = {
  TEAM: 'Team Entry Pass',
  SPECTATOR_REG: 'Regular Spectator',
  SPECTATOR_VIP: 'VIP / Elevated Seating',
  SNACK_PACK: 'Player Fuel Pack',
}

export const VALID_PASS_TYPES: readonly TicketPassType[] = [
  'TEAM',
  'SPECTATOR_REG',
  'SPECTATOR_VIP',
  'SNACK_PACK',
] as const

/** Exact QR pass payload format: GS|<eventId>|<ticketId>|<type> */
export function buildQrPayload(eventId: string, ticketId: string, ticketType: TicketPassType): string {
  return 'GS|' + eventId + '|' + ticketId + '|' + ticketType
}

export interface ParsedQrPayload {
  eventId: string
  ticketId: string
  ticketType: TicketPassType
}

/** Parse and validate the exact GS|<eventId>|<ticketId>|<type> QR payload string. */
export function parseQrPayload(raw: string): ParsedQrPayload | null {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('GS|')) return null
  const parts = trimmed.split('|')
  if (parts.length !== 4) return null
  const [, eventId, ticketId, ticketType] = parts
  if (!eventId || !ticketId) return null
  if (!VALID_PASS_TYPES.includes(ticketType as TicketPassType)) return null
  return {
    eventId,
    ticketId,
    ticketType: ticketType as TicketPassType,
  }
}

export interface TournamentProgressSummary {
  paidTeams: number
  pendingTeams: number
  maxTeams: number
  pct: number
  collectedTeamFeesNgn: number
  dynamicPrizePotNgn: number
  targetPrizePotNgn: number
}

/**
 * Compute paid team progress (X/16) and dynamic prize pot (50% of collected team entry fees).
 * Strictly counts ONLY team registrations — spectator tickets NEVER count here.
 */
export function computeTournamentProgress(
  event: Pick<GoodstatEvent, 'registration_fee_ngn' | 'max_players'>,
  registrations: readonly EventRegistration[],
): TournamentProgressSummary {
  const maxTeams = Math.min(TOURNAMENT_TEAM_CAP, Math.max(1, Math.round(event.max_players || TOURNAMENT_TEAM_CAP)))
  const active = registrations.filter((r) => !r.deleted_at && r.payment_status !== 'refunded')
  let paidTeams = 0
  let pendingTeams = 0
  let collectedTeamFeesNgn = 0
  for (const r of active) {
    if (r.payment_status === 'paid') {
      paidTeams += 1
      collectedTeamFeesNgn += Math.max(0, Math.round(r.amount_ngn || 0))
    } else if (r.payment_status === 'pending') {
      pendingTeams += 1
    }
  }
  const pct = Math.min(100, Math.round((paidTeams / maxTeams) * 100))
  const dynamicPrizePotNgn = Math.round(collectedTeamFeesNgn * TOURNAMENT_PRIZE_POT_SHARE)
  const targetPrizePotNgn = Math.round(Math.max(0, event.registration_fee_ngn || 0) * maxTeams * TOURNAMENT_PRIZE_POT_SHARE)

  return {
    paidTeams,
    pendingTeams,
    maxTeams,
    pct,
    collectedTeamFeesNgn,
    dynamicPrizePotNgn,
    targetPrizePotNgn,
  }
}

export interface OfflineValidationResult {
  outcome: ScanOutcome
  message: string
  ticket: EventTicket | null
  usedAt?: string | null
}

/**
 * Strictly offline-first pass validation against local Dexie tickets.
 * Accepts full GS|<eventId>|<ticketId>|<type> payload OR raw ticketId fallback.
 */
export function validatePassOffline(input: {
  code: string
  eventId: string
  mode: ScanMode
  tickets: readonly EventTicket[]
}): OfflineValidationResult {
  const raw = input.code.trim()
  if (!raw) {
    return { outcome: 'invalid', message: 'Invalid Pass', ticket: null }
  }

  const parsed = parseQrPayload(raw)
  if (parsed && parsed.eventId !== input.eventId) {
    return { outcome: 'invalid', message: 'Invalid Pass', ticket: null }
  }

  const activeTickets = input.tickets.filter((t) => !t.deleted_at && t.event_id === input.eventId)
  const ticket = activeTickets.find((t) => {
    if (t.payload === raw) return true
    if (parsed && t.id === parsed.ticketId && t.ticket_type === parsed.ticketType) return true
    if (!parsed && t.id.toLowerCase() === raw.toLowerCase()) return true
    return false
  }) ?? null

  if (!ticket || ticket.payment_status !== 'paid') {
    return { outcome: 'invalid', message: 'Invalid Pass', ticket: null }
  }

  if (input.mode === 'gate') {
    if (ticket.ticket_type === 'SNACK_PACK') {
      return {
        outcome: 'not_eligible',
        message: 'Snack-Only Pass (Not Gate Entry)',
        ticket,
      }
    }
    if (ticket.gate_checked_in) {
      return {
        outcome: 'already_used',
        message: 'Already Checked In',
        ticket,
        usedAt: ticket.gate_checked_in_at,
      }
    }
    return {
      outcome: 'valid',
      message: 'Gate Check-In Approved',
      ticket,
    }
  }

  const snackEligible = ticket.ticket_type === 'SNACK_PACK' || ticket.has_snack_pack
  if (!snackEligible) {
    return {
      outcome: 'not_eligible',
      message: 'No Snack Pack on Pass',
      ticket,
    }
  }
  if (ticket.snack_redeemed) {
    return {
      outcome: 'already_used',
      message: 'Snack Already Redeemed',
      ticket,
      usedAt: ticket.snack_redeemed_at,
    }
  }
  return {
    outcome: 'valid',
    message: 'Fuel Pack Approved',
    ticket,
  }
}

/** Format an ISO timestamp in Africa/Lagos (WAT, UTC+1) for clear duplicate-scan feedback. */
export function formatLagosTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'earlier'
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return iso
  try {
    return new Intl.DateTimeFormat('en-NG', {
      timeZone: 'Africa/Lagos',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }).format(new Date(ms)) + ' WAT'
  } catch {
    return new Date(ms).toISOString()
  }
}

/** True if the user matches an assigned EventStaff row (by userId, email, or handle). */
export function matchesEventStaff(
  staff: Pick<EventStaff, 'staff_user_id' | 'staff_contact' | 'deleted_at'>,
  identity: UserIdentity,
): boolean {
  if (staff.deleted_at) return false
  if (identity.userId && staff.staff_user_id && staff.staff_user_id === identity.userId) return true
  const target = normalizeContact(staff.staff_contact)
  if (!target) return false
  if (identity.email && normalizeContact(identity.email) === target) return true
  if (identity.handle && normalizeContact(identity.handle) === target) return true
  return false
}

function csvCell(value: string | number | boolean | null | undefined): string {
  const str = value == null ? '' : String(value)
  if (/[",\r\n]/.test(str)) {
    return '"' + str.replace(/"/g, '""') + '"'
  }
  return str
}

function csvRow(cells: readonly (string | number | boolean | null | undefined)[]): string {
  return cells.map(csvCell).join(',')
}

/**
 * 100% offline emergency CSV backup: Paid Teams, Paid Spectator/Snack Passes, and 16-Team Bracket.
 */
export function buildTournamentBackupCsv(input: {
  event: Pick<GoodstatEvent, 'title' | 'event_code' | 'event_date' | 'court_name'>
  registrations: readonly EventRegistration[]
  tickets: readonly EventTicket[]
  matches: readonly BracketMatch[]
}): string {
  const lines: string[] = []
  lines.push(csvRow(['SECTION', 'COL1', 'COL2', 'COL3', 'COL4', 'COL5', 'COL6', 'COL7', 'COL8']))
  lines.push(csvRow(['EVENT', input.event.event_code, input.event.title, input.event.court_name, input.event.event_date, '', '', '', '']))

  lines.push(csvRow(['PAID_TEAMS', 'Slot', 'RegNumber', 'TeamOrPlayer', 'AmountNGN', 'PaidAt', 'PaymentMethod', 'Reference', '']))
  const paidTeams = input.registrations
    .filter((r) => !r.deleted_at && r.payment_status === 'paid')
    .sort((a, b) => (a.paid_at ?? a.created_at).localeCompare(b.paid_at ?? b.created_at))
  paidTeams.forEach((r, idx) => {
    lines.push(csvRow([
      'TEAM',
      idx + 1,
      r.registration_number,
      r.player_name,
      r.amount_ngn,
      r.paid_at ?? '',
      r.payment_method,
      r.payment_reference ?? '',
      '',
    ]))
  })

  lines.push(csvRow(['PAID_PASSES', 'TicketType', 'AttendeeName', 'AmountNGN', 'HasSnackPack', 'GateCheckedIn', 'GateCheckedInAt', 'SnackRedeemed', 'Payload']))
  const paidTickets = input.tickets
    .filter((t) => !t.deleted_at && t.payment_status === 'paid')
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
  for (const t of paidTickets) {
    lines.push(csvRow([
      'PASS',
      t.ticket_type,
      t.attendee_name,
      t.amount_ngn,
      t.has_snack_pack ? 'YES' : 'NO',
      t.gate_checked_in ? 'YES' : 'NO',
      t.gate_checked_in_at ?? '',
      t.snack_redeemed ? 'YES' : 'NO',
      t.payload,
    ]))
  }

  lines.push(csvRow(['BRACKET', 'Round', 'Match', 'TipoffSlot', 'TeamA', 'TeamB', 'Score', 'Status', 'Winner']))
  for (const m of sortBracketMatches(input.matches)) {
    const score = m.score_a != null && m.score_b != null ? m.score_a + '-' + m.score_b : ''
    lines.push(csvRow([
      'MATCH',
      ROUND_SHORT_LABELS[m.round],
      m.match_index + 1,
      m.tipoff_slot ?? '',
      m.team_a_name ?? 'TBD',
      m.team_b_name ?? 'TBD',
      score,
      formatBracketStatusLabel(m.status),
      m.winner_name ?? '',
    ]))
  }

  return lines.join('\r\n')
}
