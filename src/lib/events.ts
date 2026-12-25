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
  const fee = Math.max(0, Math.round(event.registration_fee_ngn || 0))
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

/** Whether a Paystack public key is present in the client environment. */
export function isPaystackConfigured(): boolean {
  const key = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_PAYSTACK_PUBLIC_KEY
  return Boolean(key && key.trim().startsWith('pk_'))
}

export interface PaystackCheckoutIntent {
  mode: 'paystack_ready' | 'manual_required'
  reference: string
  message: string
}

/**
 * Paystack-ready adapter for event registration fees.
 * Never fakes a live payment: when Paystack keys are not configured yet, instructs the
 * player/host to use bank transfer or cash and let the host tap "Mark Paid".
 */
export function initiateEventPaystackCheckout(input: {
  registrationNumber: string
  amountNgn: number
  email?: string | null
}): PaystackCheckoutIntent {
  const reference = 'PS-' + input.registrationNumber + '-' + Date.now().toString(36).toUpperCase().slice(-4)
  if (!isPaystackConfigured()) {
    return {
      mode: 'manual_required',
      reference,
      message: 'Paystack keys are not configured yet. Pay via bank transfer or cash and quote ' + input.registrationNumber + ' so the host can mark you paid.',
    }
  }
  return {
    mode: 'paystack_ready',
    reference,
    message: 'Paystack checkout ready (' + formatNaira(input.amountNgn) + ', ref ' + reference + '). Complete payment in Paystack or confirm manually below.',
  }
}

export interface PaystackTransferIntent {
  mode: 'paystack_ready' | 'manual_required'
  reference: string
  message: string
}

/**
 * Paystack Transfers adapter stub for co-organizer payouts.
 * Never fakes a live bank transfer: reports honestly when manual confirmation is required.
 */
export function initiateOrganizerPaystackTransfer(input: {
  organizerName: string
  amountNgn: number
  bankName?: string | null
  bankAccountNumber?: string | null
}): PaystackTransferIntent {
  const reference = 'TRF-' + Date.now().toString(36).toUpperCase()
  if (!isPaystackConfigured()) {
    return {
      mode: 'manual_required',
      reference,
      message: 'Paystack Transfers is not connected yet. Send ' + formatNaira(input.amountNgn) + ' to ' + input.organizerName + ' via your bank app, then tap "Mark Paid (manual ref)" below.',
    }
  }
  if (!input.bankName?.trim() || !input.bankAccountNumber?.trim()) {
    return {
      mode: 'manual_required',
      reference,
      message: 'Add bank name and account number for ' + input.organizerName + ' before initiating a Paystack transfer.',
    }
  }
  return {
    mode: 'paystack_ready',
    reference,
    message: 'Paystack transfer staged (' + formatNaira(input.amountNgn) + ' to ' + input.bankName + ' · ' + input.bankAccountNumber + '). Confirm once settled.',
  }
}
