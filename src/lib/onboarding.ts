import type { LocalProfile } from '../db/dexie'
import type { Position, Profile } from './types'

export const ONBOARDING_DONE_KEY = 'goodstat-onboarded'
const FRESH_SIGNIN_KEY = 'goodstat-fresh-signin'

export type OnboardingRole = 'player' | 'spectator' | 'coach'
export type SkillLevel = 'casual' | 'regular' | 'competitive' | 'pro-am'

export const ONBOARDING_ROLES: { id: OnboardingRole; label: string; detail: string }[] = [
  { id: 'player', label: 'Player', detail: 'Log runs and build your card' },
  { id: 'spectator', label: 'Spectator', detail: 'Follow courts, teams and scores' },
  { id: 'coach', label: 'Coach', detail: 'Track a squad and scout runs' },
]

export const SKILL_LEVELS: { id: SkillLevel; label: string }[] = [
  { id: 'casual', label: 'Casual' },
  { id: 'regular', label: 'Regular' },
  { id: 'competitive', label: 'Competitive' },
  { id: 'pro-am', label: 'Pro-Am' },
]

export const ONBOARDING_GOALS = [
  'Track my stats',
  'Climb court leaderboard',
  'Play tournaments',
  'Scout & follow runs',
] as const

export const NIGERIAN_STATES = [
  'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno',
  'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT', 'Gombe', 'Imo',
  'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa',
  'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba',
  'Yobe', 'Zamfara',
] as const

const POSITION_NUMBER: Record<Position, 1 | 2 | 3 | 4 | 5> = {
  PG: 1, SG: 2, SF: 3, PF: 4, C: 5,
}

/** Mark that this visit to sign-in was started by the person, so a brand-new account can continue to onboarding. */
export function markFreshSignIn() {
  try { sessionStorage.setItem(FRESH_SIGNIN_KEY, '1') } catch { /* storage unavailable */ }
}

export function peekFreshSignIn(): boolean {
  try { return sessionStorage.getItem(FRESH_SIGNIN_KEY) === '1' } catch { return false }
}

export function clearFreshSignIn() {
  try { sessionStorage.removeItem(FRESH_SIGNIN_KEY) } catch { /* storage unavailable */ }
}

/**
 * Brand-new accounts have no completed onboarding and no saved name, handle or home court.
 * Existing players who already have a profile identity are left alone.
 */
export function needsOnboarding(profile: Profile | LocalProfile | undefined | null): boolean {
  if (!profile) return true
  if (profile.onboarding_completed_at) return false
  if (profile.display_name?.trim() || profile.handle?.trim() || profile.home_court?.trim()) return false
  return true
}

export function registrationPrefillFromProfile(profile: Profile | null | undefined): {
  playerName: string
  preferredPosition: 1 | 2 | 3 | 4 | 5 | null
  homeCourt: string | null
  jerseyNumber: number | null
} {
  const playerName = profile?.display_name?.trim()
    || (profile?.handle ? '@' + profile.handle : '')
    || ''
  const preferredPosition = profile?.position ? POSITION_NUMBER[profile.position] : null
  return {
    playerName,
    preferredPosition,
    homeCourt: profile?.home_court?.trim() || null,
    jerseyNumber: profile?.jersey_number ?? null,
  }
}

export function formatHeightFtInCm(cm: number | null | undefined): string | null {
  if (cm == null || !Number.isFinite(cm)) return null
  const total = Math.round(cm / 2.54)
  const feet = Math.floor(total / 12)
  const inches = total % 12
  return feet + "'" + inches + '" · ' + Math.round(cm) + ' cm'
}
