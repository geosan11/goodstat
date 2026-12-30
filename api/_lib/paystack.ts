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

export interface PaystackEnv {
  PAYSTACK_SECRET_KEY?: string
  PAYSTACK_PLAN_CODE?: string
  PAYSTACK_PLAN_HOOPER_MONTHLY?: string
  PAYSTACK_PLAN_ORGANIZER_MONTHLY?: string
  SUPABASE_URL?: string
  VITE_SUPABASE_URL?: string
  SUPABASE_SERVICE_ROLE_KEY?: string
  VITE_SUPABASE_ANON_KEY?: string
  APP_URL?: string
  URL?: string
  DEPLOY_PRIME_URL?: string
  VERCEL_URL?: string
  NODE_ENV?: string
}

/** Resolves a client-supplied plan_code strictly against the server-side catalog (defaults to hooper_pro_monthly for initialize). */
export function resolvePlanOffer(raw: unknown): ServerPlanOffer | null {
  if (raw === undefined || raw === null || raw === '') {
    return PLAN_CATALOG.hooper_pro_monthly
  }
  if (typeof raw !== 'string') return null
  const key = raw.trim() as PlanOfferCode
  return Object.prototype.hasOwnProperty.call(PLAN_CATALOG, key) ? PLAN_CATALOG[key] : null
}

/** Strictly resolves a webhook's plan offer from metadata.plan_code OR Paystack's data.plan.plan_code env mapping. Never silently defaults. */
export function resolveWebhookPlanOffer(
  metadataPlanCode: unknown,
  paystackPlanCode: unknown,
  env?: Pick<PaystackEnv, 'PAYSTACK_PLAN_HOOPER_MONTHLY' | 'PAYSTACK_PLAN_ORGANIZER_MONTHLY' | 'PAYSTACK_PLAN_CODE'>,
): ServerPlanOffer | null {
  if (typeof metadataPlanCode === 'string' && metadataPlanCode.trim()) {
    const key = metadataPlanCode.trim() as PlanOfferCode
    return Object.prototype.hasOwnProperty.call(PLAN_CATALOG, key) ? PLAN_CATALOG[key] : null
  }
  if (typeof paystackPlanCode === 'string' && paystackPlanCode.trim()) {
    const psCode = paystackPlanCode.trim()
    if (env?.PAYSTACK_PLAN_ORGANIZER_MONTHLY && psCode === env.PAYSTACK_PLAN_ORGANIZER_MONTHLY) {
      return PLAN_CATALOG.organizer_pro_monthly
    }
    if (
      (env?.PAYSTACK_PLAN_HOOPER_MONTHLY && psCode === env.PAYSTACK_PLAN_HOOPER_MONTHLY) ||
      (env?.PAYSTACK_PLAN_CODE && psCode === env.PAYSTACK_PLAN_CODE)
    ) {
      return PLAN_CATALOG.hooper_pro_monthly
    }
  }
  return null
}

export type PaystackPlanCodes = Pick<PaystackEnv, 'PAYSTACK_PLAN_HOOPER_MONTHLY' | 'PAYSTACK_PLAN_ORGANIZER_MONTHLY' | 'PAYSTACK_PLAN_CODE'>

const BILLING_SETTINGS_TIMEOUT_MS = 3_000

