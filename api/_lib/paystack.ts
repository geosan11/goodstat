import { createHmac, timingSafeEqual } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

export type SubscriptionStatus = 'free' | 'active' | 'past_due' | 'canceled'
export type PlanOfferCode =
  | 'hooper_pro_monthly'
  | 'hooper_pro_quarterly'
  | 'hooper_pro_yearly'
  | 'organizer_event_pass'
  | 'organizer_pro_monthly'

export interface ServerPlanOffer {
  code: PlanOfferCode
  group: 'hooper_pro' | 'organizer'
  amountKobo: number
  billingMode: 'recurring' | 'one_time'
  durationDays: number | null
  envPlanKey?: 'PAYSTACK_PLAN_HOOPER_MONTHLY' | 'PAYSTACK_PLAN_ORGANIZER_MONTHLY'
}

export const PAYSTACK_PLAN_AMOUNT_KOBO = 150_000 // Default Hooper Pro Monthly: ₦1,500/month
export const PAYSTACK_CURRENCY = 'NGN'

export const PLAN_CATALOG: Record<PlanOfferCode, ServerPlanOffer> = {
  hooper_pro_monthly: {
    code: 'hooper_pro_monthly',
    group: 'hooper_pro',
    amountKobo: 150_000,
    billingMode: 'recurring',
    durationDays: 30,
    envPlanKey: 'PAYSTACK_PLAN_HOOPER_MONTHLY',
  },
  hooper_pro_quarterly: {
    code: 'hooper_pro_quarterly',
    group: 'hooper_pro',
    amountKobo: 400_000,
    billingMode: 'one_time',
    durationDays: 90,
  },
  hooper_pro_yearly: {
    code: 'hooper_pro_yearly',
    group: 'hooper_pro',
    amountKobo: 1_200_000,
    billingMode: 'one_time',
    durationDays: 365,
  },
  organizer_event_pass: {
    code: 'organizer_event_pass',
    group: 'organizer',
    amountKobo: 1_000_000,
    billingMode: 'one_time',
    durationDays: null,
  },
  organizer_pro_monthly: {
    code: 'organizer_pro_monthly',
    group: 'organizer',
    amountKobo: 1_500_000,
    billingMode: 'recurring',
    durationDays: 30,
    envPlanKey: 'PAYSTACK_PLAN_ORGANIZER_MONTHLY',
  },
}

/** Resolves a client-supplied plan_code strictly against the server-side catalog. */
export function resolvePlanOffer(raw: unknown): ServerPlanOffer | null {
  if (raw === undefined || raw === null || raw === '') {
    return PLAN_CATALOG.hooper_pro_monthly
  }
  if (typeof raw !== 'string') return null
  const key = raw.trim() as PlanOfferCode
  return Object.prototype.hasOwnProperty.call(PLAN_CATALOG, key) ? PLAN_CATALOG[key] : null
}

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
 * Maps Paystack subscription/charge webhook events to subscription status.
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
    amount?: number
    currency?: string
    paid_at?: string
    created_at?: string
    createdAt?: string
    subscription_code?: string
    customer?: {
      email?: string
      customer_code?: string
    }
    metadata?: {
      user_id?: string
      plan_code?: string
      [key: string]: unknown
    }
    plan?: {
      plan_code?: string
    }
  }
}

export interface ExtractedWebhookUpdate {
  event: string
  group: 'hooper_pro' | 'organizer'
  plan_code: PlanOfferCode
  subscription_status: SubscriptionStatus
  plan_tier: 'free' | 'pro'
  pro_expires_at: string | null
  organizer_status: SubscriptionStatus | null
  organizer_expires_at: string | null
  organizer_event_credits_delta: number
  user_id: string | null
  email: string | null
  paystack_customer_code: string | null
  paystack_subscription_code: string | null
  event_timestamp: string | null
}

function addDaysIso(baseIso: string, days: number): string {
  const baseMs = Date.parse(baseIso)
  const start = Number.isNaN(baseMs) ? Date.now() : baseMs
  return new Date(start + days * 86_400_000).toISOString()
}

/**
 * Extracts and validates a billing update from a Paystack webhook payload.
 * Rejects wrong-currency or underpaid charge.success events so unrelated charges
 * cannot activate Hooper Pro or Organizer passes.
 */
