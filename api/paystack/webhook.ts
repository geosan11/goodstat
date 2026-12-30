import type { IncomingMessage, ServerResponse } from 'node:http'
import { processPaystackWebhook } from '../_lib/paystack.js'

/** Vercel/Next-compatible hint: do not pre-parse the body so HMAC uses raw bytes when available. */
export const config = {
  api: {
    bodyParser: false,
  },
}

interface ApiRequest extends IncomingMessage {
  body?: unknown
  rawBody?: unknown
}

const RAW_BODY_TIMEOUT_MS = 8_000
const RAW_BODY_MAX_BYTES = 1_000_000

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(body))
}

/**
 * Reads the exact raw bytes Paystack signed. Prefers a runtime-provided raw string/buffer,
 * then the unread request stream (with timeout + size cap), and only accepts a pre-buffered
 * Buffer/string body. A pre-parsed JS object is refused because re-serialising it would not
 * byte-match the HMAC signature — the handler then returns 500 so Paystack retries.
 */
export async function readRawBody(req: ApiRequest, timeoutMs = RAW_BODY_TIMEOUT_MS): Promise<Buffer> {
  const pre = (req as ApiRequest & { rawBody?: unknown }).rawBody
  if (Buffer.isBuffer(pre)) return pre
  if (typeof pre === 'string') return Buffer.from(pre, 'utf8')

  const body = req.body
  if (typeof body === 'string') return Buffer.from(body, 'utf8')

  if (req.readableEnded || (req.complete && req.readable === false)) {
    if (Buffer.isBuffer(body)) return body
    throw new Error('raw_body_unavailable')
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    let settled = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      fn()
    }
    const timer = setTimeout(() => finish(() => reject(new Error('raw_body_timeout'))), timeoutMs)
    timer.unref?.()

    req.on('data', (chunk: unknown) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string)
      size += buf.length
      if (size > RAW_BODY_MAX_BYTES) {
        finish(() => reject(new Error('payload_too_large')))
        req.destroy?.()
        return
      }
      chunks.push(buf)
    })
    req.on('end', () => finish(() => resolve(Buffer.concat(chunks))))
    req.on('error', (err) => finish(() => reject(err)))
  })
}

export default async function handler(req: ApiRequest, res: ServerResponse) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Use POST.' })
  }

  let rawBody: Buffer
  try {
    rawBody = await readRawBody(req)
  } catch (err) {
    console.error('[paystack/webhook] Could not read raw body:', err instanceof Error ? err.message : 'unknown')
    // 500 so Paystack retries; the event is not lost.
    return sendJson(res, 500, { error: 'Could not read raw request body.' })
  }

  try {
    const result = await processPaystackWebhook({
      method: req.method,
      signatureHeader: req.headers['x-paystack-signature'],
      rawBody,
      env: process.env,
    })
    return sendJson(res, result.status, result.body)
  } catch (err) {
    console.error('[paystack/webhook] Processing failed:', err instanceof Error ? err.message : 'unknown')
    return sendJson(res, 500, { error: 'Webhook processing failed.' })
  }
}