function nonEmptyPlanCode(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

/** Reads current plan codes on every call so database changes apply without a redeploy. */
export async function loadPaystackPlanCodes(env: PaystackEnv): Promise<PaystackPlanCodes> {
  const fallback: PaystackPlanCodes = {
    PAYSTACK_PLAN_HOOPER_MONTHLY: env.PAYSTACK_PLAN_HOOPER_MONTHLY || env.PAYSTACK_PLAN_CODE || undefined,
    PAYSTACK_PLAN_ORGANIZER_MONTHLY: env.PAYSTACK_PLAN_ORGANIZER_MONTHLY || undefined,
    PAYSTACK_PLAN_CODE: env.PAYSTACK_PLAN_CODE || undefined,
  }
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY
  if (!serviceRoleKey) return fallback
  const supabaseUrl = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL

  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const warn = (reason: string) => {
    console.warn('[paystack] Could not read billing_settings; using environment plan codes (' + reason + ').')
    return fallback
  }
  try {
    if (!supabaseUrl) return warn('Supabase URL missing')
    const sb = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        resolve(null)
      }, BILLING_SETTINGS_TIMEOUT_MS)
    })
    const result = await Promise.race([
      sb.from('billing_settings')
        .select('hooper_monthly_plan_code, organizer_monthly_plan_code')
        .eq('id', 1)
        .abortSignal(controller.signal)
        .maybeSingle(),
      timeout,
    ])
    if (!result) {
      controller.abort()
      return warn('timeout')
    }
    if (result.error) return warn(result.error.code || 'database error')
    const dbHooper = nonEmptyPlanCode(result.data?.hooper_monthly_plan_code)
    const dbOrganizer = nonEmptyPlanCode(result.data?.organizer_monthly_plan_code)
    return {
      PAYSTACK_PLAN_HOOPER_MONTHLY: dbHooper ?? fallback.PAYSTACK_PLAN_HOOPER_MONTHLY,
      PAYSTACK_PLAN_ORGANIZER_MONTHLY: dbOrganizer ?? fallback.PAYSTACK_PLAN_ORGANIZER_MONTHLY,
      // Keep legacy recognition only when the database has not replaced the Hooper plan.
      PAYSTACK_PLAN_CODE: dbHooper ? undefined : fallback.PAYSTACK_PLAN_CODE,
    }
  } catch {
    return warn(controller.signal.aborted ? 'timeout' : 'database error')
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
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
    id?: string | number
    reference?: string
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
  event_key: string
  reference: string | null
  group: 'hooper_pro' | 'organizer'
  plan_code: PlanOfferCode
  billing_mode: 'recurring' | 'one_time'
  duration_days: number | null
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

function addDaysFromMs(baseMs: number, days: number): string {
  return new Date(baseMs + days * 86_400_000).toISOString()
}

/**
 * Extracts and validates a billing update from a Paystack webhook payload.
 * Strictly requires a recognized plan_code (via metadata.plan_code or data.plan.plan_code)
 * and strict NGN currency + finite amount >= offer.amountKobo on charge.success.
 */
export function extractWebhookUpdate(
  payload: PaystackWebhookPayload,
  env?: Pick<PaystackEnv, 'PAYSTACK_PLAN_HOOPER_MONTHLY' | 'PAYSTACK_PLAN_ORGANIZER_MONTHLY' | 'PAYSTACK_PLAN_CODE'>,
): ExtractedWebhookUpdate | null {
  const event = typeof payload?.event === 'string' ? payload.event : ''
  const status = mapPaystackEventToStatus(event)
  if (!status) return null

  const data = payload.data ?? {}

  const offer = resolveWebhookPlanOffer(data.metadata?.plan_code, data.plan?.plan_code, env)
  if (!offer) return null

  if (event === 'charge.success') {
    if (typeof data.currency !== 'string' || data.currency.trim().toUpperCase() !== PAYSTACK_CURRENCY) {
      return null
    }
    if (typeof data.amount !== 'number' || !Number.isFinite(data.amount) || data.amount < offer.amountKobo) {
      return null
    }
  } else if (typeof data.currency === 'string' && data.currency.trim().toUpperCase() !== PAYSTACK_CURRENCY) {
    return null
  }

  const userId = typeof data.metadata?.user_id === 'string' && data.metadata.user_id.trim() ? data.metadata.user_id.trim() : null
  const email = typeof data.customer?.email === 'string' && data.customer.email.trim() ? data.customer.email.trim().toLowerCase() : null
  const customerCode = typeof data.customer?.customer_code === 'string' && data.customer.customer_code.trim() ? data.customer.customer_code.trim() : null
  const subscriptionCode = typeof data.subscription_code === 'string' && data.subscription_code.trim() ? data.subscription_code.trim() : null
  const reference = typeof data.reference === 'string' && data.reference.trim() ? data.reference.trim() : null
  const rawTs = data.paid_at ?? data.created_at ?? data.createdAt
  const eventTimestamp = typeof rawTs === 'string' && !Number.isNaN(Date.parse(rawTs)) ? new Date(rawTs).toISOString() : null
  const anchorMs = eventTimestamp ? Date.parse(eventTimestamp) : Date.now()

  const idPart = reference ?? (data.id !== undefined ? String(data.id) : null) ?? subscriptionCode ?? userId ?? email ?? 'anon'
  const eventKey = reference
    ? `${event}:${reference}`
    : `${event}:${idPart}:${eventTimestamp ?? 'no_ts'}:${offer.code}`

  const isOrganizer = offer.group === 'organizer'
  const isEventPass = offer.code === 'organizer_event_pass'

  const proExpiresAt =
    !isOrganizer && status === 'active' && offer.billingMode === 'one_time' && offer.durationDays
      ? addDaysFromMs(anchorMs, offer.durationDays)
      : null

  const organizerExpiresAt =
    isOrganizer && !isEventPass && status === 'active' && offer.billingMode === 'one_time' && offer.durationDays
      ? addDaysFromMs(anchorMs, offer.durationDays)
      : null

  return {
    event,
    event_key: eventKey,
    reference,
    group: offer.group,
    plan_code: offer.code,
    billing_mode: offer.billingMode,
    duration_days: offer.durationDays,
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
 * strictly newer subscription_updated_at timestamp than the incoming event, ignore it.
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

function normalizeOrigin(raw: string | undefined): string | null {
  if (!raw || !raw.trim()) return null
  const val = raw.trim()
  const withScheme = /^https?:\/\//i.test(val) ? val : 'https://' + val
  try {
    return new URL(withScheme).origin
  } catch {
    return null
  }
}

/**
 * Validates callback_url against configured app origins (and localhost in non-production)
 * to prevent open redirects via Paystack checkout initialization.
 */
export function sanitizeCallbackUrl(rawCallbackUrl: unknown, env?: PaystackEnv): string | undefined {
  const allowedOrigins = new Set<string>()
  for (const candidate of [env?.APP_URL, env?.URL, env?.DEPLOY_PRIME_URL, env?.VERCEL_URL]) {
    const origin = normalizeOrigin(candidate)
    if (origin) allowedOrigins.add(origin)
  }

  const isProd = env?.NODE_ENV === 'production'
  const fallbackOrigin = [...allowedOrigins][0]

  if (typeof rawCallbackUrl === 'string' && rawCallbackUrl.trim()) {
    try {
      const parsed = new URL(rawCallbackUrl.trim())
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'
        if (allowedOrigins.has(parsed.origin) || (!isProd && isLocal)) {
          return parsed.toString()
        }
      }
    } catch {
      // fall through to safe fallback
    }
  }

  return fallbackOrigin ? fallbackOrigin + '/profile?billing=callback' : undefined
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
  env?: PaystackEnv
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

  const callbackUrl = sanitizeCallbackUrl(input.callbackUrl, input.env)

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
    env: input.env,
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

  let paystackPlanCode = check.paystackPlanCode
  if (check.offer.billingMode === 'recurring' && check.offer.envPlanKey) {
    const plans = await loadPaystackPlanCodes(input.env)
    paystackPlanCode =
      plans[check.offer.envPlanKey] ||
      (check.offer.code === 'hooper_pro_monthly' ? plans.PAYSTACK_PLAN_CODE : undefined) ||
      undefined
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
  if (paystackPlanCode) {
    payload.plan = paystackPlanCode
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

export interface EventTicketWebhookMeta {
  event_id: string
  ticket_type: 'TEAM' | 'SPECTATOR_REG' | 'SPECTATOR_VIP' | 'SNACK_PACK'
  attendee_name: string
  attendee_email?: string | null
  amount_ngn: number
  has_snack_pack?: boolean
  registration_id?: string | null
  user_id?: string | null
}

export interface WebhookStore {
  /** Atomically claims event_key in paystack_webhook_events. Returns false if already processed. */
  claimWebhookEvent?(entry: { event_key: string; reference: string | null; event: string; user_id: string | null }): Promise<boolean>
  findUserIdBySubscriptionCode(code: string): Promise<string | null>
  findUserIdByCustomerCode(code: string): Promise<string | null>
  findUserIdByEmail(email: string): Promise<string | null>
  getProfile(userId: string): Promise<WebhookProfileRow | null>
  updateProfile(userId: string, patch: Record<string, unknown>): Promise<string | null>
  logActivationEvent(userId: string, update: ExtractedWebhookUpdate): Promise<void>
  /** Issue a verified tournament ticket after charge.success (HMAC payload generated server-side). */
  issueVerifiedEventTicket?(input: EventTicketWebhookMeta & { paystack_reference: string }): Promise<{ ticket_id: string } | null>
  /** Mark a team registration paid after verified Paystack charge (does not rely on client flips). */
  markRegistrationPaidVerified?(input: { registration_id: string; paystack_reference: string }): Promise<boolean>
  /** Confirm an open-event delegate team registration via transactional RPC (re-checks division cap). */
  confirmEventTeamRegistrationPayment?(input: {
    registration_id: string
    payment_reference: string
    amount_ngn?: number
  }): Promise<{ ok: boolean; error?: string }>
}

function createSupabaseWebhookStore(supabaseUrl: string, serviceRoleKey: string): WebhookStore {
  const sb = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } })
  return {
    async claimWebhookEvent(entry) {
      const { error } = await sb.from('paystack_webhook_events').insert(entry)
      if (!error) return true
      // Postgres unique_violation (23505) means this exact webhook event was already processed
      if ((error as { code?: string }).code === '23505') return false
      // If table hasn't been migrated yet, allow fallback timestamp check instead of crashing
      return true
    },
    async findUserIdBySubscriptionCode(code) {
      const { data } = await sb.from('profiles').select('id').eq('paystack_subscription_code', code).maybeSingle()
      return data?.id ? String(data.id) : null
    },
    async findUserIdByCustomerCode(code) {
      const { data } = await sb.from('profiles').select('id').eq('paystack_customer_code', code).maybeSingle()
      return data?.id ? String(data.id) : null
    },
    async findUserIdByEmail(email) {
      const target = email.toLowerCase()
      const perPage = 1000
      for (let page = 1; page <= 50; page++) {
        const { data, error } = await sb.auth.admin.listUsers({ page, perPage })
        if (error) return null
        const users = data?.users ?? []
        const match = users.find((u) => u.email?.toLowerCase() === target)
        if (match?.id) return match.id
        if (users.length < perPage) break
      }
      return null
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
    async issueVerifiedEventTicket(input) {
      const { randomBytes, createHmac } = await import('node:crypto')
      const ticketId = crypto.randomUUID()
      const hmacSecret = randomBytes(16).toString('hex')
      const message = 'GS|' + input.event_id + '|' + ticketId + '|' + input.ticket_type
      const payloadHmac = createHmac('sha256', hmacSecret).update(message).digest('hex')
      const payload = message + '|' + payloadHmac
      const row = {
        id: ticketId,
        event_id: input.event_id,
        user_id: input.user_id ?? null,
        registration_id: input.registration_id ?? null,
        attendee_name: input.attendee_name,
        attendee_email: input.attendee_email ?? null,
        ticket_type: input.ticket_type,
        has_snack_pack: Boolean(input.has_snack_pack || input.ticket_type === 'SNACK_PACK'),
        amount_ngn: Math.max(0, Math.round(input.amount_ngn || 0)),
        payment_status: 'paid',
        payment_method: 'paystack',
        payment_reference: input.paystack_reference,
        paystack_reference: input.paystack_reference,
        issuance_source: 'paystack_verified',
        issued_by: null,
        issued_at: new Date().toISOString(),
        audit_note: 'paystack charge.success',
        hmac_secret: hmacSecret,
        payload_hmac: payloadHmac,
        payload,
        gate_checked_in: false,
        snack_redeemed: false,
        gate_redemption_synced: false,
        snack_redemption_synced: false,
        gate_conflict: false,
        snack_conflict: false,
      }
      const { error } = await sb.from('tickets').upsert(row, { onConflict: 'paystack_reference' }).select('id').maybeSingle()
      // Fallback: plain insert if unique on paystack_reference is absent
      if (error) {
        const ins = await sb.from('tickets').insert(row).select('id').maybeSingle()
        if (ins.error) return null
        return { ticket_id: String(ins.data?.id ?? ticketId) }
      }
      return { ticket_id: ticketId }
    },
    async markRegistrationPaidVerified(input) {
      const { error } = await sb
        .from('event_registrations')
        .update({
          payment_status: 'paid',
          payment_method: 'paystack',
          payment_reference: input.paystack_reference,
          paid_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', input.registration_id)
        .neq('payment_status', 'refunded')
      return !error
    },
    async confirmEventTeamRegistrationPayment(input) {
      const { error } = await sb.rpc('confirm_event_team_payment', {
        p_registration_id: input.registration_id,
        p_payment_reference: input.payment_reference,
        p_amount_ngn: input.amount_ngn ?? null,
      })
      if (error) return { ok: false, error: error.message }
      return { ok: true }
    },
  }
}

function sameTimestamp(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const ma = Date.parse(a)
  const mb = Date.parse(b)
  return !Number.isNaN(ma) && !Number.isNaN(mb) && ma === mb
}

/**
 * Framework-agnostic Paystack webhook processor shared by Netlify Functions and Vercel API routes.
 * Preserves HMAC-SHA512 raw-body signature verification, paystack_webhook_events idempotency,
 * out-of-order protection, and stacking/clearing of expiry timestamps.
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

  let webhookEnv: PaystackPlanCodes = input.env
  const event = payload?.event
  const metadataPlan = payload?.data?.metadata?.plan_code
  const webhookPlan = payload?.data?.plan?.plan_code
  if (
    typeof event === 'string' &&
    mapPaystackEventToStatus(event) &&
    !(typeof metadataPlan === 'string' && metadataPlan.trim()) &&
    typeof webhookPlan === 'string' &&
    webhookPlan.trim()
  ) {
    webhookEnv = await loadPaystackPlanCodes(input.env)
  }

  const update = extractWebhookUpdate(payload, webhookEnv)
  if (!update) {
    const meta = (payload?.data?.metadata ?? {}) as Record<string, unknown>
    // Delegate team registration confirmation (metadata.product = 'event_team_registration').
    // Server-authoritative RPC re-checks division cap under a row lock so oversells are rejected.
    if (
      payload?.event === 'charge.success' &&
      meta.product === 'event_team_registration' &&
      typeof payload.data?.reference === 'string' &&
      typeof meta.registration_id === 'string' &&
      meta.registration_id.trim()
    ) {
      let storeEarly = input.store
      if (!storeEarly) {
        const supabaseUrl = input.env.SUPABASE_URL ?? input.env.VITE_SUPABASE_URL
        const serviceRoleKey = input.env.SUPABASE_SERVICE_ROLE_KEY
        if (!supabaseUrl || !serviceRoleKey) {
          return { status: 503, body: { error: 'Supabase service role credentials are not configured.' } }
        }
        storeEarly = createSupabaseWebhookStore(supabaseUrl, serviceRoleKey)
      }
      if (storeEarly.confirmEventTeamRegistrationPayment) {
        const reference = payload.data.reference.trim()
        const registrationId = meta.registration_id.trim()
        const amountNgn = typeof payload.data?.amount === 'number'
          ? Math.max(0, Math.round(payload.data.amount / 100))
          : undefined
        if (storeEarly.claimWebhookEvent) {
          const claimed = await storeEarly.claimWebhookEvent({
            event_key: 'charge.success:' + reference + ':event_team_registration',
            reference,
            event: 'charge.success',
            user_id: typeof meta.user_id === 'string' ? meta.user_id : null,
          })
          if (!claimed) return { status: 200, body: { received: true, updated: false, duplicate: true } }
        }
        const confirmed = await storeEarly.confirmEventTeamRegistrationPayment({
          registration_id: registrationId,
          payment_reference: reference,
          amount_ngn: amountNgn,
        })
        if (!confirmed.ok) {
          const errMsg = confirmed.error ?? 'team_payment_confirmation_failed'
          const reason = errMsg.includes('division_full') ? 'division_full' : errMsg
          return {
            status: 200,
            body: {
              received: true,
              updated: false,
              reason,
              registration_id: registrationId,
            },
          }
        }
        return {
          status: 200,
          body: {
            received: true,
            updated: true,
            registration_id: registrationId,
          },
        }
      }
    }
    // Still allow verified event_ticket charges that carry no subscription plan_code.
    if (
      payload?.event === 'charge.success' &&
      meta.product === 'event_ticket' &&
      typeof payload.data?.reference === 'string'
    ) {
      let storeEarly = input.store
      if (!storeEarly) {
        const supabaseUrl = input.env.SUPABASE_URL ?? input.env.VITE_SUPABASE_URL
        const serviceRoleKey = input.env.SUPABASE_SERVICE_ROLE_KEY
        if (!supabaseUrl || !serviceRoleKey) {
          return { status: 503, body: { error: 'Supabase service role credentials are not configured.' } }
        }
        storeEarly = createSupabaseWebhookStore(supabaseUrl, serviceRoleKey)
      }
      if (storeEarly.issueVerifiedEventTicket) {
        const eventId = typeof meta.event_id === 'string' ? meta.event_id : ''
        const ticketType = typeof meta.ticket_type === 'string' ? meta.ticket_type : ''
        const attendeeName = typeof meta.attendee_name === 'string' ? meta.attendee_name : ''
        const amountNgn = typeof meta.amount_ngn === 'number' ? meta.amount_ngn : Math.round((payload.data?.amount ?? 0) / 100)
        const validTypes = ['TEAM', 'SPECTATOR_REG', 'SPECTATOR_VIP', 'SNACK_PACK']
        const reference = payload.data.reference.trim()
        if (eventId && attendeeName && validTypes.includes(ticketType)) {
          if (storeEarly.claimWebhookEvent) {
            const claimed = await storeEarly.claimWebhookEvent({
              event_key: 'charge.success:' + reference + ':event_ticket',
              reference,
              event: 'charge.success',
              user_id: typeof meta.user_id === 'string' ? meta.user_id : null,
            })
            if (!claimed) return { status: 200, body: { received: true, updated: false, duplicate: true } }
          }
          const issued = await storeEarly.issueVerifiedEventTicket({
            event_id: eventId,
            ticket_type: ticketType as 'TEAM' | 'SPECTATOR_REG' | 'SPECTATOR_VIP' | 'SNACK_PACK',
            attendee_name: attendeeName,
            attendee_email: typeof meta.attendee_email === 'string' ? meta.attendee_email : (payload.data?.customer?.email ?? null),
            amount_ngn: amountNgn,
            has_snack_pack: Boolean(meta.has_snack_pack),
            registration_id: typeof meta.registration_id === 'string' ? meta.registration_id : null,
            user_id: typeof meta.user_id === 'string' ? meta.user_id : null,
            paystack_reference: reference,
          })
          if (ticketType === 'TEAM' && typeof meta.registration_id === 'string' && storeEarly.markRegistrationPaidVerified) {
            await storeEarly.markRegistrationPaidVerified({
              registration_id: meta.registration_id,
              paystack_reference: reference,
            })
          }
          return { status: 200, body: { received: true, updated: true, ticket_id: issued?.ticket_id ?? null } }
        }
      }
    }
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

  // Atomic idempotency claim via paystack_webhook_events (prevents retry double-credits & races)
  if (store.claimWebhookEvent) {
    const claimed = await store.claimWebhookEvent({
      event_key: update.event_key,
      reference: update.reference,
      event: update.event,
      user_id: targetUserId,
    })
    if (!claimed) {
      return { status: 200, body: { received: true, updated: false, duplicate: true } }
    }
  }

  const current = await store.getProfile(targetUserId)
  if (current && !shouldApplyWebhookUpdate(current.subscription_updated_at, update.event_timestamp)) {
    return { status: 200, body: { received: true, updated: false, reason: 'stale_event' } }
  }

  const anchorMs = update.event_timestamp ? Date.parse(update.event_timestamp) : Date.now()
  const patch: Record<string, unknown> = {
    subscription_updated_at: update.event_timestamp ?? new Date().toISOString(),
  }
  if (update.paystack_customer_code) patch.paystack_customer_code = update.paystack_customer_code
  if (update.paystack_subscription_code) patch.paystack_subscription_code = update.paystack_subscription_code

  if (update.group === 'hooper_pro') {
    let nextProExpiresAt: string | null | undefined = undefined
    if (update.subscription_status === 'active') {
      if (update.billing_mode === 'recurring') {
        // Clear any stale expired one-time pass timestamp when activating recurring Hooper Pro
        nextProExpiresAt = null
      } else if (update.duration_days) {
        // Stack remaining paid days when renewing an active one-time pass
        const existingMs = current?.pro_expires_at ? Date.parse(current.pro_expires_at) : Number.NaN
        const baseMs = !Number.isNaN(existingMs) && existingMs > anchorMs ? existingMs : anchorMs
        nextProExpiresAt = addDaysFromMs(baseMs, update.duration_days)
      }
    }

    const isDuplicate =
      current &&
      sameTimestamp(current.subscription_updated_at, update.event_timestamp) &&
      current.subscription_status === update.subscription_status &&
      current.plan_code === update.plan_code &&
      (!update.paystack_customer_code || current.paystack_customer_code === update.paystack_customer_code) &&
      (!update.paystack_subscription_code || current.paystack_subscription_code === update.paystack_subscription_code)
    if (isDuplicate) {
      return { status: 200, body: { received: true, updated: false, duplicate: true } }
    }
    patch.subscription_status = update.subscription_status
    patch.plan_tier = update.plan_tier
    patch.plan_code = update.plan_code
    if (nextProExpiresAt !== undefined) {
      patch.pro_expires_at = nextProExpiresAt
    }
  } else {
    // Organizer tier updates
    if (update.organizer_event_credits_delta > 0) {
      if (current && sameTimestamp(current.subscription_updated_at, update.event_timestamp)) {
        return { status: 200, body: { received: true, updated: false, duplicate: true } }
      }
      patch.organizer_event_credits = (current?.organizer_event_credits ?? 0) + update.organizer_event_credits_delta
    }
    if (update.organizer_status) {
      patch.organizer_status = update.organizer_status
      if (update.organizer_status === 'active' && update.billing_mode === 'recurring') {
        patch.organizer_expires_at = null
      }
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

  // Tournament ticket issuance (verified Paystack only) — metadata.product = 'event_ticket'
  let ticketIssued: string | null = null
  try {
    const meta = (payload.data?.metadata ?? {}) as Record<string, unknown>
    const product = typeof meta.product === 'string' ? meta.product : ''
    if (update.event === 'charge.success' && product === 'event_ticket' && update.reference && store.issueVerifiedEventTicket) {
      const eventId = typeof meta.event_id === 'string' ? meta.event_id : ''
      const ticketType = typeof meta.ticket_type === 'string' ? meta.ticket_type : ''
      const attendeeName = typeof meta.attendee_name === 'string' ? meta.attendee_name : ''
      const amountNgn = typeof meta.amount_ngn === 'number' ? meta.amount_ngn : Math.round((payload.data?.amount ?? 0) / 100)
      const validTypes = ['TEAM', 'SPECTATOR_REG', 'SPECTATOR_VIP', 'SNACK_PACK']
      if (eventId && attendeeName && validTypes.includes(ticketType)) {
        const issued = await store.issueVerifiedEventTicket({
          event_id: eventId,
          ticket_type: ticketType as 'TEAM' | 'SPECTATOR_REG' | 'SPECTATOR_VIP' | 'SNACK_PACK',
          attendee_name: attendeeName,
          attendee_email: typeof meta.attendee_email === 'string' ? meta.attendee_email : update.email,
          amount_ngn: amountNgn,
          has_snack_pack: Boolean(meta.has_snack_pack),
          registration_id: typeof meta.registration_id === 'string' ? meta.registration_id : null,
          user_id: typeof meta.user_id === 'string' ? meta.user_id : targetUserId,
          paystack_reference: update.reference,
        })
        ticketIssued = issued?.ticket_id ?? null
        if (ticketType === 'TEAM' && typeof meta.registration_id === 'string' && store.markRegistrationPaidVerified) {
          await store.markRegistrationPaidVerified({
            registration_id: meta.registration_id,
            paystack_reference: update.reference,
          })
        }
      }
    }
  } catch {
    /* ticket issuance must not fail the subscription webhook ack */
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
      ticket_id: ticketIssued,
    },
  }
}
