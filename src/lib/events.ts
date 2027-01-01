import type {
  EventChecklistItem,
  EventOrganizer,
  EventRegistration,
  GoodstatEvent,
  JerseySize,
} from './types'

export const JERSEY_SIZES: readonly JerseySize[] = ['S', 'M', 'L', 'XL', 'XXL'] as const

export const ORGANIZER_ROLE_SUGGESTIONS: readonly string[] = [
  'Court Coordinator',
  'Stat Keeper',
  'Logistics',
  'Ref Lead',
  'Media & Check-in',
] as const

export const DEFAULT_CHECKLIST_ITEMS: readonly { label: string; budget_ngn: number }[] = [
  { label: 'Court booked', budget_ngn: 0 },
  { label: 'Shirts & jerseys ordered', budget_ngn: 0 },
  { label: 'Refs / scorekeepers ready', budget_ngn: 0 },
  { label: 'Water & first aid', budget_ngn: 0 },
] as const

export const EVENT_TITLE_MAX = 100
export const EVENT_COURT_MAX = 100
export const EVENT_NOTES_MAX = 400
export const ORGANIZER_ROLE_MAX = 60

/** Format a Naira amount cleanly (e.g. ₦15,000, or -₦5,000). */
export function formatNaira(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0
  const sign = safe < 0 ? '-' : ''
  return sign + '₦' + Math.abs(safe).toLocaleString('en-NG')
}

/** Normalise an email or @handle for deterministic invite matching. */
export function normalizeContact(value: string): string {
  return value.trim().toLowerCase().replace(/^@+/, '')
}

/**
 * Derive a short, deterministic uppercase event code (e.g. "LAG26" or "GS26")
 * used inside human-readable registration numbers: GS-<EVENT_CODE>-001.
 */
export function buildEventCode(title: string, eventDate?: string | null): string {
  const yearMatch = eventDate ? /^(\d{4})/.exec(eventDate) : null
  const yr = yearMatch ? yearMatch[1].slice(2) : String(new Date().getFullYear()).slice(2)
  const stop = new Set(['goodstat', 'the', 'and', 'for', 'cup', 'event', 'launch', 'open'])
  const words = title
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
  const meaningful = words.filter((w) => !stop.has(w.toLowerCase()))
  const picked = meaningful.length > 0 ? meaningful : words
  let prefix = ''
  if (picked.length === 0) {
    prefix = 'EV'
  } else if (picked.length === 1) {
    prefix = picked[0].slice(0, 4)
  } else {
    prefix = picked.slice(0, 3).map((w) => w[0]).join('')
    if (prefix.length < 3) prefix = (picked[0].slice(0, 2) + picked[1].slice(0, 2)).slice(0, 4)
  }
  return (prefix.slice(0, 4) + yr).replace(/[^A-Z0-9]/g, '') || ('EV' + yr)
}

/**
 * Generate a deterministic, collision-safe registration number for an event:
 *   GS-<EVENT_CODE>-001, GS-<EVENT_CODE>-002, ...
 * Scans existing numbers for the highest sequence and increments past it.
 * If an offline collision somehow still occurs, appends a short deterministic suffix.
 */
export function generateRegistrationNumber(
  eventCode: string,
  existingNumbers: Iterable<string>,
  fallbackSeed?: string,
): string {
  const cleanCode = (eventCode || '2026').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) || '2026'
  const prefix = 'GS-' + cleanCode + '-'
  const taken = new Set<string>()
  let maxSeq = 0
  for (const raw of existingNumbers) {
    const n = raw.trim().toUpperCase()
    if (!n) continue
    taken.add(n)
    if (n.startsWith(prefix)) {
      const tail = n.slice(prefix.length)
      const seqMatch = /^(\d+)/.exec(tail)
      if (seqMatch) {
        const parsed = Number.parseInt(seqMatch[1], 10)
        if (Number.isFinite(parsed) && parsed > maxSeq) maxSeq = parsed
      }
    }
  }
  let seq = maxSeq + 1
  for (let i = 0; i < 1000; i++) {
    const candidate = prefix + String(seq).padStart(3, '0')
    if (!taken.has(candidate)) return candidate
    seq++
  }
  const suffix = (fallbackSeed || crypto.randomUUID()).replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase()
  return prefix + String(seq).padStart(3, '0') + '-' + suffix
}

export interface EventPoolSummary {
  paidCount: number
  pendingCount: number
  refundedCount: number
  /** Active (non-deleted, non-refunded) registrations counting toward capacity. */
  totalRegistered: number
  spotsRemaining: number
  isFull: boolean
  targetPoolNgn: number
  collectedNgn: number
  pendingPoolNgn: number
  collectionPct: number
  agreedPayoutsNgn: number
  paidPayoutsNgn: number
  unpaidPayoutsNgn: number
  checklistBudgetNgn: number
  checklistCompletedCount: number
  checklistTotalCount: number
  /** Collected funds minus agreed organizer payouts and planned checklist logistics. */
  netPoolNgn: number
  /** Collected funds minus already-paid organizer payouts. */
  cashOnHandNgn: number
}