export function extractWebhookUpdate(payload: PaystackWebhookPayload): ExtractedWebhookUpdate | null {
  const event = typeof payload?.event === 'string' ? payload.event : ''
  const status = mapPaystackEventToStatus(event)
  if (!status) return null

  const data = payload.data ?? {}

  if (typeof data.currency === 'string' && data.currency.trim().toUpperCase() !== PAYSTACK_CURRENCY) {
    return null
  }

  const offer = resolvePlanOffer(data.metadata?.plan_code) ?? PLAN_CATALOG.hooper_pro_monthly

  if (event === 'charge.success' && typeof data.amount === 'number' && data.amount < offer.amountKobo) {
    return null
  }

  const userId = typeof data.metadata?.user_id === 'string' && data.metadata.user_id.trim() ? data.metadata.user_id.trim() : null
  const email = typeof data.customer?.email === 'string' && data.customer.email.trim() ? data.customer.email.trim().toLowerCase() : null
  const customerCode = typeof data.customer?.customer_code === 'string' && data.customer.customer_code.trim() ? data.customer.customer_code.trim() : null
  const subscriptionCode = typeof data.subscription_code === 'string' && data.subscription_code.trim() ? data.subscription_code.trim() : null
  const rawTs = data.paid_at ?? data.created_at ?? data.createdAt
  const eventTimestamp = typeof rawTs === 'string' && !Number.isNaN(Date.parse(rawTs)) ? new Date(rawTs).toISOString() : null
  const anchorIso = eventTimestamp ?? new Date().toISOString()

  const isOrganizer = offer.group === 'organizer'
  const isEventPass = offer.code === 'organizer_event_pass'

  const proExpiresAt =
    !isOrganizer && status === 'active' && offer.billingMode === 'one_time' && offer.durationDays
      ? addDaysIso(anchorIso, offer.durationDays)
      : null

  const organizerExpiresAt =
    isOrganizer && !isEventPass && status === 'active' && offer.durationDays
      ? addDaysIso(anchorIso, offer.durationDays)
      : null

  return {
    event,
    group: offer.group,
    plan_code: offer.code,
    subscription_status: status,
    plan_tier: !isOrganizer && status === 'active' ? 'pro' : 'free',
    pro_expires_at: proExpiresAt,
    organizer_status: isOrganizer && !isEventPass ? status : null,
    organizer_expires_at: organizerExpiresAt,
    organizer_event_credits_delta: isEventPass && event === 'charge.success' ? 1 : 0,
    user_id: userId,
    email,
    paystack_customer_code: customerCode,
    paystack_subscription_code: subscriptionCode,
    event_timestamp: eventTimestamp,
  }
}

/**
 * Guard against out-of-order webhook deliveries: if the profile already has a
 * newer subscription_updated_at timestamp than the incoming event, ignore it.
 */
export function shouldApplyWebhookUpdate(
  currentUpdatedAt: string | null | undefined,
  incomingEventTimestamp: string | null | undefined,
): boolean {
  if (!currentUpdatedAt || !incomingEventTimestamp) return true
  const curMs = Date.parse(currentUpdatedAt)
  const incMs = Date.parse(incomingEventTimestamp)
  if (Number.isNaN(curMs) || Number.isNaN(incMs)) return true
  return incMs >= curMs
}

