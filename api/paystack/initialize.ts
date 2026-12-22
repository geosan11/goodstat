import type { IncomingMessage, ServerResponse } from 'node:http'
import { createClient } from '@supabase/supabase-js'
import {
  PAYSTACK_CURRENCY,
  PAYSTACK_PLAN_AMOUNT_KOBO,
  validateInitializeRequest,
} from '../_lib/paystack.js'

interface ApiRequest extends IncomingMessage {
  body?: unknown
}
interface ApiResponse extends ServerResponse {
  status?: (code: number) => ApiResponse
  json?: (body: unknown) => void
}

function sendJson(res: ApiResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(body))
}

async function readJsonBody(req: ApiRequest): Promise<Record<string, unknown>> {
  if (req.body && typeof req.body === 'object') return req.body as Record<string, unknown>
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body) as Record<string, unknown> } catch { return {} }
  }
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  if (chunks.length === 0) return {}
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown> } catch { return {} }
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  const body = await readJsonBody(req)
  const supabaseUrl = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.VITE_SUPABASE_ANON_KEY

  const check = validateInitializeRequest({
    method: req.method,
    authHeader: req.headers.authorization,
    paystackSecretKey: process.env.PAYSTACK_SECRET_KEY,
    paystackPlanCode: process.env.PAYSTACK_PLAN_CODE,
    supabaseUrl,
    supabaseKey,
    callbackUrl: body.callback_url,
  })
  if (!check.ok) {
    return sendJson(res, check.status, { code: check.code, error: check.error })
  }

  const sb = createClient(supabaseUrl!, supabaseKey!, { auth: { persistSession: false } })
  const { data: userData, error: userErr } = await sb.auth.getUser(check.bearerToken)
  if (userErr || !userData.user || !userData.user.email) {
    return sendJson(res, 401, { code: 'INVALID_SESSION', error: 'Invalid or expired session.' })
  }

  const psRes = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + process.env.PAYSTACK_SECRET_KEY!,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: userData.user.email,
      amount: PAYSTACK_PLAN_AMOUNT_KOBO,
      currency: PAYSTACK_CURRENCY,
      plan: process.env.PAYSTACK_PLAN_CODE!,
      callback_url: check.callbackUrl,
      metadata: {
        user_id: userData.user.id,
        product: 'goodstat_pro_monthly',
      },
    }),
  })

  const psJson = (await psRes.json().catch(() => ({}))) as {
    status?: boolean
    message?: string
    data?: { authorization_url?: string; access_code?: string; reference?: string }
  }

  if (!psRes.ok || !psJson.status || !psJson.data?.authorization_url) {
    return sendJson(res, 502, {
      code: 'PAYSTACK_INIT_FAILED',
      error: psJson.message ?? 'Paystack failed to initialize transaction.',
    })
  }

  return sendJson(res, 200, {
    authorization_url: psJson.data.authorization_url,
    access_code: psJson.data.access_code,
    reference: psJson.data.reference,
  })
}