export function computeEventPool(
  event: Pick<GoodstatEvent, 'registration_fee_ngn' | 'max_players'>,
  registrations: readonly EventRegistration[],
  organizers: readonly EventOrganizer[] = [],
  checklist: readonly EventChecklistItem[] = [],
): EventPoolSummary {
  const activeRegs = registrations.filter((r) => !r.deleted_at)
  let paidCount = 0
  let pendingCount = 0
  let refundedCount = 0
  let collectedNgn = 0
  let pendingPoolNgn = 0

  for (const r of activeRegs) {
    const amt = Math.max(0, Math.round(r.amount_ngn || 0))
    if (r.payment_status === 'paid') {
      paidCount++
      collectedNgn += amt
    } else if (r.payment_status === 'pending') {
      pendingCount++
      pendingPoolNgn += amt
    } else if (r.payment_status === 'refunded') {
      refundedCount++
    }
  }

  const totalRegistered = paidCount + pendingCount
  const maxPlayers = Math.max(1, Math.round(event.max_players || 1))
  const spotsRemaining = Math.max(0, maxPlayers - totalRegistered)
  const isFull = spotsRemaining === 0
  const fee = Math.max(0, Math.round(event.registration_fee_ngn ?? 0))
  const targetPoolNgn = fee * maxPlayers
  const collectionPct = targetPoolNgn > 0
    ? Math.min(100, Math.round((collectedNgn / targetPoolNgn) * 100))
    : (maxPlayers > 0 ? Math.min(100, Math.round((totalRegistered / maxPlayers) * 100)) : 0)

  const acceptedOrgs = organizers.filter((o) => !o.deleted_at && o.invite_status === 'accepted')
  let agreedPayoutsNgn = 0
  let paidPayoutsNgn = 0
  for (const o of acceptedOrgs) {
    const amt = Math.max(0, Math.round(o.agreed_payout_ngn || 0))
    agreedPayoutsNgn += amt
    if (o.payout_status === 'paid') paidPayoutsNgn += amt
  }
  const unpaidPayoutsNgn = Math.max(0, agreedPayoutsNgn - paidPayoutsNgn)

  const activeChecklist = checklist.filter((c) => !c.deleted_at)
  let checklistBudgetNgn = 0
  let checklistCompletedCount = 0
  for (const c of activeChecklist) {
    checklistBudgetNgn += Math.max(0, Math.round(c.budget_ngn || 0))
    if (c.completed) checklistCompletedCount++
  }

  const netPoolNgn = collectedNgn - agreedPayoutsNgn - checklistBudgetNgn
  const cashOnHandNgn = collectedNgn - paidPayoutsNgn

  return {
    paidCount,
    pendingCount,
    refundedCount,
    totalRegistered,
    spotsRemaining,
    isFull,
    targetPoolNgn,
    collectedNgn,
    pendingPoolNgn,
    collectionPct,
    agreedPayoutsNgn,
    paidPayoutsNgn,
    unpaidPayoutsNgn,
    checklistBudgetNgn,
    checklistCompletedCount,
    checklistTotalCount: activeChecklist.length,
    netPoolNgn,
    cashOnHandNgn,
  }
}

export interface UserIdentity {
  userId?: string | null
  email?: string | null
  handle?: string | null
}

/** True when the given invite belongs to the signed-in / local user. */
export function matchesOrganizerInvite(
  invite: Pick<EventOrganizer, 'invitee_user_id' | 'invitee_contact' | 'deleted_at'>,
  identity: UserIdentity,
): boolean {
  if (invite.deleted_at) return false
  if (identity.userId && invite.invitee_user_id && invite.invitee_user_id === identity.userId) {
    return true
  }
  const target = normalizeContact(invite.invitee_contact)
  if (!target) return false
  if (identity.email && normalizeContact(identity.email) === target) return true
  if (identity.handle && normalizeContact(identity.handle) === target) return true
  return false
}

export interface PaystackCheckoutResult {
  ok: boolean
  authorizationUrl?: string
  accessCode?: string
  reference?: string
  order_id?: string
  ticket_ids?: string[]
  registration_id?: string
  free?: boolean
  reused?: boolean
  error?: string
  notConfigured?: boolean
  status?: number
  kind?: string
  event_id?: string
  items?: Array<{ tier: string; qty: number; unit_kobo?: number; amount_kobo?: number }>
  total_items?: number
  amount_kobo?: number
  product?: string
}

