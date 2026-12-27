// Intended deep link across the mandatory sign-in gate (router state + sessionStorage for OAuth round trips).
const RETURN_KEY = 'goodstat-auth-return'

/**
 * Only allow in-app paths: must start with a single "/", and never point back at /auth
 * (which would loop). Anything else falls back to "/".
 */
export function safeReturnPath(from: unknown): string {
  if (typeof from !== 'string') return '/'
  if (!from.startsWith('/') || from.startsWith('//') || from.startsWith('/\\')) return '/'
  const path = from.split(/[?#]/)[0].replace(/\/+$/, '') || '/'
  if (path === '/auth') return '/'
  return from
}

/** Remember the intended deep link across a full-page sign-in round trip (Google OAuth, magic link). */
export function rememberReturnPath(from: unknown) {
  const safe = safeReturnPath(from)
  consumed = undefined
  try {
    if (safe === '/') sessionStorage.removeItem(RETURN_KEY)
    else sessionStorage.setItem(RETURN_KEY, safe)
  } catch { /* storage unavailable */ }
}

// StrictMode renders twice and remounts, so the remembered link is read once into memory
// (never cleared during render) and stays stable for every render of the redirect.
let consumed: string | null | undefined
let clearScheduled = false

/**
 * Where to go after sign-in: the router state's `from`, else the remembered deep link, else "/".
 * Safe to call repeatedly (StrictMode); the stored value is consumed on first read.
 */
export function takeReturnPath(stateFrom: unknown): string {
  const fromState = safeReturnPath(stateFrom)
  if (consumed === undefined) {
    let stored: string | null = null
    try {
      stored = sessionStorage.getItem(RETURN_KEY)
      sessionStorage.removeItem(RETURN_KEY)
    } catch { /* storage unavailable */ }
    consumed = safeReturnPath(stored)
  }
  const dest = fromState !== '/' ? fromState : (consumed ?? '/')
  // Forget it once this redirect has committed, so a later visit to /auth starts fresh.
  if (!clearScheduled) {
    clearScheduled = true
    setTimeout(() => { consumed = undefined; clearScheduled = false }, 0)
  }
  return dest
}
