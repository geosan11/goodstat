import { processPaystackWebhook, type PaystackEnv, type WebhookStore } from '../../api/_lib/paystack.js'

export const config = {
  path: '/api/paystack/webhook',
}

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

export async function handleNetlifyPaystackWebhook(
  req: Request,
  env: PaystackEnv = process.env,
  store?: WebhookStore,
): Promise<Response> {
  const rawBody = await req.text()
  const result = await processPaystackWebhook({
    method: req.method,
    signatureHeader: req.headers.get('x-paystack-signature') ?? undefined,
    rawBody,
    env,
    store,
  })
  return jsonResponse(result.status, result.body)
}

export default async (req: Request): Promise<Response> => handleNetlifyPaystackWebhook(req)
