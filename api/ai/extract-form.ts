import type { IncomingMessage, ServerResponse } from 'node:http'
import { extractEventFormWithAi } from '../_lib/ai.js'

interface ApiRequest extends IncomingMessage {
  body?: unknown
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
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

/** POST /api/ai/extract-form — scoped event-launch form filler (DeepSeek primary, Gemini standby). */
export default async function handler(req: ApiRequest, res: ServerResponse) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Use POST.' })
  }
  try {
    const body = await readJsonBody(req)
    const text = typeof body.text === 'string' ? body.text : ''
    const currentDraft = body.currentDraft && typeof body.currentDraft === 'object'
      ? body.currentDraft as Record<string, unknown>
      : undefined
    const result = await extractEventFormWithAi({ text, currentDraft, env: process.env })
    return sendJson(res, result.status, result)
  } catch (err) {
    console.error('[ai/extract-form] Failed:', err instanceof Error ? err.message : 'unknown')
    return sendJson(res, 500, { ok: false, code: 'INTERNAL_ERROR', error: 'Could not run the AI event assistant.' })
  }
}
