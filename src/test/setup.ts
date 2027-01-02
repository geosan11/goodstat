import 'fake-indexeddb/auto'
import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach } from 'vitest'
import { cleanup } from '@testing-library/react'
import { db } from '../db/dexie'

// Test isolation without closing the Dexie handle.
//
// Tests reset local data with `db.delete()`. Deleting closes the database, and any
// live query (useLiveQuery) or async Dexie read that is still settling from the
// previous render then rejects with DatabaseClosedError, which Vitest reports as an
// unhandled error (exit code 1) even though every test passed.
//
// For tests, `db.delete()` instead clears every table while keeping the open
// connection, then resolves. Isolation stays the same (all tables empty and
// sync_meta cleared); only the close/reopen is avoided.
db.delete = (async () => {
  if (!db.isOpen()) await db.open()
  await db.transaction('rw', db.tables, async () => {
    await Promise.all(db.tables.map((t) => t.clear()))
  })
}) as typeof db.delete

// Unmount React trees after every test so components stop their live queries and
// effects before the next test resets data.
afterEach(() => {
  cleanup()
})
beforeEach(() => {
  cleanup()
  try { localStorage.setItem('goodstat-onboarded', '1') } catch { /* ignore */ }
})

// jsdom replaces globalThis.Event with its own class, but Node's built-in (undici)
// WebSocket dispatches Node Event instances, which then fail Node's
// "event must be an instance of Event" check and crash the run as an unhandled
// exception whenever a live-game screen opens its Realtime channel (local .env
// configures Supabase). Unit tests never need a real socket, so use an inert
// WebSocket that stays CONNECTING and closes quietly.
class InertWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  readonly CONNECTING = 0
  readonly OPEN = 1
  readonly CLOSING = 2
  readonly CLOSED = 3
  readyState = 0
  url: string
  protocol = ''
  bufferedAmount = 0
  binaryType = 'blob'
  onopen: unknown = null
  onclose: unknown = null
  onerror: unknown = null
  onmessage: unknown = null
  constructor(url: string | URL) { this.url = String(url) }
  send() { /* inert in unit tests */ }
  close() { this.readyState = 3 }
  addEventListener() { /* inert */ }
  removeEventListener() { /* inert */ }
  dispatchEvent() { return true }
}
if (typeof window !== 'undefined') {
  ;(globalThis as { WebSocket: unknown }).WebSocket = InertWebSocket
}

// The auth gate now confirms a cached session with the server (supabase.auth.getUser()
// → GET /auth/v1/user) before treating it as signed in. The fake session seeded by
// signInForTest() carries the access token 'test-access-token', which the real server
// would reject, so answer that one request locally with the seeded user. Every other
// token (e.g. a stale/expired one) falls through to the real fetch, as before.
const realFetch = globalThis.fetch?.bind(globalThis)
if (typeof realFetch === 'function') {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (/\/auth\/v1\/user(\?|$)/.test(url)) {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
      if (headers.get('authorization') === 'Bearer test-access-token') {
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i)
          if (!key || !/^sb-.*-auth-token$/.test(key)) continue
          try {
            const stored = JSON.parse(localStorage.getItem(key) ?? 'null') as { access_token?: string; user?: unknown } | null
            if (stored?.access_token === 'test-access-token' && stored.user) {
              return new Response(JSON.stringify(stored.user), { status: 200, headers: { 'Content-Type': 'application/json' } })
            }
          } catch { /* not a session entry */ }
        }
      }
    }
    return realFetch(input, init)
  }) as typeof fetch
}

// jsdom polyfills
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
  value: function() {},
  writable: true,
  configurable: true
})

Object.defineProperty(HTMLElement.prototype, 'scrollIntoViewIfNeeded', {
  value: function() {},
  writable: true,
  configurable: true
})

// matchMedia polyfill
Object.defineProperty(window, 'matchMedia', {
  value: function(query: string) {
    return {
      matches: false,
      media: query,
      onchange: null,
      addListener: function() {},
      removeListener: function() {},
      addEventListener: function() {},
      removeEventListener: function() {},
      dispatchEvent: function() { return true; }
    }
  },
  writable: true,
  configurable: true
})

// ResizeObserver polyfill
class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.defineProperty(window, 'ResizeObserver', {
  value: ResizeObserver,
  writable: true,
  configurable: true
})

// IntersectionObserver polyfill
class IntersectionObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() { return [] }
  thresholds = []
  root = null
  rootMargin = ''
}
Object.defineProperty(window, 'IntersectionObserver', {
  value: IntersectionObserver,
  writable: true,
  configurable: true
})
