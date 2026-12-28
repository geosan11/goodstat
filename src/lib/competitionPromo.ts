export const PROMO_IMPRESSIONS_KEY = 'goodstat-competition-promo-impressions'
export const PROMO_SNOOZE_KEY = 'goodstat-competition-promo-snooze'
export const PROMO_MAX_IMPRESSIONS = 3
export const PROMO_SNOOZE_MS = 24 * 60 * 60 * 1000

export interface PromoRegistration {
  user_id: string | null
  player_name: string
  deleted_at?: string | null
  payment_status?: string | null
}

function readNumber(key: string): number {
  try {
    const raw = localStorage.getItem(key)
    const n = raw == null ? 0 : Number(raw)
    return Number.isFinite(n) ? n : 0
  } catch {
    return 0
  }
}

export function promoImpressions(): number {
  return readNumber(PROMO_IMPRESSIONS_KEY)
}

export function promoSnoozedUntil(): number {
  return readNumber(PROMO_SNOOZE_KEY)
}

export function recordPromoImpression(now = Date.now()): number {
  const last = readNumber('goodstat-competition-promo-last-impression')
  // React StrictMode remounts immediately; don't count the same appearance twice.
  if (last && now - last < 2000) return promoImpressions()
  const next = promoImpressions() + 1
  try {
    localStorage.setItem(PROMO_IMPRESSIONS_KEY, String(next))
    localStorage.setItem('goodstat-competition-promo-last-impression', String(now))
  } catch { /* storage unavailable */ }
  return next
}

export function snoozePromo(now = Date.now()): void {
  try { localStorage.setItem(PROMO_SNOOZE_KEY, String(now + PROMO_SNOOZE_MS)) } catch { /* storage unavailable */ }
}

function norm(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase().replace(/^@/, '')
}

export function userHasRegistered(
  registrations: readonly PromoRegistration[],
  identity: { userId?: string | null; displayName?: string | null; handle?: string | null },
): boolean {
  const names = new Set([norm(identity.displayName), norm(identity.handle)].filter(Boolean))
  return registrations.some((r) => {
    if (r.deleted_at) return false
    if (r.payment_status === 'refunded') return false
    if (identity.userId && r.user_id === identity.userId) return true
    return names.has(norm(r.player_name))
  })
}

export function shouldShowCompetitionPopup(opts: {
  registered: boolean
  impressions?: number
  snoozedUntil?: number
  now?: number
  celebrationOpen?: boolean
}): boolean {
  if (opts.registered) return false
  if (opts.celebrationOpen) return false
  const impressions = opts.impressions ?? promoImpressions()
  if (impressions >= PROMO_MAX_IMPRESSIONS) return false
  const now = opts.now ?? Date.now()
  const snoozedUntil = opts.snoozedUntil ?? promoSnoozedUntil()
  if (snoozedUntil > now) return false
  return true
}
