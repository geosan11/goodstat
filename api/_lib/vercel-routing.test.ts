import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('Vercel routing config', () => {
  const config = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8')) as {
    rewrites: { source: string; destination: string }[]
  }
  const spaRewrite = config.rewrites.find((r) => r.destination === '/index.html')
  const pattern = new RegExp('^' + spaRewrite!.source + '$')

  it('rewrites SPA routes to index.html but never /api/* serverless functions', () => {
    expect(pattern.test('/feed')).toBe(true)
    expect(pattern.test('/events/123')).toBe(true)
    expect(pattern.test('/api/paystack/initialize')).toBe(false)
    expect(pattern.test('/api/paystack/webhook')).toBe(false)
  })

  it('serves the Vercel API routes from api/paystack/*.ts', () => {
    expect(readFileSync(resolve(process.cwd(), 'api/paystack/initialize.ts'), 'utf8')).toContain('processPaystackInitialize')
    expect(readFileSync(resolve(process.cwd(), 'api/paystack/webhook.ts'), 'utf8')).toContain('processPaystackWebhook')
  })
})