async function postPaystackInitialize(
  accessToken: string | null,
  body: Record<string, unknown>,
): Promise<PaystackCheckoutResult> {
  if (!accessToken) {
    return { ok: false, error: 'Sign in first to continue to Paystack checkout.' }
  }
  try {
    const res = await fetch('/api/paystack/initialize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + accessToken },
      body: JSON.stringify(body),
    })
    const data = (await res.json().catch(() => ({}))) as {
      authorization_url?: string; access_code?: string; reference?: string; order_id?: string;
      ticket_ids?: string[]; registration_id?: string; free?: boolean; reused?: boolean;
      error?: string; code?: string; kind?: string; event_id?: string; items?: unknown;
      total_items?: number; amount_kobo?: number; product?: string;
    }
    const result: PaystackCheckoutResult = { ok: false }
    if (!res.ok) {
      result.notConfigured = res.status === 503 || data.code === 'PAYSTACK_NOT_CONFIGURED'
      result.error = data.error ?? 'Could not start Paystack checkout.'
      result.status = res.status
      return result
    }
    if (!data.authorization_url && !data.free) {
      result.error = 'Paystack did not return a checkout URL.'
      result.status = res.status
      return result
    }
    result.ok = true
    result.authorizationUrl = data.authorization_url
    if (data.access_code) result.accessCode = data.access_code
    if (data.reference) result.reference = data.reference
    if (data.order_id) result.order_id = data.order_id
    if (data.ticket_ids) result.ticket_ids = data.ticket_ids
    if (data.registration_id) result.registration_id = data.registration_id
    if (data.free) result.free = true
    if (data.reused) result.reused = true
    if (data.kind) result.kind = data.kind
    if (data.event_id) result.event_id = data.event_id
    if (Array.isArray(data.items)) result.items = data.items
    if (typeof data.total_items === 'number') result.total_items = data.total_items
    if (typeof data.amount_kobo === 'number') result.amount_kobo = data.amount_kobo
    if (typeof data.product === 'string') result.product = data.product
    result.status = res.status
    return result
  } catch {
    return { ok: false, error: 'Network error contacting checkout endpoint. Check your connection.' }
  }
}

export type EventCheckoutTicketType = 'SPECTATOR_REG' | 'SPECTATOR_VIP' | 'SNACK_PACK' | 'TEAM'
export interface EventCheckoutTicketItem {
  tier: Exclude<EventCheckoutTicketType, 'TEAM'>
  qty: number
}

/**
 * Starts a real Paystack checkout for tickets or an event registration pass (TEAM).
 * Multi-ticket orders send `items: [{ tier, qty }]` + optional `attendeeNames`; the
 * server derives all prices and validates stock atomically. The client never sends amounts.
 */
export function startEventTicketCheckout(
  accessToken: string | null,
  input: {
    eventId: string
    ticketType?: EventCheckoutTicketType
    attendeeName: string
    /** Required for spectator checkout: receipt email and pass delivery contact. */
    buyerEmail?: string
    hasSnackPack?: boolean
    registrationId?: string
    items?: EventCheckoutTicketItem[]
    attendeeNames?: string[]
    callbackUrl?: string
    idempotency_key?: string
  },
): Promise<PaystackCheckoutResult> {
  const callbackUrl = input.callbackUrl ?? window.location.origin + '/events/' + input.eventId + '?payment=callback'
  const baseBody: Record<string, unknown> = {
    product: 'event_ticket',
    event_id: input.eventId,
    attendee_name: input.attendeeName,
    buyer_email: input.buyerEmail ?? '',
    callback_url: callbackUrl,
    ...(input.idempotency_key ? { idempotency_key: input.idempotency_key } : {}),
  }
  if (input.items && input.items.length > 0) {
    return postPaystackInitialize(accessToken, {
      ...baseBody,
      items: input.items.map((it) => ({ tier: it.tier, qty: it.qty })),
      attendee_names: input.attendeeNames ?? [],
    })
  }
  return postPaystackInitialize(accessToken, {
    ...baseBody,
    ticket_type: input.ticketType ?? 'TEAM',
    has_snack_pack: Boolean(input.hasSnackPack),
    registration_id: input.registrationId ?? null,
  })
}

/**
 * Starts a real Paystack checkout for a delegate's team entry fee. The server reads
 * the fee from event_team_registrations and re-checks division room before charging.
 */
export function startTeamRegistrationCheckout(
  accessToken: string | null,
  input: {
    registrationId: string
    eventId: string
    captainEmail?: string
    captainPhone?: string
    callbackUrl?: string
  },
): Promise<PaystackCheckoutResult> {
  const callbackUrl = input.callbackUrl ?? window.location.origin + '/events/' + input.eventId + '?payment=callback'
  return postPaystackInitialize(accessToken, {
    product: 'event_team_registration',
    registration_id: input.registrationId,
    captain_email: input.captainEmail?.trim() ?? '',
    captain_phone: input.captainPhone?.trim() ?? '',
    callback_url: callbackUrl,
  })
}

export interface PaystackTransferIntent {
  mode: 'paystack_ready' | 'manual_required'
  reference: string
  message: string
}

/**
 * Paystack Transfers adapter for co-organizer payouts.
 * Transfers are not connected yet: always reports honestly that manual confirmation is required.
 */
export function initiateOrganizerPaystackTransfer(input: {
  organizerName: string
  amountNgn: number
  bankName?: string | null
  bankAccountNumber?: string | null
}): PaystackTransferIntent {
  const reference = 'TRF-' + Date.now().toString(36).toUpperCase()
  return {
    mode: 'manual_required',
    reference,
    message: 'Paystack Transfers is not connected yet. Send ' + formatNaira(input.amountNgn) + ' to ' + input.organizerName + ' via your bank app, then tap "Mark Paid (manual ref)" below.',
  }
}
