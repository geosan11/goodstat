// Case-insensitive username/handle uniqueness. Prevents new duplicates only;
// existing duplicate handles are never renamed.
import { db } from '../db/dexie'
import { normalizeHandle } from './invites'
import { getSupabase } from './supabase'

export const HANDLE_TAKEN_MSG = 'That username is already taken. Try another one.'
const REMOTE_TIMEOUT_MS = 4000

/** Compare handles the way they are stored: trimmed, leading @ removed, lowercased. */
export function handleKey(handle: string | null | undefined): string {
  return normalizeHandle(handle ?? '')
}

/** Escape LIKE wildcards so underscores in handles match literally. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (c) => '\\' + c)
}

/** Local Dexie check: another profile on this device already uses this handle. */
export async function isHandleTakenLocally(handle: string, selfId: string | null): Promise<boolean> {
  const key = handleKey(handle)
  if (!key) return false
  const rows = await db.profiles.toArray()
  return rows.some((p) => p.id !== selfId && p.handle && handleKey(p.handle) === key)
}

async function isHandleTakenRemotely(handle: string, selfId: string | null): Promise<boolean> {
  const sb = getSupabase()
  const key = handleKey(handle)
  if (!sb || !key) return false
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
  try {
    const query = sb.from('profiles').select('id, handle').ilike('handle', escapeLikePattern(key)).limit(5)
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), REMOTE_TIMEOUT_MS))
    const res = await Promise.race([Promise.resolve(query), timeout])
    if (!res || res.error || !res.data) return false
    return (res.data as { id: string; handle: string | null }[]).some(
      (p) => p.id !== selfId && p.handle && handleKey(p.handle) === key,
    )
  } catch {
    return false
  }
}

/**
 * True when another account already uses this handle (local Dexie first, then Supabase
 * when online and configured). Keeping or re-casing your own current handle is allowed.
 */
export async function isHandleTaken(handle: string | null | undefined, selfId: string | null): Promise<boolean> {
  const key = handleKey(handle)
  if (!key) return false
  if (selfId) {
    const own = await db.profiles.get(selfId)
    if (own?.handle && handleKey(own.handle) === key) return false
  }
  if (await isHandleTakenLocally(key, selfId)) return true
  return isHandleTakenRemotely(key, selfId)
}

/** Existing duplicate handles (normalized), for reporting only. Never renames anything. */
export async function findDuplicateHandlesLocally(): Promise<{ handle: string; profileIds: string[] }[]> {
  const groups = new Map<string, string[]>()
  for (const p of await db.profiles.toArray()) {
    const key = handleKey(p.handle)
    if (!key) continue
    groups.set(key, [...(groups.get(key) ?? []), p.id])
  }
  return [...groups.entries()].filter(([, ids]) => ids.length > 1).map(([handle, profileIds]) => ({ handle, profileIds }))
}
