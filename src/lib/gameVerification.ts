import { db, memberKey, nowIso, type LocalGame } from '../db/dexie'
import { matchesOrganizerInvite, type UserIdentity } from './events'
import { matchesEventStaff } from './tickets'
import type { Game, GameVerificationStatus } from './types'
import { preserveLocalScrimmage } from './scrimmage'

export const LOCAL_ONLY_GAME_KEYS = [
  'verification_status', 'verification_set_by', 'verification_set_by_name', 'verification_set_at',
  // Scrimmage formats (migration 0021), local-only until synced.
  'side_size', 'court_layout',
] as const

export const VERIFICATION_LABELS: Record<GameVerificationStatus, string> = {
  self_logged: 'Self-logged',
  coach_confirmed: 'Coach confirmed',
  official: 'Official',
}

const RANK: Record<GameVerificationStatus, number> = { self_logged: 0, coach_confirmed: 1, official: 2 }

export function gameVerification(game?: { verification_status?: GameVerificationStatus | null } | null): GameVerificationStatus {
  const s = game?.verification_status
  return s === 'coach_confirmed' || s === 'official' ? s : 'self_logged'
}

export function stripLocalGameFields(row: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...row }
  for (const key of LOCAL_ONLY_GAME_KEYS) delete rest[key]
  return rest
}

/**
 * Keep this device's verification on pull/realtime. Verification is local-only until
 * migration 0019 is synced (uploads strip these fields), so a cloud row never carries a
 * newer value: it either lacks the columns or, once 0019 is applied, holds the
 * 'self_logged' default, which must not reset a local coach/official upgrade.
 */
export function preserveLocalGameVerification<T extends object>(incoming: T, local: object | null | undefined): T {
  if (!local) return incoming
  const out = { ...incoming } as Record<string, unknown>
  const prev = local as Record<string, unknown>
  const cloudUnset = out.verification_status == null || out.verification_status === 'self_logged'
  if (cloudUnset && prev.verification_status != null) {
    for (const key of LOCAL_ONLY_GAME_KEYS) {
      if (prev[key] !== undefined) out[key] = prev[key]
    }
  }
  return preserveLocalScrimmage(out as T, local)
}

export interface VerificationPermissions {
  canCoachConfirm: boolean
  canMarkOfficial: boolean
  linkedToEvent: boolean
}

export async function getGameVerificationPermissions(game: Pick<Game, 'id' | 'created_by' | 'team_id'>, actor: UserIdentity): Promise<VerificationPermissions> {
  const uid = actor.userId
  const result: VerificationPermissions = { canCoachConfirm: false, canMarkOfficial: false, linkedToEvent: false }

  const links = (await db.bracket_matches.where('linked_game_id').equals(game.id).toArray()).filter((m) => !m.deleted_at)
  const profile = uid ? await db.profiles.get(uid) : undefined
  const identity: UserIdentity = {
    userId: uid ?? null,
    email: actor.email ?? null,
    handle: profile?.handle ?? actor.handle ?? null,
  }

  for (const link of links) {
    const event = await db.events.get(link.event_id)
    if (!event || event.deleted_at) continue
    result.linkedToEvent = true
    if (!uid) continue
    if (event.host_user_id === uid) {
      result.canMarkOfficial = true
      continue
    }
    const organizers = await db.event_organizers.where('event_id').equals(event.id).toArray()
    const isOrganizer = organizers.some((o) =>
      !o.deleted_at && o.invite_status === 'accepted'
      && (o.invitee_user_id ? o.invitee_user_id === uid : matchesOrganizerInvite(o, identity)))
    const staff = await db.event_staff.where('event_id').equals(event.id).toArray()
    const isTableOfficial = staff.some((s) =>
      !s.deleted_at && s.role === 'table_official'
      && (s.staff_user_id ? s.staff_user_id === uid : matchesEventStaff(s, identity)))
    if (isOrganizer || isTableOfficial) result.canMarkOfficial = true
  }

  if (!uid) return result
  let canConfirm = game.created_by === uid || result.canMarkOfficial
  if (!canConfirm && game.team_id) {
    const team = await db.teams.get(game.team_id)
    if (team?.owner_id === uid) {
      canConfirm = true
    } else {
      const member = await db.team_members.get(memberKey(game.team_id, uid))
      if (member && (member.role === 'owner' || profile?.role === 'coach')) canConfirm = true
    }
  }
  result.canCoachConfirm = canConfirm
  return result
}

export function canUpgradeVerification(game: Pick<Game, 'verification_status'>, target: GameVerificationStatus, p: VerificationPermissions): boolean {
  if (target !== 'coach_confirmed' && target !== 'official') return false
  if (RANK[target] <= RANK[gameVerification(game)]) return false
  return target === 'official' ? p.canMarkOfficial : p.canCoachConfirm
}

/** Explicit, permission-checked upgrade. Stored on this device until migration 0019 is synced. */
export async function setGameVerificationLocal(input: {
  gameId: string
  status: GameVerificationStatus
  actor: UserIdentity
}): Promise<LocalGame> {
  return db.transaction(
    'rw',
    [db.games, db.profiles, db.teams, db.team_members, db.bracket_matches, db.events, db.event_organizers, db.event_staff],
    async () => {
      const game = await db.games.get(input.gameId)
      if (!game) throw new Error('Game not found.')
      const permissions = await getGameVerificationPermissions(game, input.actor)
      if (!canUpgradeVerification(game, input.status, permissions)) {
        if (input.status === 'official' && !permissions.canMarkOfficial) {
          throw new Error('Only the event host, an accepted event organizer, or a table official can mark this game Official.')
        }
        throw new Error('You cannot change this game to that verification status.')
      }
      const uid = input.actor.userId!
      const profile = await db.profiles.get(uid)
      const name = profile?.display_name?.trim()
        || (profile?.handle?.trim() ? '@' + profile.handle.trim().replace(/^@+/, '') : '')
        || input.actor.email?.split('@')[0]
        || 'User ' + uid.slice(0, 8)
      const next: LocalGame = {
        ...game,
        verification_status: input.status,
        verification_set_by: uid,
        verification_set_by_name: name,
        verification_set_at: nowIso(),
      }
      await db.games.put(next)
      return next
    },
  )
}

export function verificationMix(games: readonly { verification_status?: GameVerificationStatus | null }[]): string {
  if (games.length === 0) return ''
  const counts: Record<GameVerificationStatus, number> = { self_logged: 0, coach_confirmed: 0, official: 0 }
  for (const g of games) counts[gameVerification(g)]++
  const present = (['official', 'coach_confirmed', 'self_logged'] as const).filter((s) => counts[s] > 0)
  if (present.length === 1) return VERIFICATION_LABELS[present[0]!]
  return present.map((s) => counts[s] + ' ' + VERIFICATION_LABELS[s]).join(' · ')
}
