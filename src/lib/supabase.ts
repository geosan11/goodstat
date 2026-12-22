import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim()
const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim()

/** True only when both public Supabase env vars are present at build time. */
export const isSupabaseConfigured = Boolean(url && anonKey && /^https?:\/\//.test(url))

let client: SupabaseClient | null = null

/**
 * Returns the Supabase client, or null when the app is not configured.
 * There is no demo/bypass login: without Supabase the app runs as a clearly
 * labelled local preview that never claims to be signed in.
 */
export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null
  if (!client) {
    client = createClient(url!, anonKey!, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
      realtime: { params: { eventsPerSecond: 5 } },
    })
  }
  return client
}
