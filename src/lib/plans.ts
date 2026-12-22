import type { PlanTier, Profile, SubscriptionStatus } from './types'

export const PAYSTACK_PLAN_AMOUNT_KOBO = 200_000 // ₦2,000/month
export const PAYSTACK_CURRENCY = 'NGN' as const
export const FREE_GAME_LIMIT = 2

export interface Plan {
  tier: PlanTier
  name: string
  priceNgnPerMonth: number
  amountKobo: number
  currency: typeof PAYSTACK_CURRENCY
}

export const PLANS: readonly Plan[] = [
  { tier: 'free', name: 'Free', priceNgnPerMonth: 0, amountKobo: 0, currency: PAYSTACK_CURRENCY },
  { tier: 'pro', name: 'Pro', priceNgnPerMonth: 2000, amountKobo: PAYSTACK_PLAN_AMOUNT_KOBO, currency: PAYSTACK_CURRENCY },
]

export function isProActive(profile?: Pick<Profile, 'subscription_status'> | null): boolean {
  return profile?.subscription_status === 'active'
}

export function subscriptionLabel(status?: SubscriptionStatus | null): string {
  switch (status) {
    case 'active': return 'Pro (Active)'
    case 'past_due': return 'Past due'
    case 'canceled': return 'Canceled'
    default: return 'Free'
  }
}

/** Free tier can log up to FREE_GAME_LIMIT (2) test games; Pro is unlimited. */
export function canCreateGame(existingGameCount: number, profile?: Pick<Profile, 'subscription_status'> | null): boolean {
  if (isProActive(profile)) return true
  return existingGameCount < FREE_GAME_LIMIT
}

/** Full history beyond FREE_GAME_LIMIT is gated behind an active subscription. */
export function partitionGameHistory<T>(games: T[], profile?: Pick<Profile, 'subscription_status'> | null): { visible: T[]; lockedCount: number } {
  if (isProActive(profile) || games.length <= FREE_GAME_LIMIT) {
    return { visible: games, lockedCount: 0 }
  }
  return {
    visible: games.slice(0, FREE_GAME_LIMIT),
    lockedCount: games.length - FREE_GAME_LIMIT,
  }
}

export interface CheckoutResult {
  ok: boolean
  authorizationUrl?: string
  error?: string
  notConfigured?: boolean
}

/** Triggers the Vercel serverless Paystack checkout initializer. */
export async function startProCheckout(accessToken: string | null): Promise<CheckoutResult> {
  if (!accessToken) {
    return { ok: false, error: 'Sign in first to upgrade to Pro (₦2,000/month).' }
  }
  try {
    const res = await fetch('/api/paystack/initialize', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + accessToken,
      },
      body: JSON.stringify({ callback_url: window.location.origin + '/profile?billing=callback' }),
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
