import type { User } from '@supabase/supabase-js'
import { db, type LocalProfile } from '../db/dexie'
import { getSupabase } from './supabase'
import { syncNow } from './sync'

/**
 * Google OAuth helpers: callback error handling, profile seeding from the
 * Google identity, and linking email invites after sign-in.
 */

const ERROR_KEYS = ['error', 'error_code', 'error_description'] as const

export interface OAuthCallbackError {
  error: string
  code: string | null
  description: string | null
}

function paramsFrom(part: string): URLSearchParams {
  return new URLSearchParams(part.replace(/^[?#]/, ''))
}

/**
 * Read an OAuth error that Supabase/Google returned in the URL, either as
 * query params (?error=...) or in the hash (#error=...). Null if none.
 */
export function readOAuthCallbackError(href: string): OAuthCallbackError | null {
  let url: URL
  try { url = new URL(href) } catch { return null }
  for (const part of [url.search, url.hash]) {
    if (!part) continue
    const p = paramsFrom(part)
    const error = p.get('error') ?? p.get('error_code')
    if (error) return { error, code: p.get('error_code'), description: p.get('error_description') }
  }
  return null
}

/** Turn a callback error into a short, actionable message for the sign-in screen. */
export function friendlyOAuthError(e: OAuthCallbackError): string {
  const desc = (e.description ?? '').replace(/\+/g, ' ')
  const all = (e.error + ' ' + (e.code ?? '') + ' ' + desc).toLowerCase()
  if (all.includes('not enabled') || all.includes('unsupported provider') || all.includes('provider is not')) {
    return 'Google sign-in is not switched on for goodStat yet. Use email for now, or ask the app owner to enable the Google provider in Supabase.'
  }
  if (all.includes('access_denied')) {
    return 'Google sign-in was cancelled. You can try again or use email.'
  }
  if (all.includes('redirect')) {
    return 'Google sign-in could not return to goodStat because this address is not an allowed redirect URL. Use email for now, or ask the app owner to check the Supabase URL settings.'
  }
  return 'Google sign-in did not finish' + (desc ? ': ' + desc : '') + '. Please try again or use email.'
}

/** Turn an error returned by signInWithOAuth itself into a friendly message. */
export function friendlyOAuthStartError(message: string): string {
  return friendlyOAuthError({ error: message, code: null, description: message })
}

/** Remove OAuth error params from the address bar without reloading. */
export function cleanOAuthParamsFromUrl(): void {
  if (typeof window === 'undefined') return
  try {
    const url = new URL(window.location.href)
    let changed = false
    for (const k of ERROR_KEYS) {
      if (url.searchParams.has(k)) { url.searchParams.delete(k); changed = true }
    }
    if (url.hash) {
      const h = paramsFrom(url.hash)
      if (ERROR_KEYS.some((k) => h.has(k))) { url.hash = ''; changed = true }
    }
    if (changed) {
      const search = url.searchParams.toString()
      window.history.replaceState(window.history.state, '', url.pathname + (search ? '?' + search : '') + url.hash)
    }
  } catch { /* never crash on URL cleanup */ }
}

/** Where Google should send the user back: the app origin (must be in Supabase Redirect URLs). */
export function oauthRedirectTo(): string {
  return window.location.origin
}

export interface GoogleProfileHints {
  display_name: string | null
  avatar_url: string | null
}

/** Display name / avatar that Google puts in user_metadata (full_name/name, avatar_url/picture). */
export function googleProfileHints(user: Pick<User, 'user_metadata'> | null | undefined): GoogleProfileHints {
  const m = (user?.user_metadata ?? {}) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const avatar = str(m.avatar_url) ?? str(m.picture)
  return {
    display_name: str(m.display_name) ?? str(m.full_name) ?? str(m.name),
    avatar_url: avatar && /^https:\/\//.test(avatar) ? avatar : null,
  }
}

function emptyProfile(id: string): LocalProfile {
  const ts = new Date().toISOString()
  return {
    id, handle: null, display_name: null, position: null, height_cm: null, jersey_number: null,
    bio: null, avatar_url: null, plan_tier: 'free', subscription_status: 'free',
    paystack_customer_code: null, paystack_subscription_code: null, subscription_updated_at: null,
    created_at: ts, updated_at: ts, _dirty: 0,
  }
}

/**
 * Fill an empty local display name / avatar from the sign-in identity (e.g. Google).
 * Never overwrites a value the user already has (local or pulled from the server),
 * and never touches a profile that has unsynced local edits.
 */
export async function seedProfileFromIdentity(user: User): Promise<boolean> {
  const hints = googleProfileHints(user)
  if (!hints.display_name && !hints.avatar_url) return false
  return db.transaction('rw', db.profiles, db.sync_queue, async () => {
    const local = await db.profiles.get(user.id)
    if (local?._dirty) return false
    const base = local ?? emptyProfile(user.id)
    const patch: Partial<LocalProfile> = {}
    if (!base.display_name && hints.display_name) patch.display_name = hints.display_name
    if (!base.avatar_url && hints.avatar_url) patch.avatar_url = hints.avatar_url
    if (Object.keys(patch).length === 0) return false
    const row: LocalProfile = { ...base, ...patch, updated_at: new Date().toISOString(), _dirty: 1 }
    const {
      _dirty: _d, plan_tier: _pt, subscription_status: _ss, paystack_customer_code: _pcc,
      paystack_subscription_code: _psc, subscription_updated_at: _sua,
      plan_code: _pc, pro_expires_at: _pea, organizer_status: _os,
      organizer_expires_at: _oea, organizer_event_credits: _oec, ...editable
    } = row
    void _d; void _pt; void _ss; void _pcc; void _psc; void _sua
    void _pc; void _pea; void _os; void _oea; void _oec
    await db.profiles.put(row)
    await db.sync_queue.add({
      table: 'profiles', op: 'upsert', record_id: row.id, payload: editable,
      created_at: row.updated_at, attempts: 0, last_error: null, next_retry_at: null,
    })
    return true
  })
}

const claimedThisSession = new Set<string>()

/**
 * Link pending email invites to this account (claim_email_invites), then sync so
 * the claimed invites are pulled. Once per user per app session; failures
 * (offline, etc.) are retried later and never block sign-in.
 */
export async function claimInvitesAndSync(userId: string): Promise<void> {
  const sb = getSupabase()
  if (!sb || claimedThisSession.has(userId)) return
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return
  try {
    const { error } = await sb.rpc('claim_email_invites')
    if (error) return
    claimedThisSession.add(userId)
    await syncNow(undefined, { userId })
  } catch { /* non-blocking */ }
}

let stashedCallbackError: string | null = null

/**
 * Read an OAuth callback error once and remember it for this page load, so the
 * message survives the URL cleanup and React StrictMode's double render.
 * `consume` clears the remembered message (call after it has been shown).
 */
export function takeOAuthCallbackMessage(consume = false): string | null {
  if (typeof window === 'undefined') return null
  const err = readOAuthCallbackError(window.location.href)
  if (err || stashedCallbackError === null) {
    if (err) {
      stashedCallbackError = friendlyOAuthError(err)
      cleanOAuthParamsFromUrl()
    } else {
      try {
        const s = sessionStorage.getItem('goodstat_oauth_error')
        if (s) { stashedCallbackError = s; sessionStorage.removeItem('goodstat_oauth_error') }
      } catch { /* storage unavailable */ }
    }
  }
  const msg = stashedCallbackError
  if (consume) stashedCallbackError = null
  return msg
}
