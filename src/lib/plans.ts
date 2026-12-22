import type { PlanTier } from './types'

/** Paystack billing is a later phase. Phase 1 only defines the plan shape. */
export interface Plan {
  tier: PlanTier
  name: string
  priceNgnPerMonth: number
}

export const PLANS: readonly Plan[] = [
  { tier: 'free', name: 'Free', priceNgnPerMonth: 0 },
  { tier: 'pro', name: 'Pro', priceNgnPerMonth: 2000 },
]
