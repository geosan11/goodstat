import type { Team, TeamInvite, TeamMember } from './types'

export const HANDLE_RE = /^[a-z0-9_]{3,20}$/
export const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export function normalizeHandle(raw: string): string {
  return raw.trim().replace(/^@/, '').toLowerCase()
}

export type InviteTarget =
  | { kind: 'handle'; handle: string }
  | { kind: 'email'; email: string }

export type Validation = { ok: true; target: InviteTarget } | { ok: false; error: string }

/** Parse "handle or email" typed by a team owner. There are no join codes. */
export function parseInviteTarget(raw: string): Validation {
  const v = raw.trim()
  if (!v) return { ok: false, error: 'Enter a handle or email.' }
  if (v.includes('@') && !v.startsWith('@')) {
    const email = v.toLowerCase()
    return EMAIL_RE.test(email) ? { ok: true, target: { kind: 'email', email } } : { ok: false, error: 'That email does not look valid.' }
  }
  const handle = normalizeHandle(v)
  return HANDLE_RE.test(handle)
    ? { ok: true, target: { kind: 'handle', handle } }
    : { ok: false, error: 'Handles are 3–20 characters: lowercase letters, numbers, underscore.' }
}

export interface InviteCheckInput {
  actorId: string
  team: Pick<Team, 'id' | 'owner_id'>
  target: InviteTarget
  /** Resolved user id of the target, if known locally. */
  targetUserId?: string | null
  members: Pick<TeamMember, 'team_id' | 'user_id'>[]
  invites: Pick<TeamInvite, 'team_id' | 'status' | 'invitee_user_id' | 'invitee_handle' | 'invitee_email'>[]
}

/** Client-side mirror of the database rules: only the owner invites, no duplicates. */
export function validateInvite(input: InviteCheckInput): { ok: true } | { ok: false; error: string } {
  const { actorId, team, target, targetUserId, members, invites } = input
  if (team.owner_id !== actorId) return { ok: false, error: 'Only the team owner can add people to this team.' }
  if (targetUserId && targetUserId === team.owner_id) return { ok: false, error: 'You already own this team.' }
  if (targetUserId && members.some((m) => m.team_id === team.id && m.user_id === targetUserId)) {
    return { ok: false, error: 'That player is already on the team.' }
  }
  const dup = invites.some((i) => {
    if (i.team_id !== team.id || i.status !== 'pending') return false
    if (targetUserId && i.invitee_user_id === targetUserId) return true
    if (target.kind === 'handle') return i.invitee_handle === target.handle
    return i.invitee_email === target.email
  })
  if (dup) return { ok: false, error: 'That player already has a pending invite.' }
  return { ok: true }
}

export function canRespondToInvite(invite: Pick<TeamInvite, 'status' | 'invitee_user_id'>, userId: string): boolean {
  return invite.status === 'pending' && invite.invitee_user_id === userId
}

export function canRevokeInvite(invite: Pick<TeamInvite, 'status' | 'team_id'>, team: Pick<Team, 'id' | 'owner_id'>, userId: string): boolean {
  return invite.status === 'pending' && invite.team_id === team.id && team.owner_id === userId
}

/** Only the team owner can remove non-owner members; owner cannot self-remove. */
export function canRemoveMember(
  member: Pick<TeamMember, 'team_id' | 'user_id' | 'role'>,
  team: Pick<Team, 'id' | 'owner_id'>,
  actorId: string,
): boolean {
  return (
    member.team_id === team.id &&
    team.owner_id === actorId &&
    member.role !== 'owner' &&
    member.user_id !== actorId
  )
}

export function validateHandle(raw: string): string | null {
  return HANDLE_RE.test(normalizeHandle(raw)) ? null : 'Handles are 3–20 characters: lowercase letters, numbers, underscore.'
}
