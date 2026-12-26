import type { OrganizerStatus, PlanOfferCode, PlanTier, Profile, SubscriptionStatus } from './types'

export const PAYSTACK_CURRENCY = 'NGN' as const
export const PAYSTACK_PLAN_AMOUNT_KOBO = 150_000 // Default Hooper Pro Monthly: ₦1,500/month

export type PlanGroup = 'hooper_pro' | 'organizer'
export type BillingMode = 'recurring' | 'one_time'

export interface PlanOffer {
  code: PlanOfferCode
  group: PlanGroup
  name: string
  shortLabel: string
  priceNgn: number
  amountKobo: number
  currency: typeof PAYSTACK_CURRENCY
  billingMode: BillingMode
  durationDays: number | null
  displayPrice: string
  cadenceLabel: string
  badge?: string
  features: readonly string[]
}

export const FREE_TIER_FEATURES: readonly string[] = [
  'Unlimited offline-first Quick-Log pickup games & full game history',
  '2-screen swipeable Player Card, Posts & 9:16 Share Cards',
  'Lagos courts directory & current-season standings',
  'Join events, host 1 free run (≤10 players) & 2 free market listings',
]

export const HOOPER_PRO_FEATURES: readonly string[] = [
  'Deep Player & Team Compare with full shooting splits',
  'Verified Hooper badge on your Player Card & Standings',
  'Unlimited pinned 15s highlight clips on your profile',
  'Priority court activity & competition start alerts',
]

export const ORGANIZER_FEATURES: readonly string[] = [
  'Paid event registration & ₦ fee pool tracking',
  'Co-Organizer invites & transparent Payout Ledger',
  'Automated Competition Start Alerts for participants',
  'Branded tournament leaderboards & CSV stat exports',
]

export const PLAN_OFFERS: readonly PlanOffer[] = [
  {
    code: 'hooper_pro_monthly',
    group: 'hooper_pro',
    name: 'Hooper Pro Monthly',
    shortLabel: 'Monthly',
    priceNgn: 1500,
    amountKobo: 150_000,
    currency: PAYSTACK_CURRENCY,
    billingMode: 'recurring',
    durationDays: 30,
    displayPrice: '₦1,500/mo',
    cadenceLabel: 'Recurring monthly',
    features: HOOPER_PRO_FEATURES,
  },
  {
    code: 'hooper_pro_quarterly',
    group: 'hooper_pro',
    name: 'Hooper Pro Quarterly',
    shortLabel: 'Quarterly',
    priceNgn: 4000,
    amountKobo: 400_000,
    currency: PAYSTACK_CURRENCY,
    billingMode: 'one_time',
    durationDays: 90,
    displayPrice: '₦4,000 / 3 mo',
    cadenceLabel: 'One-time 90-day pass',
    badge: 'Save 11%',
    features: HOOPER_PRO_FEATURES,
  },
  {
    code: 'hooper_pro_yearly',
    group: 'hooper_pro',
    name: 'Hooper Pro Yearly',
    shortLabel: 'Yearly',
    priceNgn: 12000,
    amountKobo: 1_200_000,
    currency: PAYSTACK_CURRENCY,
    billingMode: 'one_time',
    durationDays: 365,
    displayPrice: '₦12,000 / yr',
    cadenceLabel: 'One-time annual pass',
    badge: 'Save 33%',
    features: HOOPER_PRO_FEATURES,
  },
  {
    code: 'organizer_event_pass',
    group: 'organizer',
    name: 'Organizer Event Pass',
    shortLabel: 'Event Pass',
    priceNgn: 10000,
    amountKobo: 1_000_000,
    currency: PAYSTACK_CURRENCY,
    billingMode: 'one_time',
    durationDays: null,
    displayPrice: '₦10,000 / event',
    cadenceLabel: 'One-time tournament credit',
    badge: 'Per event',
    features: ORGANIZER_FEATURES,
  },
  {
    code: 'organizer_pro_monthly',
    group: 'organizer',
    name: 'Organizer Pro Monthly',
    shortLabel: 'Organizer Pro',
    priceNgn: 15000,
    amountKobo: 1_500_000,
    currency: PAYSTACK_CURRENCY,
    billingMode: 'recurring',
    durationDays: 30,
    displayPrice: '₦15,000/mo',
    cadenceLabel: 'Unlimited events · recurring',
    badge: 'Best for leagues',
    features: ORGANIZER_FEATURES,
  },
]

const OFFER_MAP = new Map<PlanOfferCode, PlanOffer>(PLAN_OFFERS.map((o) => [o.code, o]))

export function getPlanOffer(code: PlanOfferCode): PlanOffer {
  return OFFER_MAP.get(code)!
}

export interface Plan {
  tier: PlanTier
  name: string
  priceNgnPerMonth: number
  amountKobo: number
  currency: typeof PAYSTACK_CURRENCY
}

