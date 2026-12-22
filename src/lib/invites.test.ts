import { describe, expect, it } from 'vitest'
import { canRemoveMember, canRespondToInvite, canRevokeInvite, parseInviteTarget, validateInvite } from './invites'

const team = { id: 't1', owner_id: 'owner' }

describe('owner-only invite & member removal rules', () => {
  it('parses handles and emails, rejects junk', () => {
    expect(parseInviteTarget('@Fadeaway_G')).toEqual({ ok: true, target: { kind: 'handle', handle: 'fadeaway_g' } })
    expect(parseInviteTarget('  hooper@Example.com ')).toEqual({ ok: true, target: { kind: 'email', email: 'hooper@example.com' } })
    expect(parseInviteTarget('').ok).toBe(false)
    expect(parseInviteTarget('no spaces allowed').ok).toBe(false)
    expect(parseInviteTarget('bad@').ok).toBe(false)
  })

  it('lets only the team owner invite', () => {
    const base = { team, target: { kind: 'handle', handle: 'bob' } as const, members: [], invites: [] }
    expect(validateInvite({ ...base, actorId: 'owner' })).toEqual({ ok: true })
    const r = validateInvite({ ...base, actorId: 'member1' })
    expect(r.ok).toBe(false)
  })

  it('rejects inviting the owner or an existing member', () => {
    expect(validateInvite({ actorId: 'owner', team, target: { kind: 'handle', handle: 'me' }, targetUserId: 'owner', members: [], invites: [] }).ok).toBe(false)
    expect(validateInvite({ actorId: 'owner', team, target: { kind: 'handle', handle: 'al' }, targetUserId: 'alice', members: [{ team_id: 't1', user_id: 'alice' }], invites: [] }).ok).toBe(false)
  })

  it('rejects a duplicate pending invite but allows re-invite after decline', () => {
    const pending = [{ team_id: 't1', status: 'pending' as const, invitee_user_id: null, invitee_handle: 'bob', invitee_email: null }]
    expect(validateInvite({ actorId: 'owner', team, target: { kind: 'handle', handle: 'bob' }, members: [], invites: pending }).ok).toBe(false)
    const declined = [{ ...pending[0], status: 'declined' as const }]
    expect(validateInvite({ actorId: 'owner', team, target: { kind: 'handle', handle: 'bob' }, members: [], invites: declined }).ok).toBe(true)
  })

  it('only the invitee responds, only the owner revokes, only while pending', () => {
    expect(canRespondToInvite({ status: 'pending', invitee_user_id: 'bob' }, 'bob')).toBe(true)
    expect(canRespondToInvite({ status: 'pending', invitee_user_id: 'bob' }, 'owner')).toBe(false)
    expect(canRespondToInvite({ status: 'revoked', invitee_user_id: 'bob' }, 'bob')).toBe(false)
    expect(canRevokeInvite({ status: 'pending', team_id: 't1' }, team, 'owner')).toBe(true)
    expect(canRevokeInvite({ status: 'pending', team_id: 't1' }, team, 'bob')).toBe(false)
    expect(canRevokeInvite({ status: 'accepted', team_id: 't1' }, team, 'owner')).toBe(false)
  })

  it('only the team owner can remove non-owner members and cannot self-remove', () => {
    const ownerRow = { team_id: 't1', user_id: 'owner', role: 'owner' as const }
    const memberRow = { team_id: 't1', user_id: 'alice', role: 'member' as const }
    expect(canRemoveMember(memberRow, team, 'owner')).toBe(true)
    expect(canRemoveMember(ownerRow, team, 'owner')).toBe(false)
    expect(canRemoveMember(memberRow, team, 'alice')).toBe(false)
    expect(canRemoveMember(memberRow, team, 'bob')).toBe(false)
  })
})
