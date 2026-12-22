import { useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { createTeamLocal, db, getLocalUserId, newId, nowIso } from '../db/dexie'
import { useAuth } from '../auth/AuthProvider'
import { getSupabase } from '../lib/supabase'
import { canRespondToInvite, parseInviteTarget, validateInvite } from '../lib/invites'
import type { LocalTeamInvite } from '../db/dexie'

export function TeamsPage() {
  const { user } = useAuth()
  const localId = useLiveQuery(() => getLocalUserId(user?.id ?? null), [user?.id], null)
  const teams = useLiveQuery(() => db.teams.toArray(), [], [])
  const invites = useLiveQuery(() => db.team_invites.toArray(), [], [])
  const members = useLiveQuery(() => db.team_members.toArray(), [], [])
  const [name, setName] = useState('')
  const [target, setTarget] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<string | null>(null)

  async function createTeam(e: FormEvent) {
    e.preventDefault()
    if (!name.trim() || !localId) return
    const team = await createTeamLocal({ owner_id: localId, name })
    const ts = nowIso()
    await db.team_members.put({ key: team.id + ':' + localId, team_id: team.id, user_id: localId, role: 'owner', joined_at: ts, updated_at: ts })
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
      id: newId(), team_id: teamId, invited_by: localId,
      invitee_handle: handle, invitee_email: parsed.target.kind === 'email' ? parsed.target.email : null,
      invitee_user_id: profile?.id ?? null, status: 'pending', created_at: ts, responded_at: null, updated_at: ts, _dirty: 1,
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
    const sb = getSupabase()
    if (sb && user) {
      const { error } = await sb.rpc(action === 'accept' ? 'accept_team_invite' : 'decline_team_invite', { p_invite_id: inv.id })
      if (error) { setMsg(error.message); return }
    }
    await db.team_invites.update(inv.id, { status: action === 'accept' ? 'accepted' : 'declined', responded_at: nowIso() })
    if (action === 'accept' && user) {
      const ts = nowIso()
      await db.team_members.put({ key: inv.team_id + ':' + user.id, team_id: inv.team_id, user_id: user.id, role: 'member', joined_at: ts, updated_at: ts })
    }
  }

  const incoming = invites.filter((i) => user && canRespondToInvite(i, user.id))

  return (
    <section className="space-y-5">
      <h1 className="text-2xl font-black">Teams & invites</h1>
      <p className="text-sm text-muted">Only the team owner can add people. There are no join codes: the owner invites by handle or email, and the player accepts.</p>

      <form onSubmit={createTeam} className="card flex gap-2">
        <input className="input mt-0" placeholder="New team name" value={name} onChange={(e) => setName(e.target.value)} aria-label="New team name" />
        <button className="btn" type="submit">Create</button>
      </form>

      {incoming.length > 0 && (
        <div className="card space-y-2">
          <h2 className="font-bold">Invites for you</h2>
          {incoming.map((i) => (
            <div key={i.id} className="flex items-center justify-between gap-2">
              <span className="text-sm">Team invite</span>
              <div className="flex gap-2">
                <button className="btn" onClick={() => respond(i, 'accept')}>Accept</button>
                <button className="btn-ghost" onClick={() => respond(i, 'decline')}>Decline</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {teams.length === 0 ? <p className="text-sm text-muted">No teams yet.</p> : teams.map((t) => {
        const isOwner = t.owner_id === localId
        const teamInvites = invites.filter((i) => i.team_id === t.id)
        return (
          <div key={t.id} className="card space-y-3">
            <div className="flex items-center justify-between">
              <p className="font-bold">{t.name}</p>
              <span className="text-xs font-bold text-muted">{isOwner ? 'Owner' : 'Member'} · {members.filter((m) => m.team_id === t.id).length} on roster</span>
            </div>
            {isOwner && (
              <div className="flex gap-2">
                <input className="input mt-0" placeholder="@handle or email" value={target[t.id] ?? ''} aria-label={'Invite to ' + t.name}
                  onChange={(e) => setTarget((s) => ({ ...s, [t.id]: e.target.value }))} />
                <button className="btn" type="button" onClick={() => invite(t.id)}>Invite</button>
              </div>
            )}
            {teamInvites.length > 0 && (
              <ul className="space-y-1 text-sm">
                {teamInvites.map((i) => (
                  <li key={i.id} className="flex justify-between">
                    <span>{i.invitee_handle ? '@' + i.invitee_handle : i.invitee_email}</span>
                    <span className={'font-bold ' + (i.status === 'accepted' ? 'text-ok' : i.status === 'pending' ? 'text-warn' : 'text-muted')}>{i.status}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )
      })}
      {msg && <p role="status" className="text-sm">{msg}</p>}
    </section>
  )
}