export const PLANS: readonly Plan[] = [
  { tier: 'free', name: 'Free', priceNgnPerMonth: 0, amountKobo: 0, currency: PAYSTACK_CURRENCY },
  { tier: 'pro', name: 'Hooper Pro', priceNgnPerMonth: 1500, amountKobo: 150_000, currency: PAYSTACK_CURRENCY },
]

type ProProfileSlice = Pick<Profile, 'subscription_status'> & { pro_expires_at?: string | null }
type OrganizerProfileSlice = {
  organizer_status?: OrganizerStatus | null
  organizer_expires_at?: string | null
  organizer_event_credits?: number | null
}

function isFutureIso(iso: string | null | undefined, nowMs: number): boolean {
  if (!iso) return false
  const ms = Date.parse(iso)
  return !Number.isNaN(ms) && ms > nowMs
}

/** True when Hooper Pro is active via recurring subscription or an unexpired one-time pass. */
export function isHooperProActive(profile?: ProProfileSlice | null, nowMs = Date.now()): boolean {
  if (!profile) return false
  if (profile.pro_expires_at) {
    return isFutureIso(profile.pro_expires_at, nowMs)
  }
  return profile.subscription_status === 'active'
}

/** Backwards-compatible alias for Hooper Pro entitlement check. */
export function isProActive(profile?: ProProfileSlice | null, nowMs = Date.now()): boolean {
  return isHooperProActive(profile, nowMs)
}

/** True when Organizer tools are unlocked via Organizer Pro or at least 1 Event Pass credit. */
export function isOrganizerActive(profile?: OrganizerProfileSlice | null, nowMs = Date.now()): boolean {
  if (!profile) return false
  if ((profile.organizer_event_credits ?? 0) > 0) return true
  if (profile.organizer_expires_at) {
    return isFutureIso(profile.organizer_expires_at, nowMs)
  }
  return profile.organizer_status === 'active'
}

export function subscriptionLabel(status?: SubscriptionStatus | null): string {
  switch (status) {
    case 'active': return 'Hooper Pro (Active)'
    case 'past_due': return 'Past due'
    case 'canceled': return 'Canceled'
    default: return 'Free'
  }
}

export function planSummaryLabel(
  profile?: (ProProfileSlice & OrganizerProfileSlice) | null,
  nowMs = Date.now(),
): string {
  const pro = isHooperProActive(profile, nowMs)
  const org = isOrganizerActive(profile, nowMs)
  const credits = profile?.organizer_event_credits ?? 0
  if (pro && org) return 'Hooper Pro · Organizer'
  if (pro) return 'Hooper Pro'
  if (org) {
    if (profile?.organizer_status === 'active' || isFutureIso(profile?.organizer_expires_at, nowMs)) {
      return 'Organizer Pro'
    }
    return `Organizer Pass (${credits} ${credits === 1 ? 'credit' : 'credits'})`
  }
  return subscriptionLabel(profile?.subscription_status)
}

/** Game creation is unlimited on every tier. */
export function canCreateGame(_existingGameCount: number, _profile?: ProProfileSlice | null): boolean {
  return true
}

/** Core pickup game history is unlimited and free forever — never locked. */
export function partitionGameHistory<T>(games: T[], _profile?: ProProfileSlice | null): { visible: T[]; lockedCount: number } {
  return { visible: games, lockedCount: 0 }
}

export interface CheckoutResult {
  ok: boolean
  authorizationUrl?: string
  error?: string
  notConfigured?: boolean
}

/** Triggers the Paystack checkout initializer for any Hooper Pro or Organizer offer. */
export async function startPlanCheckout(
  accessToken: string | null,
  offerCode: PlanOfferCode = 'hooper_pro_monthly',
): Promise<CheckoutResult> {
  const offer = getPlanOffer(offerCode)
  if (!accessToken) {
    return { ok: false, error: `Sign in first to unlock ${offer.name} (${offer.displayPrice}).` }
  }
  try {
    const res = await fetch('/api/paystack/initialize', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + accessToken,
      },
      body: JSON.stringify({
        plan_code: offer.code,
        callback_url: window.location.origin + '/profile?billing=callback&plan=' + encodeURIComponent(offer.code),
      }),
    })
    const data = (await res.json().catch(() => ({}))) as { authorization_url?: string; error?: string; code?: string }
    if (!res.ok) {
      return {
        ok: false,
        notConfigured: res.status === 503 || data.code === 'PAYSTACK_NOT_CONFIGURED',
        error: data.error ?? 'Could not start Paystack checkout.',
      }
    }
    if (!data.authorization_url) {
      return { ok: false, error: 'Paystack did not return a checkout URL.' }
    }
    return { ok: true, authorizationUrl: data.authorization_url }
  } catch {
    return { ok: false, error: 'Network error contacting checkout endpoint. Check your connection.' }
  }
}

/** Backwards-compatible wrapper defaulting to Hooper Pro Monthly. */
export async function startProCheckout(accessToken: string | null): Promise<CheckoutResult> {
  return startPlanCheckout(accessToken, 'hooper_pro_monthly')
}
