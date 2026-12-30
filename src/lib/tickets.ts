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
import { hmacSha256Hex, randomHexSecret, timingSafeEqualString } from './hmac'

export const TOURNAMENT_TEAM_CAP = 16
/** Dynamic prize pot share of collected paid team entry fees (adjustable constant). */
export const TOURNAMENT_PRIZE_POT_SHARE = 0.5

export const SPECTATOR_REG_PRICE_NGN = 1000
export const SPECTATOR_VIP_PRICE_NGN = 2500
export const SNACK_PACK_PRICE_NGN = 2000

export type PurchasableTicketTier = 'SPECTATOR_REG' | 'SPECTATOR_VIP' | 'SNACK_PACK'
export const PURCHASABLE_TICKET_TIERS: readonly PurchasableTicketTier[] = ['SPECTATOR_REG', 'SPECTATOR_VIP', 'SNACK_PACK']
export const TICKET_TIER_PRICES_NGN: Record<PurchasableTicketTier, number> = {
  SPECTATOR_REG: SPECTATOR_REG_PRICE_NGN,
  SPECTATOR_VIP: SPECTATOR_VIP_PRICE_NGN,
  SNACK_PACK: SNACK_PACK_PRICE_NGN,
}
/** Per-order limit per tier (server + UI enforce the same value). */
export const MAX_TICKETS_PER_TIER_PER_ORDER = 10
/** Fallback stock caps when an event row has no explicit caps (matches migration 0028 defaults). */
export const DEFAULT_TICKET_STOCK_CAPS: Record<PurchasableTicketTier, number> = {
  SPECTATOR_REG: 100,
  SPECTATOR_VIP: 50,
  SNACK_PACK: 100,
}

export function isPurchasableTicketTier(value: unknown): value is PurchasableTicketTier {
  return value === 'SPECTATOR_REG' || value === 'SPECTATOR_VIP' || value === 'SNACK_PACK'
}

export interface TicketPriceEventCaps {
  ticket_price_reg_ngn?: number | null
  ticket_price_vip_ngn?: number | null
  ticket_price_snack_ngn?: number | null
}

function resolveTicketPriceNgn(value: number | null | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : fallback
}

/** Per-event editable ticket prices (NGN), falling back to the shipped defaults. */
export function eventTicketTierPrices(ev: TicketPriceEventCaps): Record<PurchasableTicketTier, number> {
  return {
    SPECTATOR_REG: resolveTicketPriceNgn(ev.ticket_price_reg_ngn, SPECTATOR_REG_PRICE_NGN),
    SPECTATOR_VIP: resolveTicketPriceNgn(ev.ticket_price_vip_ngn, SPECTATOR_VIP_PRICE_NGN),
    SNACK_PACK: resolveTicketPriceNgn(ev.ticket_price_snack_ngn, SNACK_PACK_PRICE_NGN),
  }
}

export interface TicketStockEventCaps {
  ticket_cap_reg?: number | null
  ticket_cap_vip?: number | null
  ticket_cap_snack?: number | null
}

export function eventTicketStockCaps(ev: TicketStockEventCaps): Record<PurchasableTicketTier, number> {
  return {
    SPECTATOR_REG: typeof ev.ticket_cap_reg === 'number' && ev.ticket_cap_reg >= 0 ? ev.ticket_cap_reg : DEFAULT_TICKET_STOCK_CAPS.SPECTATOR_REG,
    SPECTATOR_VIP: typeof ev.ticket_cap_vip === 'number' && ev.ticket_cap_vip >= 0 ? ev.ticket_cap_vip : DEFAULT_TICKET_STOCK_CAPS.SPECTATOR_VIP,
    SNACK_PACK: typeof ev.ticket_cap_snack === 'number' && ev.ticket_cap_snack >= 0 ? ev.ticket_cap_snack : DEFAULT_TICKET_STOCK_CAPS.SNACK_PACK,
  }
}

/** Count non-deleted, non-refunded issued tickets per purchasable tier. */
export function countIssuedTicketsByTier(
  tickets: readonly Pick<EventTicket, 'ticket_type' | 'has_snack_pack' | 'deleted_at' | 'payment_status'>[],
): Record<PurchasableTicketTier, number> {
  const counts: Record<PurchasableTicketTier, number> = { SPECTATOR_REG: 0, SPECTATOR_VIP: 0, SNACK_PACK: 0 }
  for (const t of tickets) {
    if (t.deleted_at || t.payment_status === 'refunded') continue
    if (t.ticket_type === 'SPECTATOR_REG') counts.SPECTATOR_REG++
    else if (t.ticket_type === 'SPECTATOR_VIP') counts.SPECTATOR_VIP++
    if (t.ticket_type === 'SNACK_PACK' || t.has_snack_pack) counts.SNACK_PACK++
  }
  return counts
}

