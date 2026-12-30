import type { IncomingMessage, ServerResponse } from 'node:http'
import { processPaystackHealth } from '../_lib/paystack.js'

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Use GET.' })
  }
  try {
    const result = await processPaystackHealth(process.env)
    return sendJson(res, result.status, result.body)
  } catch (err) {
    console.error('[paystack/health] Failed:', err instanceof Error ? err.message : 'unknown')
    return sendJson(res, 500, { error: 'Could not read Paystack health.' })
  }
}
