import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { readRawBody } from './webhook.js'

function reqWithStream(chunks: (Buffer | string)[]): Readable {
  return Readable.from(chunks.map((c) => (Buffer.isBuffer(c) ? c : Buffer.from(c))))
}

describe('Paystack webhook readRawBody', () => {
  it('returns exact bytes from a string body', async () => {
    const raw = '{"event":"charge.success","data":{"amount":150000}}'
    const buf = await readRawBody({ body: raw } as never)
    expect(buf.toString('utf8')).toBe(raw)
  })

  it('prefers runtime-provided rawBody buffers/strings', async () => {
    const buf = await readRawBody({ rawBody: Buffer.from('raw-bytes') } as never)
    expect(buf.toString('utf8')).toBe('raw-bytes')
    const str = await readRawBody({ rawBody: 'raw-string' } as never)
    expect(str.toString('utf8')).toBe('raw-string')
  })

  it('reads the unread request stream and concatenates all chunks', async () => {
    const stream = reqWithStream(['{"event":', '"charge.success"}'])
    const buf = await readRawBody(stream as never)
    expect(buf.toString('utf8')).toBe('{"event":"charge.success"}')
  })

  it('accepts a pre-buffered Buffer body when the stream was already consumed', async () => {
    const buf = await readRawBody({ readableEnded: true, body: Buffer.from('buffered') } as never)
    expect(buf.toString('utf8')).toBe('buffered')
  })

  it('refuses a pre-parsed JS object body instead of re-serialising it', async () => {
    await expect(readRawBody({ readableEnded: true, body: { event: 'charge.success' } } as never))
      .rejects.toThrow('raw_body_unavailable')
    await expect(readRawBody({ complete: true, readable: false, body: { a: 1 } } as never))
      .rejects.toThrow('raw_body_unavailable')
  })

  it('rejects payloads larger than 1 MB', async () => {
    const big = Buffer.alloc(1_000_001, 0x61)
    const stream = reqWithStream([big])
    await expect(readRawBody(stream as never)).rejects.toThrow('payload_too_large')
  })

  it('rejects when the body stream stalls past the timeout', async () => {
    const stalled = new Readable({ read() { /* never pushes */ } })
    await expect(readRawBody(stalled as never, 20)).rejects.toThrow('raw_body_timeout')
    stalled.destroy()
  })
})
