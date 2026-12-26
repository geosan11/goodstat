import type { IncomingMessage, ServerResponse } from 'node:http'
import { processPaystackWebhook } from '../_lib/paystack.js'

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
  const rawBody = await readRawBody(req)
  const result = await processPaystackWebhook({
    method: req.method,
    signatureHeader: req.headers['x-paystack-signature'],
    rawBody,
    env: process.env,
  })
  return sendJson(res, result.status, result.body)
}