export interface InitValidationResult {
  ok: true
  bearerToken: string
  offer: ServerPlanOffer
  paystackPlanCode?: string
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
  paystackPlanEnv?: Partial<Record<'PAYSTACK_PLAN_HOOPER_MONTHLY' | 'PAYSTACK_PLAN_ORGANIZER_MONTHLY' | 'PAYSTACK_PLAN_CODE', string>>
  supabaseUrl?: string
  supabaseKey?: string
  planCode?: unknown
  callbackUrl?: unknown
}): InitValidationResult | InitValidationError {
  if (input.method !== 'POST') {
    return { ok: false, status: 405, code: 'METHOD_NOT_ALLOWED', error: 'Use POST.' }
  }
  if (!input.paystackSecretKey) {
    return {
      ok: false,
      status: 503,
      code: 'PAYSTACK_NOT_CONFIGURED',
      error: 'Paystack is not configured yet. Set PAYSTACK_SECRET_KEY in Netlify environment variables.',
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
  const offer = resolvePlanOffer(input.planCode)
  if (!offer) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_PLAN_CODE',
      error: 'Unknown plan_code requested.',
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

  // Attach recurring Paystack plan code when configured; cleanly falls back to one-time charge otherwise.
  let resolvedPlanCode: string | undefined
  if (offer.billingMode === 'recurring' && offer.envPlanKey) {
    const envMap = input.paystackPlanEnv ?? {}
    resolvedPlanCode =
      envMap[offer.envPlanKey] ||
      (offer.code === 'hooper_pro_monthly' ? (envMap.PAYSTACK_PLAN_CODE || input.paystackPlanCode) : undefined) ||
      undefined
  }

  return {
    ok: true,
    bearerToken: match[1].trim(),
    offer,
    paystackPlanCode: resolvedPlanCode,
    callbackUrl,
  }
}

export interface HandlerHttpResult {
  status: number
  body: Record<string, unknown>
}

export interface PaystackEnv {
  PAYSTACK_SECRET_KEY?: string
  PAYSTACK_PLAN_CODE?: string
  PAYSTACK_PLAN_HOOPER_MONTHLY?: string
  PAYSTACK_PLAN_ORGANIZER_MONTHLY?: string
  SUPABASE_URL?: string
  VITE_SUPABASE_URL?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
  VITE_SUPABASE_ANON_KEY?: string
}

/**
 * Framework-agnostic Paystack checkout initializer shared by Netlify Functions and Vercel API routes.
 * Server computes exact kobo pricing from PLAN_CATALOG — client amounts are never trusted.
 */
export async function processPaystackInitialize(input: {
  method?: string
  authHeader?: string | string[]
  body: Record<string, unknown>
  env: PaystackEnv
  fetchImpl?: typeof fetch
  verifyUser?: (token: string, supabaseUrl: string, supabaseKey: string) => Promise<{ id: string; email: string } | null>
}): Promise<HandlerHttpResult> {
  const supabaseUrl = input.env.SUPABASE_URL ?? input.env.VITE_SUPABASE_URL
  const supabaseKey = input.env.SUPABASE_SERVICE_ROLE_KEY ?? input.env.VITE_SUPABASE_ANON_KEY

  const check = validateInitializeRequest({
    method: input.method,
    authHeader: input.authHeader,
    paystackSecretKey: input.env.PAYSTACK_SECRET_KEY,
    paystackPlanCode: input.env.PAYSTACK_PLAN_CODE,
    paystackPlanEnv: {
      PAYSTACK_PLAN_HOOPER_MONTHLY: input.env.PAYSTACK_PLAN_HOOPER_MONTHLY,
      PAYSTACK_PLAN_ORGANIZER_MONTHLY: input.env.PAYSTACK_PLAN_ORGANIZER_MONTHLY,
      PAYSTACK_PLAN_CODE: input.env.PAYSTACK_PLAN_CODE,
    },
    supabaseUrl,
    supabaseKey,
    planCode: input.body.plan_code,
    callbackUrl: input.body.callback_url,
  })
  if (!check.ok) {
    return { status: check.status, body: { code: check.code, error: check.error } }
  }

  const verifiedUser = input.verifyUser
    ? await input.verifyUser(check.bearerToken, supabaseUrl!, supabaseKey!)
    : await (async () => {
        const sb = createClient(supabaseUrl!, supabaseKey!, { auth: { persistSession: false } })
        const { data, error } = await sb.auth.getUser(check.bearerToken)
        if (error || !data.user || !data.user.email) return null
        return { id: data.user.id, email: data.user.email }
      })()

  if (!verifiedUser) {
    return { status: 401, body: { code: 'INVALID_SESSION', error: 'Invalid or expired session.' } }
  }

  const payload: Record<string, unknown> = {
    email: verifiedUser.email,
    amount: check.offer.amountKobo,
    currency: PAYSTACK_CURRENCY,
    callback_url: check.callbackUrl,
    metadata: {
      user_id: verifiedUser.id,
      plan_code: check.offer.code,
      product: check.offer.code,
    },
  }
  if (check.paystackPlanCode) {
    payload.plan = check.paystackPlanCode
  }

  const doFetch = input.fetchImpl ?? fetch
  const psRes = await doFetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + input.env.PAYSTACK_SECRET_KEY!,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  })

  const psJson = (await psRes.json().catch(() => ({}))) as {
    status?: boolean
    message?: string
    data?: { authorization_url?: string; access_code?: string; reference?: string }
  }

  if (!psRes.ok || !psJson.status || !psJson.data?.authorization_url) {
    return {
      status: 502,
      body: {
        code: 'PAYSTACK_INIT_FAILED',
        error: psJson.message ?? 'Paystack failed to initialize transaction.',
      },
    }
  }

  return {
    status: 200,
    body: {
      authorization_url: psJson.data.authorization_url,
      access_code: psJson.data.access_code,
      reference: psJson.data.reference,
      plan_code: check.offer.code,
      amount_kobo: check.offer.amountKobo,
    },
  }
}

