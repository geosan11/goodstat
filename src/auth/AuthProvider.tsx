import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { isAuthRetryableFetchError, type Session, type User } from '@supabase/supabase-js'
import { getSupabase, isSupabaseConfigured } from '../lib/supabase'
import { clearLocalUserData, getMeta, setMeta } from '../db/dexie'
import { claimInvitesAndSync, friendlyOAuthStartError, oauthRedirectTo, seedProfileFromIdentity } from '../lib/oauth'
import { syncNow } from '../lib/sync'

interface AuthState {
  configured: boolean
  loading: boolean
  session: Session | null
  user: User | null
  signInWithPassword: (email: string, password: string) => Promise<string | null>
  signUpWithPassword: (email: string, password: string) => Promise<string | null>
  sendMagicLink: (email: string) => Promise<string | null>
  /** Start Google OAuth; resolves to an error message, or null once the redirect begins. */
  signInWithGoogle: () => Promise<string | null>
  signOut: () => Promise<void>
}

const Ctx = createContext<AuthState | null>(null)
export const AuthContext = Ctx

/**
 * After any sign-in (email, magic link or Google): pull the server profile,
 * fill an empty display name / avatar from the identity (e.g. Google), then link
 * pending email invites and sync. Never blocks or throws into the UI.
 */
async function afterSignIn(user: User) {
  try {
    await syncNow(undefined, { userId: user.id }).catch(() => null)
    await seedProfileFromIdentity(user)
    await claimInvitesAndSync(user.id)
  } catch { /* sign-in must never fail because of post-login housekeeping */ }
}

const notConfigured = async () => 'Supabase is not configured for this build.'

async function reconcileLocalUser(nextUserId: string | null) {
  if (!nextUserId) return
  const prev = await getMeta('last_auth_user_id')
  if (prev && prev !== nextUserId) {
    await clearLocalUserData()
  }
  await setMeta('last_auth_user_id', nextUserId)
}

/**
 * True when the server check failed because the network was unreachable (offline,
 * fetch failure, transient 5xx) rather than because the server rejected the token.
 */
function isNetworkAuthError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const e = error as { name?: unknown; status?: unknown; message?: unknown }
  if (isAuthRetryableFetchError(error) || e.name === 'AuthRetryableFetchError') return true
  if (error instanceof TypeError || e.name === 'TypeError') return true
  if (e.status === 0) return true
  const msg = typeof e.message === 'string' ? e.message : ''
  return /failed to fetch|network ?error|network request failed|load failed|offline/i.test(msg)
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  // Always start loading so the auth gate shows the full-screen loader on first paint
  // until the stored session (if any) has been checked with the server.
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const sb = getSupabase()
    if (!sb) {
      setSession(null)
      setLoading(false)
      return
    }
    let active = true
    // Until the initial server check finishes, auth-state events must not publish a
    // cached (possibly stale) session. A SIGNED_OUT that arrives meanwhile is remembered and applied after.
    let initialCheckDone = false
    let signedOutDuringCheck = false

    const applyEvent = (event: string, s: Session | null) => {
      void reconcileLocalUser(s?.user?.id ?? null).then(() => {
        if (s?.user && event === 'SIGNED_IN') void afterSignIn(s.user)
      })
      setSession(s)
    }

    /** Keep a cached session when the server could not be reached (offline). */
    const keepCachedSession = async (cachedSession: Session) => {
      await reconcileLocalUser(cachedSession.user?.id ?? null)
      if (!active) return
      setSession(cachedSession)
    }

    /** Drop a cached session the server did not confirm and purge it from local storage. */
    const rejectCachedSession = async () => {
      await sb.auth.signOut({ scope: 'local' }).catch(() => {})
      if (!active) return
      setSession(null)
    }

    void (async () => {
      let cached: Session | null = null
      try {
        const { data } = await sb.auth.getSession()
        cached = data.session
        if (cached) {
          // Stale-session guard: a session in localStorage is only trusted once the
          // server confirms the token belongs to a real, current user.
          const { data: checked, error } = await sb.auth.getUser()
          if (!active) return
          if (error && isNetworkAuthError(error)) {
            // Offline / network failure: the token was not rejected, so keep the cached session.
            await keepCachedSession(cached)
          } else if (error || !checked.user) {
            await rejectCachedSession()
          } else {
            // getUser() may have refreshed the token; re-read so the session carries fresh tokens.
            const { data: fresh } = await sb.auth.getSession()
            const confirmed = fresh.session ?? cached
            await reconcileLocalUser(checked.user.id)
            void afterSignIn(checked.user)
            if (!active) return
            setSession({ ...confirmed, user: checked.user })
          }
        } else {
          await reconcileLocalUser(null)
          if (!active) return
          setSession(null)
        }
      } catch (err) {
        if (!active) return
        // A thrown network error (offline) keeps the cached session; anything else is treated as unconfirmed.
        if (cached && isNetworkAuthError(err)) await keepCachedSession(cached)
        else if (cached) await rejectCachedSession()
        else setSession(null)
      } finally {
        if (active) {
          initialCheckDone = true
          setLoading(false)
          // A sign-out (e.g. from another tab) during the check wins over a confirmed session.
          if (signedOutDuringCheck) setSession(null)
        }
      }
    })()

    const { data: sub } = sb.auth.onAuthStateChange((event, s) => {
      // INITIAL_SESSION only echoes the cached localStorage session, which may be stale.
      if (event === 'INITIAL_SESSION') return
      if (!initialCheckDone) {
        if (event === 'SIGNED_OUT') signedOutDuringCheck = true
        return
      }
      applyEvent(event, s)
    })
    return () => { active = false; sub.subscription.unsubscribe() }
  }, [])

  const value = useMemo<AuthState>(() => ({
    configured: isSupabaseConfigured,
    loading,
    session,
    user: session?.user ?? null,
    async signInWithPassword(email, password) {
      const sb = getSupabase(); if (!sb) return notConfigured()
      const { error } = await sb.auth.signInWithPassword({ email, password })
      return error ? error.message : null
    },
    async signUpWithPassword(email, password) {
      const sb = getSupabase(); if (!sb) return notConfigured()
      const { error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } })
      return error ? error.message : null
    },
    async sendMagicLink(email) {
      const sb = getSupabase(); if (!sb) return notConfigured()
      const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin } })
      return error ? error.message : null
    },
    async signInWithGoogle() {
      const sb = getSupabase(); if (!sb) return notConfigured()
      try {
        const { error } = await sb.auth.signInWithOAuth({
          provider: 'google',
          options: { redirectTo: oauthRedirectTo(), queryParams: { prompt: 'select_account' } },
        })
        return error ? friendlyOAuthStartError(error.message) : null
      } catch (e) {
        return friendlyOAuthStartError(e instanceof Error ? e.message : String(e))
      }
    },
    async signOut() {
      const sb = getSupabase()
      if (sb) await sb.auth.signOut()
      await clearLocalUserData()
    },
  }), [loading, session])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthState {
  const v = useContext(Ctx)
  if (!v) throw new Error('useAuth must be used inside AuthProvider')
  return v
}

/** Like useAuth, but returns null outside AuthProvider (for optional UI such as Follow buttons in isolated renders). */
export function useOptionalAuthUserId(): string | null {
  const v = useContext(Ctx)
  return v?.user?.id ?? null
}
