import type { IncomingMessage, ServerResponse } from 'node:http'
import { createClient } from '@supabase/supabase-js'
import {
  extractWebhookUpdate,
  shouldApplyWebhookUpdate,
  verifyPaystackSignature,
  type PaystackWebhookPayload,
} from '../_lib/paystack.js'

export const config = {
  api: {
    bodyParser: false,
  },
}

interface ApiRequest extends IncomingMessage {
  body?: unknown
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(body))
}

async function readRawBody(req: ApiRequest): Promise<Buffer> {
  if (Buffer.isBuffer(req.body)) return req.body
  if (typeof req.body === 'string') return Buffer.from(req.body, 'utf8')
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  if (chunks.length > 0) return Buffer.concat(chunks)
  if (req.body && typeof req.body === 'object') return Buffer.from(JSON.stringify(req.body), 'utf8')
  return Buffer.alloc(0)
}

export default async function handler(req: ApiRequest, res: ServerResponse) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Use POST.' })
  }

  const secretKey = process.env.PAYSTACK_SECRET_KEY
  if (!secretKey) {
    return sendJson(res, 503, { error: 'PAYSTACK_SECRET_KEY is not configured.' })
  }

  const rawBody = await readRawBody(req)
  const signature = req.headers['x-paystack-signature']
  if (!verifyPaystackSignature(rawBody, signature, secretKey)) {
    return sendJson(res, 401, { error: 'Invalid Paystack signature.' })
  }

  let payload: PaystackWebhookPayload
  try {
    payload = JSON.parse(rawBody.toString('utf8')) as PaystackWebhookPayload
  } catch {
    return sendJson(res, 400, { error: 'Invalid JSON payload.' })
  }

  const update = extractWebhookUpdate(payload)
  if (!update) {
    return sendJson(res, 200, { received: true, ignored: true })
  }

  const supabaseUrl = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceRoleKey) {
    return sendJson(res, 503, { error: 'Supabase service role credentials are not configured.' })
  }

  const sb = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false } })

  let targetUserId = update.user_id

  if (!targetUserId && update.paystack_subscription_code) {
    const { data } = await sb
      .from('profiles')
      .select('id')
      .eq('paystack_subscription_code', update.paystack_subscription_code)
      .maybeSingle()
    if (data?.id) targetUserId = String(data.id)
  }

  if (!targetUserId && update.paystack_customer_code) {
    const { data } = await sb
      .from('profiles')
      .select('id')
      .eq('paystack_customer_code', update.paystack_customer_code)
      .maybeSingle()
    if (data?.id) targetUserId = String(data.id)
  }

  if (!targetUserId && update.email) {
    const { data } = await sb.auth.admin.listUsers({ page: 1, perPage: 1000 })
    const match = data?.users?.find((u) => u.email?.toLowerCase() === update.email)
    if (match?.id) targetUserId = match.id
  }

  if (!targetUserId) {
    return sendJson(res, 200, { received: true, updated: false, reason: 'user_not_found' })
  }

  // Fetch current profile state for idempotency and out-of-order protection.
  const { data: current } = await sb
    .from('profiles')
    .select('subscription_status, subscription_updated_at, paystack_customer_code, paystack_subscription_code')
    .eq('id', targetUserId)
    .maybeSingle()

  if (current && !shouldApplyWebhookUpdate(current.subscription_updated_at as string | null, update.event_timestamp)) {
    return sendJson(res, 200, { received: true, updated: false, reason: 'stale_event' })
  }

  if (
    current &&
    current.subscription_status === update.subscription_status &&
    (!update.paystack_customer_code || current.paystack_customer_code === update.paystack_customer_code) &&
    (!update.paystack_subscription_code || current.paystack_subscription_code === update.paystack_subscription_code)
  ) {
    return sendJson(res, 200, { received: true, updated: false, duplicate: true })
  }

  const patch: Record<string, unknown> = {
    subscription_status: update.subscription_status,
    plan_tier: update.plan_tier,
    subscription_updated_at: update.event_timestamp ?? new Date().toISOString(),
  }
  if (update.paystack_customer_code) patch.paystack_customer_code = update.paystack_customer_code
  if (update.paystack_subscription_code) patch.paystack_subscription_code = update.paystack_subscription_code

  const { error } = await sb.from('profiles').update(patch).eq('id', targetUserId)
  if (error) {
    // Best-effort server error log via service_role
    await sb.from('error_logs').insert({
      user_id: targetUserId,
      source: 'api',
      severity: 'error',
      message: 'Paystack webhook profile update failed: ' + error.message,
      context: { event: update.event },
    })
    return sendJson(res, 500, { error: 'Failed to update profile subscription status.' })
  }

  // Beta KPI: Paystack Conversion numerator. Logged server-side with service_role,
  // only on a verified transition into 'active'. Idempotent: a user already
  // 'active' before this event is not counted again (renewals, re-deliveries).
  if (update.subscription_status === 'active' && current?.subscription_status !== 'active') {
    const { data: existing } = await sb
      .from('analytics_events')
      .select('id')
      .eq('user_id', targetUserId)
      .eq('event_name', 'subscription_activated')
      .limit(1)
    if (!existing || existing.length === 0) {
      const { error: analyticsError } = await sb.from('analytics_events').insert({
        user_id: targetUserId,
        event_name: 'subscription_activated',
        properties: { event: update.event, plan: 'pro' },
      })
      if (analyticsError) {
        await sb.from('error_logs').insert({
          user_id: targetUserId,
          source: 'api',
          severity: 'warn',
          message: 'subscription_activated analytics insert failed: ' + analyticsError.message,
          context: { area: 'billing', event: update.event },
        })
      }
    }
  }

  return sendJson(res, 200, {
    received: true,
    updated: true,
    event: update.event,
    subscription_status: update.subscription_status,
  })
}