export function eventTicketStockRemaining(
  ev: TicketStockEventCaps,
  tickets: readonly Pick<EventTicket, 'ticket_type' | 'has_snack_pack' | 'deleted_at' | 'payment_status'>[],
): Record<PurchasableTicketTier, number> {
  const caps = eventTicketStockCaps(ev)
  const issued = countIssuedTicketsByTier(tickets)
  return {
    SPECTATOR_REG: Math.max(0, caps.SPECTATOR_REG - issued.SPECTATOR_REG),
    SPECTATOR_VIP: Math.max(0, caps.SPECTATOR_VIP - issued.SPECTATOR_VIP),
    SNACK_PACK: Math.max(0, caps.SNACK_PACK - issued.SNACK_PACK),
  }
}

/** Expand `{ tier, qty }` order items into one entry per ticket (items order preserved). */
export function expandTicketOrderItems(items: readonly { tier: PurchasableTicketTier; qty: number }[]): PurchasableTicketTier[] {
  const out: PurchasableTicketTier[] = []
  for (const item of items) {
    for (let i = 0; i < item.qty; i++) out.push(item.tier)
  }
  return out
}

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

/** Base message signed into the QR HMAC (no trailing hmac segment). */
export function buildQrMessage(eventId: string, ticketId: string, ticketType: TicketPassType): string {
  return 'GS|' + eventId + '|' + ticketId + '|' + ticketType
}

/** Exact QR pass payload format: GS|<eventId>|<ticketId>|<type>|<hmac> */
export function buildQrPayload(
  eventId: string,
  ticketId: string,
  ticketType: TicketPassType,
  hmacSecret: string,
): { payload: string; payloadHmac: string; message: string } {
  const message = buildQrMessage(eventId, ticketId, ticketType)
  const payloadHmac = hmacSha256Hex(hmacSecret, message)
  return {
    message,
    payloadHmac,
    payload: message + '|' + payloadHmac,
  }
}

/** Generate a fresh per-ticket HMAC secret (32 hex chars). */
export function generateTicketHmacSecret(): string {
  return randomHexSecret(16)
}

export interface ParsedQrPayload {
  eventId: string
  ticketId: string
  ticketType: TicketPassType
  hmac: string
  message: string
}

/** Parse and validate the exact GS|<eventId>|<ticketId>|<type>|<hmac> QR payload string. */
export function parseQrPayload(raw: string): ParsedQrPayload | null {
  const trimmed = raw.trim()
  if (!trimmed.startsWith('GS|')) return null
  const parts = trimmed.split('|')
  if (parts.length !== 5) return null
  const [, eventId, ticketId, ticketType, hmac] = parts
  if (!eventId || !ticketId || !hmac) return null
  if (!VALID_PASS_TYPES.includes(ticketType as TicketPassType)) return null
  if (!/^[0-9a-f]{16,128}$/i.test(hmac)) return null
  return {
    eventId,
    ticketId,
    ticketType: ticketType as TicketPassType,
    hmac,
    message: buildQrMessage(eventId, ticketId, ticketType as TicketPassType),
  }
}

/**
 * Verify the HMAC tag of a parsed payload against a ticket's stored secret (constant-time).
 * Returns false when secret is missing or the digest does not match.
 */