export interface WebhookProfileRow {
  id: string
  subscription_status?: string | null
  subscription_updated_at?: string | null
  paystack_customer_code?: string | null
  paystack_subscription_code?: string | null
  plan_code?: string | null
  pro_expires_at?: string | null
  organizer_status?: string | null
  organizer_expires_at?: string | null
  organizer_event_credits?: number | null
}

export interface WebhookStore {
  findUserIdBySubscriptionCode(code: string): Promise<string | null>
  findUserIdByCustomerCode(code: string): Promise<string | null>
  findUserIdByEmail(email: string): Promise<string | null>
  getProfile(userId: string): Promise<WebhookProfileRow | null>
  updateProfile(userId: string, patch: Record<string, unknown>): Promise<string | null>
  logActivationEvent(userId: string, update: ExtractedWebhookUpdate): Promise<void>
}

function createSupabaseWebhookStore(supabaseUrl: string, serviceRoleKey: string): WebhookStore {
  const sb = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } })
  return {
    async findUserIdBySubscriptionCode(code) {
      const { data } = await sb.from('profiles').select('id').eq('paystack_subscription_code', code).maybeSingle()
      return data?.id ? String(data.id) : null
    },
    async findUserIdByCustomerCode(code) {
      const { data } = await sb.from('profiles').select('id').eq('paystack_customer_code', code).maybeSingle()
      return data?.id ? String(data.id) : null
    },
    async findUserIdByEmail(email) {
      const { data } = await sb.auth.admin.listUsers({ page: 1, perPage: 1000 })
      const match = data?.users?.find((u) => u.email?.toLowerCase() === email)
      return match?.id ?? null
    },
    async getProfile(userId) {
      const { data } = await sb
        .from('profiles')
        .select('id, subscription_status, subscription_updated_at, paystack_customer_code, paystack_subscription_code, plan_code, pro_expires_at, organizer_status, organizer_expires_at, organizer_event_credits')
        .eq('id', userId)
        .maybeSingle()
      return (data as WebhookProfileRow | null) ?? null
    },
    async updateProfile(userId, patch) {
      const { error } = await sb.from('profiles').update(patch).eq('id', userId)
      return error ? error.message : null
    },
    async logActivationEvent(userId, update) {
      await sb.from('analytics_events').insert({
        user_id: userId,
        event_name: 'subscription_activated',
        properties: { source: 'paystack_webhook', event: update.event, plan_code: update.plan_code, group: update.group },
      })
    },
  }
}

/**
 * Framework-agnostic Paystack webhook processor shared by Netlify Functions and Vercel API routes.
 * Preserves HMAC-SHA512 raw-body signature verification, out-of-order protection, and idempotency.
 */
