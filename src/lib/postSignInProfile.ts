import { db, getLocalUserId, type LocalProfile } from '../db/dexie'
import { ONBOARDING_DONE_KEY, needsOnboarding } from './onboarding'
import { syncNow } from './sync'

const PROFILE_PULL_TIMEOUT_MS = 4_000

/** syncNow pulls profiles first. Wait a bounded time, then read the local row. */
export async function loadProfileAfterSignIn(userId: string): Promise<LocalProfile | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      Promise.resolve().then(() => syncNow(undefined, { userId })),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, PROFILE_PULL_TIMEOUT_MS)
      }),
    ])
  } catch {
    // A failed or offline pull falls back to the profile stored on this device.
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
  try {
    const uid = await getLocalUserId(userId)
    return await db.profiles.get(uid)
  } catch {
    return undefined
  }
}

export function rememberCompletedOnboarding(profile: LocalProfile | undefined) {
  if (!needsOnboarding(profile)) {
    try { localStorage.setItem(ONBOARDING_DONE_KEY, '1') } catch { /* ignore */ }
  }
}