export function verifyTicketPayloadHmac(
  parsed: ParsedQrPayload,
  ticket: Pick<EventTicket, 'hmac_secret' | 'payload_hmac' | 'id' | 'event_id' | 'ticket_type'>,
): boolean {
  if (!ticket.hmac_secret) return false
  if (parsed.ticketId !== ticket.id || parsed.eventId !== ticket.event_id) return false
  if (parsed.ticketType !== ticket.ticket_type) return false
  const expected = hmacSha256Hex(ticket.hmac_secret, parsed.message)
  const tagOk = timingSafeEqualString(expected.toLowerCase(), parsed.hmac.toLowerCase())
  // Also confirm stored payload_hmac matches recomputed (detect local tampering of stored digest).
  if (ticket.payload_hmac && !timingSafeEqualString(expected.toLowerCase(), ticket.payload_hmac.toLowerCase())) {
    return false
  }
  return tagOk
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
 * Strictly counts ONLY paid team registrations — spectator / snack ticket revenue NEVER counts here.
 */
export function computeTournamentProgress(
  event: Pick<GoodstatEvent, 'registration_fee_ngn' | 'max_players'>,
  registrations: readonly EventRegistration[],
  _spectatorTickets?: readonly EventTicket[],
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
  // Deliberately ignore _spectatorTickets — prize pot and X/16 are TEAM-ONLY.
  void _spectatorTickets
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
 * Requires GS|<eventId>|<ticketId>|<type>|<hmac> with a matching per-ticket HMAC secret.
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
  if (!parsed) {
    return { outcome: 'invalid', message: 'Invalid Pass', ticket: null }
  }
  if (parsed.eventId !== input.eventId) {
    return { outcome: 'invalid', message: 'Invalid Pass', ticket: null }
  }

  const activeTickets = input.tickets.filter((t) => !t.deleted_at && t.event_id === input.eventId)
  const ticket = activeTickets.find((t) => t.id === parsed.ticketId) ?? null

  if (!ticket || ticket.payment_status !== 'paid') {
    return { outcome: 'invalid', message: 'Invalid Pass', ticket: null }
  }

  if (!verifyTicketPayloadHmac(parsed, ticket)) {
    return {
      outcome: 'hmac_mismatch',
      message: 'Invalid Pass',
      ticket,
    }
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
      const synced = ticket.gate_redemption_synced || ticket.gate_conflict
      return {
        outcome: synced ? 'already_redeemed_synced' : 'already_used',
        message: synced ? 'Already redeemed (synced)' : 'Already Checked In',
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
    const synced = ticket.snack_redemption_synced || ticket.snack_conflict
    return {
      outcome: synced ? 'already_redeemed_synced' : 'already_used',
      message: synced ? 'Already redeemed (synced)' : 'Snack Already Redeemed',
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

/**
 * Merge a remote ticket row with a local dirty ticket, preserving earliest redemption
 * timestamps and flagging later conflicting local redemptions as server-authoritative.
 */
export function mergeTicketRedemptionAuthority(
  local: EventTicket | null | undefined,
  remote: EventTicket,
): EventTicket {
  if (!local) {
    return {
      ...remote,
      gate_redemption_synced: Boolean(remote.gate_checked_in),
      snack_redemption_synced: Boolean(remote.snack_redeemed),
      gate_conflict: false,
      snack_conflict: false,
    }
  }

  const next: EventTicket = { ...local, ...remote }

  // Gate: earliest successful timestamp wins; later local writes become conflicts.
  if (remote.gate_checked_in && remote.gate_checked_in_at) {
    const remoteMs = Date.parse(remote.gate_checked_in_at)
    const localMs = local.gate_checked_in_at ? Date.parse(local.gate_checked_in_at) : Number.NaN
    if (!local.gate_checked_in || Number.isNaN(localMs) || remoteMs <= localMs) {
      next.gate_checked_in = true
      next.gate_checked_in_at = remote.gate_checked_in_at
      next.gate_redemption_synced = true
      next.gate_conflict = Boolean(local.gate_checked_in && !Number.isNaN(localMs) && localMs > remoteMs)
    } else {
      // Local earlier — keep local timestamp but mark synced once remote also has a redemption.
      next.gate_checked_in = true
      next.gate_checked_in_at = local.gate_checked_in_at
      next.gate_redemption_synced = true
      next.gate_conflict = false
    }
  } else if (local.gate_checked_in) {
    next.gate_checked_in = true
    next.gate_checked_in_at = local.gate_checked_in_at
    next.gate_redemption_synced = Boolean(local.gate_redemption_synced)
    next.gate_conflict = Boolean(local.gate_conflict)
  }

  // Snack: same earliest-write rule.
  if (remote.snack_redeemed && remote.snack_redeemed_at) {
    const remoteMs = Date.parse(remote.snack_redeemed_at)
    const localMs = local.snack_redeemed_at ? Date.parse(local.snack_redeemed_at) : Number.NaN
    if (!local.snack_redeemed || Number.isNaN(localMs) || remoteMs <= localMs) {
      next.snack_redeemed = true
      next.snack_redeemed_at = remote.snack_redeemed_at
      next.snack_redemption_synced = true
      next.snack_conflict = Boolean(local.snack_redeemed && !Number.isNaN(localMs) && localMs > remoteMs)
    } else {
      next.snack_redeemed = true
      next.snack_redeemed_at = local.snack_redeemed_at
      next.snack_redemption_synced = true
      next.snack_conflict = false
    }
  } else if (local.snack_redeemed) {
    next.snack_redeemed = true
    next.snack_redeemed_at = local.snack_redeemed_at
    next.snack_redemption_synced = Boolean(local.snack_redemption_synced)
    next.snack_conflict = Boolean(local.snack_conflict)
  }

  // Never let a remote pull wipe the local HMAC material if somehow missing.
  if (!next.hmac_secret && local.hmac_secret) next.hmac_secret = local.hmac_secret
  if (!next.payload_hmac && local.payload_hmac) next.payload_hmac = local.payload_hmac
  if (!next.payload && local.payload) next.payload = local.payload
  if (!next.issuance_source && local.issuance_source) next.issuance_source = local.issuance_source

  return next
}

function csvCell(value: string | number | boolean | null | undefined): string {
  const str = value == null ? '' : String(value)
  if (str.includes('"') || str.includes(',') || str.includes(String.fromCharCode(13)) || str.includes(String.fromCharCode(10))) {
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

/** Human label for a purchasable ticket tier (UI steppers & pass headers). */
export function formatTicketTierLabel(tier: PurchasableTicketTier): string {
  if (tier === 'SPECTATOR_REG') return 'Regular Spectator'
  if (tier === 'SPECTATOR_VIP') return 'VIP / Elevated'
  return 'Fuel Pack'
}