export async function processPaystackWebhook(input: {
  method?: string
  signatureHeader?: string | string[]
  rawBody: string | Buffer
  env: PaystackEnv
  store?: WebhookStore
}): Promise<HandlerHttpResult> {
  if (input.method !== 'POST') {
    return { status: 405, body: { error: 'Use POST.' } }
  }

  const secretKey = input.env.PAYSTACK_SECRET_KEY
  if (!secretKey) {
    return { status: 503, body: { code: 'PAYSTACK_NOT_CONFIGURED', error: 'PAYSTACK_SECRET_KEY is not configured.' } }
  }

  if (!verifyPaystackSignature(input.rawBody, input.signatureHeader, secretKey)) {
    return { status: 401, body: { error: 'Invalid Paystack signature.' } }
  }

  let payload: PaystackWebhookPayload
  try {
    const text = Buffer.isBuffer(input.rawBody) ? input.rawBody.toString('utf8') : input.rawBody
    payload = JSON.parse(text) as PaystackWebhookPayload
  } catch {
    return { status: 400, body: { error: 'Invalid JSON payload.' } }
  }

  const update = extractWebhookUpdate(payload)
  if (!update) {
    return { status: 200, body: { received: true, ignored: true } }
  }

  let store = input.store
  if (!store) {
    const supabaseUrl = input.env.SUPABASE_URL ?? input.env.VITE_SUPABASE_URL
    const serviceRoleKey = input.env.SUPABASE_SERVICE_ROLE_KEY
    if (!supabaseUrl || !serviceRoleKey) {
      return { status: 503, body: { error: 'Supabase service role credentials are not configured.' } }
    }
    store = createSupabaseWebhookStore(supabaseUrl, serviceRoleKey)
  }

  let targetUserId = update.user_id
  if (!targetUserId && update.paystack_subscription_code) {
    targetUserId = await store.findUserIdBySubscriptionCode(update.paystack_subscription_code)
  }
  if (!targetUserId && update.paystack_customer_code) {
    targetUserId = await store.findUserIdByCustomerCode(update.paystack_customer_code)
  }
  if (!targetUserId && update.email) {
    targetUserId = await store.findUserIdByEmail(update.email)
  }

  if (!targetUserId) {
    return { status: 200, body: { received: true, updated: false, reason: 'user_not_found' } }
  }

  const current = await store.getProfile(targetUserId)
  if (current && !shouldApplyWebhookUpdate(current.subscription_updated_at, update.event_timestamp)) {
    return { status: 200, body: { received: true, updated: false, reason: 'stale_event' } }
  }

  const patch: Record<string, unknown> = {
    subscription_updated_at: update.event_timestamp ?? new Date().toISOString(),
  }
  if (update.paystack_customer_code) patch.paystack_customer_code = update.paystack_customer_code
  if (update.paystack_subscription_code) patch.paystack_subscription_code = update.paystack_subscription_code

  if (update.group === 'hooper_pro') {
    const isDuplicate =
      current &&
      current.subscription_status === update.subscription_status &&
      current.plan_code === update.plan_code &&
      (!update.pro_expires_at || current.pro_expires_at === update.pro_expires_at) &&
      (!update.paystack_customer_code || current.paystack_customer_code === update.paystack_customer_code) &&
      (!update.paystack_subscription_code || current.paystack_subscription_code === update.paystack_subscription_code)
    if (isDuplicate) {
      return { status: 200, body: { received: true, updated: false, duplicate: true } }
    }
    patch.subscription_status = update.subscription_status
    patch.plan_tier = update.plan_tier
    patch.plan_code = update.plan_code
    if (update.pro_expires_at) patch.pro_expires_at = update.pro_expires_at
  } else {
    // Organizer tier updates
    if (update.organizer_event_credits_delta > 0) {
      // Idempotency guard for exact same timestamp replay on one-time event pass
      if (current && update.event_timestamp && current.subscription_updated_at === update.event_timestamp) {
        return { status: 200, body: { received: true, updated: false, duplicate: true } }
      }
      patch.organizer_event_credits = (current?.organizer_event_credits ?? 0) + update.organizer_event_credits_delta
    }
    if (update.organizer_status) {
      patch.organizer_status = update.organizer_status
    }
    if (update.organizer_expires_at) {
      patch.organizer_expires_at = update.organizer_expires_at
    }
  }

  const updateError = await store.updateProfile(targetUserId, patch)
  if (updateError) {
    return { status: 500, body: { error: updateError } }
  }

  const isNewActivation =
    update.group === 'hooper_pro'
      ? update.subscription_status === 'active' && current?.subscription_status !== 'active'
      : update.organizer_event_credits_delta > 0 || (update.organizer_status === 'active' && current?.organizer_status !== 'active')

  if (isNewActivation) {
    try {
      await store.logActivationEvent(targetUserId, update)
    } catch { /* non-fatal */ }
  }

  return {
    status: 200,
    body: {
      received: true,
      updated: true,
      user_id: targetUserId,
      group: update.group,
      plan_code: update.plan_code,
      subscription_status: update.subscription_status,
      organizer_status: update.organizer_status,
      organizer_event_credits_delta: update.organizer_event_credits_delta,
    },
  }
}
