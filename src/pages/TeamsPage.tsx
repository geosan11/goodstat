import { useEffect, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import {
  createTeamLocal,
  db,
  getLocalUserId,
  newId,
  nowIso,
  removeTeamMemberLocal,
  revokeTeamInviteLocal,
} from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { getSupabase } from '../lib/supabase'
import {
  canRemoveMember,
  canRespondToInvite,
  canRevokeInvite,
  parseInviteTarget,
  validateInvite,
} from '../lib/invites'
import type { LocalTeamInvite } from '../db/dexie'
import { SeasonPlayerCompare } from '../components/SeasonPlayerCompare'
import { StandingsShortcut } from '../components/StandingsShortcut'
import { PlayerAvatar } from '../components/PlayerAvatar'
import { FollowButton } from '../components/FollowButton'

export function TeamsPage() {
  const { user } = useAuth()
  const [localId, setLocalId] = useState<string | null>(null)
  useEffect(() => { void getLocalUserId(user?.id ?? null).then(setLocalId) }, [user?.id])
  const teams = useLiveQuery(() => db.teams.toArray(), [], [])
  const invites = useLiveQuery(() => db.team_invites.toArray(), [], [])
  const members = useLiveQuery(() => db.team_members.toArray(), [], [])
  const profiles = useLiveQuery(() => db.profiles.toArray(), [], [])

  const [name, setName] = useState('')
  const [target, setTarget] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<string | null>(null)
  const [activeTab, setActiveTab] = useState<'teams' | 'compare'>('teams')

  const profileById = new Map(profiles.map((p) => [p.id, p]))
  const teamById = new Map(teams.map((t) => [t.id, t]))

  async function createTeam(e: FormEvent) {
    e.preventDefault()
    if (!name.trim() || !localId) return
    const team = await createTeamLocal({ owner_id: localId, name })
    const ts = nowIso()
    await db.team_members.put({
      key: team.id + ':' + localId,
      team_id: team.id,
      user_id: localId,
      role: 'owner',
      joined_at: ts,
      updated_at: ts,
    })
    setName('')
  }

  async function invite(teamId: string) {
    const team = teams.find((t) => t.id === teamId)
    if (!team || !localId) return
    const parsed = parseInviteTarget(target[teamId] ?? '')
    if (!parsed.ok) { setMsg(parsed.error); return }
    const handle = parsed.target.kind === 'handle' ? parsed.target.handle : null
    const profile = handle ? await db.profiles.where('handle').equals(handle).first() : undefined
    const check = validateInvite({ actorId: localId, team, target: parsed.target, targetUserId: profile?.id ?? null, members, invites })
    if (!check.ok) { setMsg(check.error); return }
    const ts = nowIso()
    const row: LocalTeamInvite = {
      id: newId(),
      team_id: teamId,
      invited_by: localId,
      invitee_handle: handle,
      invitee_email: parsed.target.kind === 'email' ? parsed.target.email : null,
      invitee_user_id: profile?.id ?? null,
      status: 'pending',
      created_at: ts,
      responded_at: null,
      updated_at: ts,
      _dirty: 1,
    }
    await db.transaction('rw', db.team_invites, db.sync_queue, async () => {
      await db.team_invites.add(row)
      const { _dirty, ...payload } = row; void _dirty
      await db.sync_queue.add({ table: 'team_invites', op: 'upsert', record_id: row.id, payload, created_at: ts, attempts: 0, last_error: null })
    })
    setTarget((s) => ({ ...s, [teamId]: '' }))
    setMsg('Invite saved. The player joins only after accepting.')
  }

  async function respond(inv: LocalTeamInvite, action: 'accept' | 'decline') {
    const actor = user?.id ?? localId
    if (!actor) return
    const sb = getSupabase()
    if (sb && user) {
      const { error } = await sb.rpc(action === 'accept' ? 'accept_team_invite' : 'decline_team_invite', { p_invite_id: inv.id })
      if (error) { setMsg(error.message); return }
    }
    await db.team_invites.update(inv.id, { status: action === 'accept' ? 'accepted' : 'declined', responded_at: nowIso() })
    if (action === 'accept') {
      const ts = nowIso()
      await db.team_members.put({ key: inv.team_id + ':' + actor, team_id: inv.team_id, user_id: actor, role: 'member', joined_at: ts, updated_at: ts })
    }
    setMsg(action === 'accept' ? 'Invite accepted.' : 'Invite declined.')
  }

  async function revoke(inv: LocalTeamInvite) {
    await revokeTeamInviteLocal(inv.id)
    setMsg('Invite revoked.')
  }

  async function removeMember(teamId: string, userId: string) {
    await removeTeamMemberLocal(teamId, userId)
    setMsg('Member removed from team.')
  }

  const actorId = user?.id ?? localId
  const incoming = invites.filter((i) => actorId && canRespondToInvite(i, actorId))

  function memberLabel(userId: string) {
    const p = profileById.get(userId)
    if (p?.handle) return '@' + p.handle + (p.display_name ? ' (' + p.display_name + ')' : '')
    if (p?.display_name) return p.display_name
    return userId === localId ? 'You' : userId.slice(0, 8)
  }

  return (
    <section className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="type-title">Teams &amp; invites</h1>
        <StandingsShortcut />
      </div>

      <div className="flex gap-1 rounded-full bg-surface-2 p-1" role="tablist" aria-label="Teams sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'teams'}
          data-testid="teams-tab-teams"
          onClick={() => setActiveTab('teams')}
          className={'min-h-11 flex-1 rounded-full px-3 text-xs font-bold transition-colors '
            + (activeTab === 'teams' ? 'bg-brand-fill text-white shadow-sm' : 'text-muted hover:text-fg')}
        >
          Teams
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'compare'}
          data-testid="teams-tab-compare"
          onClick={() => setActiveTab('compare')}
          className={'min-h-11 flex-1 rounded-full px-3 text-xs font-bold transition-colors '
            + (activeTab === 'compare' ? 'bg-brand-fill text-white shadow-sm' : 'text-muted hover:text-fg')}
        >
          Compare
        </button>
      </div>

      {activeTab === 'compare' ? (
        <div role="tabpanel" aria-label="Compare players">
          <SeasonPlayerCompare />
        </div>
      ) : (
      <div role="tabpanel" aria-label="Your teams and invites" className="space-y-4">
      <p className="type-meta">
        Only the team owner can add or remove members. Invite by handle or email, and the player accepts.
      </p>

      <form onSubmit={(e) => void createTeam(e)} className="card flex items-center gap-3">
        <input className="input mt-0" placeholder="New team name" value={name} onChange={(e) => setName(e.target.value)} aria-label="New team name" />
        <button className="btn" type="submit">Create</button>
      </form>

      {incoming.length > 0 && (
        <div className="card space-y-2">
          <h2 className="font-bold">Invites for you</h2>
          {incoming.map((i) => (
            <div key={i.id} className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">{teamById.get(i.team_id)?.name ?? 'Team invite'}</span>
              <div className="flex gap-2">
                <button className="btn text-xs" type="button" onClick={() => void respond(i, 'accept')}>Accept</button>
                <button className="btn-ghost text-xs" type="button" onClick={() => void respond(i, 'decline')}>Decline</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {teams.length === 0 ? <p className="text-sm text-muted">No teams yet.</p> : teams.map((t) => {
        const isOwner = t.owner_id === localId
        const teamInvites = invites.filter((i) => i.team_id === t.id)
        const teamMembers = members.filter((m) => m.team_id === t.id)
        return (
          <div key={t.id} className="card space-y-4">
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 truncate font-bold">{t.name}</p>
              <span className="flex shrink-0 items-center gap-2">
                <FollowButton compact targetType="team" targetId={t.id} label={t.name} />
                <span className="text-xs font-bold text-muted">
                  {isOwner ? 'Owner' : 'Member'} · {teamMembers.length} on roster
                </span>
              </span>
            </div>

            {/* Roster with owner-only Remove */}
            {teamMembers.length > 0 && (
              <ul className="space-y-1.5 border-t border-line pt-2 text-sm">
                {teamMembers.map((m) => {
                  const removable = Boolean(localId && canRemoveMember(m, t, localId))
                  return (
                    <li key={m.key} className="flex items-center justify-between gap-3 py-1">
                      <span>
                        <Link to={'/players/' + encodeURIComponent('u:' + m.user_id)} className="inline-flex min-w-0 items-center gap-2.5 font-semibold hover:underline" data-testid="team-member-player-link">
                          <PlayerAvatar name={memberLabel(m.user_id)} avatarUrl={profileById.get(m.user_id)?.avatar_url ?? null} size="sm" />
                          <span className="truncate">{memberLabel(m.user_id)}</span>
                        </Link>{' '}
                        <span className="text-xs text-muted">· {m.role}</span>
                      </span>
                      {removable && (
                        <button
                          type="button"
                          className="btn-ghost px-2.5 py-1 text-xs"
                          onClick={() => void removeMember(t.id, m.user_id)}
                        >
                          Remove
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}

            {/* Owner-only Invite by handle or email */}
            {isOwner && (
              <div className="flex gap-2 border-t border-line pt-2">
                <input
                  className="input mt-0"
                  placeholder="@handle or email"
                  value={target[t.id] ?? ''}
                  aria-label={'Invite to ' + t.name}
                  onChange={(e) => setTarget((s) => ({ ...s, [t.id]: e.target.value }))}
                />
                <button className="btn" type="button" onClick={() => void invite(t.id)}>Invite</button>
              </div>
            )}

            {/* Invites list with owner-only Revoke */}
            {teamInvites.length > 0 && (
              <ul className="space-y-1.5 border-t border-line pt-2 text-sm">
                {teamInvites.map((i) => {
                  const revokable = Boolean(localId && canRevokeInvite(i, t, localId))
                  return (
                    <li key={i.id} className="flex items-center justify-between gap-2">
                      <span>{i.invitee_handle ? '@' + i.invitee_handle : i.invitee_email}</span>
                      <div className="flex items-center gap-2">
                        <span className={'text-xs font-bold ' + (i.status === 'accepted' ? 'text-ok' : i.status === 'pending' ? 'text-warn' : 'text-muted')}>
                          {i.status}
                        </span>
                        {revokable && (
                          <button
                            type="button"
                            className="btn-ghost px-2 py-0.5 text-xs"
                            onClick={() => void revoke(i)}
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )
      })}
      {msg && <p role="status" className="text-sm">{msg}</p>}
      </div>
      )}
    </section>
  )
}
