import type { IncomingMessage, ServerResponse } from 'node:http'
import { processPaystackInitialize } from '../_lib/paystack.js'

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
  try {
    const body = await readJsonBody(req)
    const result = await processPaystackInitialize({
      method: req.method,
      authHeader: req.headers.authorization,
      body,
      env: process.env,
    })
    return sendJson(res, result.status, result.body)
  } catch (err) {
    console.error('[paystack/initialize] Failed:', err instanceof Error ? err.message : 'unknown')
    return sendJson(res, 500, { code: 'INTERNAL_ERROR', error: 'Could not start checkout.' })
  }
}
