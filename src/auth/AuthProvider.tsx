import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { getSupabase, isSupabaseConfigured } from '../lib/supabase'
import { clearLocalUserData, getMeta, setMeta } from '../db/dexie'

interface AuthState {
  configured: boolean
  loading: boolean
  session: Session | null
  user: User | null
  signInWithPassword: (email: string, password: string) => Promise<string | null>
  signUpWithPassword: (email: string, password: string) => Promise<string | null>
  sendMagicLink: (email: string) => Promise<string | null>
  signOut: () => Promise<void>
}

const Ctx = createContext<AuthState | null>(null)

const notConfigured = async () => 'Supabase is not configured for this build.'

async function reconcileLocalUser(nextUserId: string | null) {
  if (!nextUserId) return
  const prev = await getMeta('last_auth_user_id')
  if (prev && prev !== nextUserId) {
    await clearLocalUserData()
  }
  await setMeta('last_auth_user_id', nextUserId)
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(isSupabaseConfigured)

  useEffect(() => {
    const sb = getSupabase()
    if (!sb) return
    let active = true
    sb.auth.getSession().then(async ({ data }) => {
      if (!active) return
      await reconcileLocalUser(data.session?.user?.id ?? null)
      setSession(data.session)
      setLoading(false)
    })
    const { data: sub } = sb.auth.onAuthStateChange((_event, s) => {
      void reconcileLocalUser(s?.user?.id ?? null)
      setSession(s)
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
