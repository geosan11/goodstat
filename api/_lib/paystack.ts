import { createHmac, timingSafeEqual } from 'node:crypto'

export type SubscriptionStatus = 'free' | 'active' | 'past_due' | 'canceled'

export const PAYSTACK_PLAN_AMOUNT_KOBO = 200_000 // ₦2,000/month
export const PAYSTACK_CURRENCY = 'NGN'

/**
 * Verifies the x-paystack-signature header using HMAC-SHA512 + timingSafeEqual.
 * Always pass the raw unparsed request body bytes/string.
 */
export function verifyPaystackSignature(
  rawBody: string | Buffer,
  signatureHeader: string | string[] | undefined,
  secretKey: string,
): boolean {
  if (!secretKey || !signatureHeader) return false
  const sig = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader
  if (!sig || !/^[0-9a-f]+$/i.test(sig)) return false

  const expectedHex = createHmac('sha512', secretKey).update(rawBody).digest('hex')
  const expectedBuf = Buffer.from(expectedHex, 'hex')
  const actualBuf = Buffer.from(sig, 'hex')
  if (expectedBuf.length !== actualBuf.length) return false
  return timingSafeEqual(expectedBuf, actualBuf)
}

/**
 * Maps Paystack subscription/charge webhook events to profiles.subscription_status.
 * Returns null for events that do not change subscription state.
 */
export function mapPaystackEventToStatus(event: string): SubscriptionStatus | null {
  switch (event) {
    case 'charge.success':
    case 'subscription.create':
      return 'active'
    case 'subscription.disable':
    case 'subscription.not_renew':
      return 'canceled'
    case 'invoice.payment_failed':
      return 'past_due'
    default:
      return null
  }
}

export interface PaystackWebhookPayload {
  event?: string
  data?: {
    subscription_code?: string
    customer?: {
      email?: string
      customer_code?: string
    }
    metadata?: {
      user_id?: string
      [key: string]: unknown
    }
    plan?: {
      plan_code?: string
    }
  }
}

export interface ExtractedWebhookUpdate {
  event: string
  subscription_status: SubscriptionStatus
  plan_tier: 'free' | 'pro'
  user_id: string | null
  email: string | null
  paystack_customer_code: string | null
  paystack_subscription_code: string | null
}

export function extractWebhookUpdate(payload: PaystackWebhookPayload): ExtractedWebhookUpdate | null {
  const event = typeof payload?.event === 'string' ? payload.event : ''
  const status = mapPaystackEventToStatus(event)
  if (!status) return null

  const data = payload.data ?? {}
  const userId = typeof data.metadata?.user_id === 'string' && data.metadata.user_id.trim() ? data.metadata.user_id.trim() : null
  const email = typeof data.customer?.email === 'string' && data.customer.email.trim() ? data.customer.email.trim().toLowerCase() : null
  const customerCode = typeof data.customer?.customer_code === 'string' && data.customer.customer_code.trim() ? data.customer.customer_code.trim() : null
  const subscriptionCode = typeof data.subscription_code === 'string' && data.subscription_code.trim() ? data.subscription_code.trim() : null

  return {
    event,
    subscription_status: status,
    plan_tier: status === 'active' ? 'pro' : 'free',
    user_id: userId,
    email,
    paystack_customer_code: customerCode,
    paystack_subscription_code: subscriptionCode,
  }
}

export interface InitValidationResult {
  ok: true
  bearerToken: string
  callbackUrl?: string
}
export interface InitValidationError {
  ok: false
  status: number
  code: string
  error: string
}

export function validateInitializeRequest(input: {
  method?: string
  authHeader?: string | string[]
  paystackSecretKey?: string
  paystackPlanCode?: string
  supabaseUrl?: string
  supabaseKey?: string
  callbackUrl?: unknown
}): InitValidationResult | InitValidationError {
  if (input.method !== 'POST') {
    return { ok: false, status: 405, code: 'METHOD_NOT_ALLOWED', error: 'Use POST.' }
  }
  if (!input.paystackSecretKey || !input.paystackPlanCode) {
    return {
      ok: false,
      status: 503,
      code: 'PAYSTACK_NOT_CONFIGURED',
      error: 'Paystack is not configured yet. Set PAYSTACK_SECRET_KEY and PAYSTACK_PLAN_CODE in Vercel.',
    }
  }
  if (!input.supabaseUrl || !input.supabaseKey) {
    return {
      ok: false,
      status: 503,
      code: 'SUPABASE_NOT_CONFIGURED',
      error: 'Supabase environment variables are not configured on the server.',
    }
  }
  const rawAuth = Array.isArray(input.authHeader) ? input.authHeader[0] : input.authHeader
  const match = rawAuth?.match(/^Bearer\s+(.+)$/i)
  if (!match || !match[1].trim()) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', error: 'Missing Authorization Bearer token.' }
  }

  let callbackUrl: string | undefined
  if (typeof input.callbackUrl === 'string' && /^https?:\/\//.test(input.callbackUrl)) {
    callbackUrl = input.callbackUrl
  }

  return { ok: true, bearerToken: match[1].trim(), callbackUrl }
}
