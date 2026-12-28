import { beforeEach, describe, expect, it } from 'vitest'
import { createGameLocal, db, memberKey } from '../db/dexie'
import { pullIncremental, pushQueue, type Remote } from './sync'
import {
  canUpgradeVerification,
  gameVerification,
  getGameVerificationPermissions,
  preserveLocalGameVerification,
  setGameVerificationLocal,
  stripLocalGameFields,
  verificationMix,
} from './gameVerification'
import type { SyncTable } from './types'

const ts = '2026-12-01T10:00:00.000Z'

beforeEach(async () => {
  await db.delete()
  await db.open()
})

async function linkEvent(gameId: string, hostId: string) {
  await db.events.put({
    id: 'ev1', host_user_id: hostId, host_name: 'Host', title: 'Cup', event_code: 'CUP1', court_name: 'Yaba',
    event_date: ts, registration_fee_ngn: 0, max_players: 16, jersey_notes: null, bank_account_info: null,
    status: 'open', deleted_at: null, created_at: ts, updated_at: ts,
  })
  await db.bracket_matches.put({
    id: 'bm1', event_id: 'ev1', round: 'qf', match_index: 0, tipoff_slot: null,
    team_a_id: null, team_a_name: null, team_a_seed: null, team_b_id: null, team_b_name: null, team_b_seed: null,
    score_a: null, score_b: null, status: 'scheduled', winner_side: null, winner_team_id: null, winner_name: null,
    forfeited_side: null, linked_game_id: gameId, deleted_at: null, created_at: ts, updated_at: ts,
  })
}

describe('game verification defaults', () => {
  it('defaults new games to self_logged', async () => {
    const game = await createGameLocal({ created_by: 'creator' })
    expect(game.verification_status).toBe('self_logged')
    expect((await db.games.get(game.id))?.verification_status).toBe('self_logged')
  })

  it('reads legacy games without the field as self_logged', async () => {
    expect(gameVerification({})).toBe('self_logged')
    expect(gameVerification(null)).toBe('self_logged')
    expect(gameVerification({ verification_status: null })).toBe('self_logged')
    expect(gameVerification({ verification_status: 'bogus' as never })).toBe('self_logged')
    expect(gameVerification({ verification_status: 'official' })).toBe('official')
    const game = await createGameLocal({ created_by: 'creator' })
    const { verification_status: _drop, ...legacy } = game
    void _drop
    await db.games.put(legacy)
    expect(gameVerification(await db.games.get(game.id))).toBe('self_logged')
  })

  it('summarises the verification mix of rolled-up games', () => {
    expect(verificationMix([])).toBe('')
    expect(verificationMix([{}, {}])).toBe('Self-logged')
    expect(verificationMix([{ verification_status: 'official' }, {}, { verification_status: 'coach_confirmed' }]))
      .toBe('1 Official · 1 Coach confirmed · 1 Self-logged')
  })
})

describe('game verification permissions', () => {
  it('lets the game creator upgrade to coach_confirmed and records who set it', async () => {
    const game = await createGameLocal({ created_by: 'creator' })
    const p = await getGameVerificationPermissions(game, { userId: 'creator' })
    expect(p.canCoachConfirm).toBe(true)
    expect(p.canMarkOfficial).toBe(false)
    const next = await setGameVerificationLocal({ gameId: game.id, status: 'coach_confirmed', actor: { userId: 'creator', email: 'coach@example.com' } })
    expect(next.verification_status).toBe('coach_confirmed')
    expect(next.verification_set_by).toBe('creator')
    expect(next.verification_set_by_name).toBe('coach')
    expect(next.verification_set_at).toBeTruthy()
  })

  it('lets the team owner and an accepted team coach confirm, but not a regular member', async () => {
    await db.teams.put({ id: 't1', owner_id: 'owner', name: 'Lions', short_name: null, city: null, created_at: ts, updated_at: ts })
    await db.team_members.put({ key: memberKey('t1', 'coach'), team_id: 't1', user_id: 'coach', role: 'member', joined_at: ts, updated_at: ts })
    await db.team_members.put({ key: memberKey('t1', 'player'), team_id: 't1', user_id: 'player', role: 'member', joined_at: ts, updated_at: ts })
    await db.profiles.put({ id: 'coach', role: 'coach' } as never)
    await db.profiles.put({ id: 'player', role: 'player' } as never)
    const game = await createGameLocal({ created_by: 'creator', team_id: 't1' })

    expect((await getGameVerificationPermissions(game, { userId: 'owner' })).canCoachConfirm).toBe(true)
    expect((await getGameVerificationPermissions(game, { userId: 'coach' })).canCoachConfirm).toBe(true)
    expect((await getGameVerificationPermissions(game, { userId: 'player' })).canCoachConfirm).toBe(false)

    await expect(setGameVerificationLocal({ gameId: game.id, status: 'coach_confirmed', actor: { userId: 'player' } })).rejects.toThrow()
    expect((await db.games.get(game.id))?.verification_status).toBe('self_logged')
    const next = await setGameVerificationLocal({ gameId: game.id, status: 'coach_confirmed', actor: { userId: 'coach' } })
    expect(next.verification_status).toBe('coach_confirmed')
  })

  it('blocks outsiders and signed-out actors', async () => {
    const game = await createGameLocal({ created_by: 'creator' })
    const outsider = await getGameVerificationPermissions(game, { userId: 'outsider' })
    expect(outsider).toMatchObject({ canCoachConfirm: false, canMarkOfficial: false })
    const anon = await getGameVerificationPermissions(game, { userId: null })
    expect(anon).toMatchObject({ canCoachConfirm: false, canMarkOfficial: false })
    await expect(setGameVerificationLocal({ gameId: game.id, status: 'coach_confirmed', actor: { userId: 'outsider' } })).rejects.toThrow()
    await expect(setGameVerificationLocal({ gameId: game.id, status: 'official', actor: { userId: 'creator' } })).rejects.toThrow(/event host/)
    expect((await db.games.get(game.id))?.verification_status).toBe('self_logged')
  })

  it('reserves official for the linked event host, accepted co-organizer, or table official', async () => {
    const game = await createGameLocal({ created_by: 'creator' })
    await linkEvent(game.id, 'host')
    await db.event_organizers.put({
      id: 'org1', event_id: 'ev1', host_user_id: 'host', invitee_user_id: 'coorg', invitee_name: 'Co', invitee_contact: '',
      role: 'co_organizer', invite_status: 'accepted', deleted_at: null, created_at: ts, updated_at: ts,
    } as never)
    await db.event_organizers.put({
      id: 'org2', event_id: 'ev1', host_user_id: 'host', invitee_user_id: 'pending', invitee_name: 'Pending', invitee_contact: '',
      role: 'co_organizer', invite_status: 'pending', deleted_at: null, created_at: ts, updated_at: ts,
    } as never)
    await db.event_staff.put({
      id: 'st1', event_id: 'ev1', host_user_id: 'host', staff_user_id: 'table', staff_name: 'Table', staff_contact: '',
      role: 'table_official', deleted_at: null, created_at: ts, updated_at: ts,
    })
    await db.event_staff.put({
      id: 'st2', event_id: 'ev1', host_user_id: 'host', staff_user_id: 'helper', staff_name: 'Helper', staff_contact: '',
      role: 'staff', deleted_at: null, created_at: ts, updated_at: ts,
    })

    for (const uid of ['host', 'coorg', 'table']) {
      expect((await getGameVerificationPermissions(game, { userId: uid })).canMarkOfficial).toBe(true)
    }
    for (const uid of ['creator', 'pending', 'helper', 'outsider']) {
      expect((await getGameVerificationPermissions(game, { userId: uid })).canMarkOfficial).toBe(false)
    }

    await expect(setGameVerificationLocal({ gameId: game.id, status: 'official', actor: { userId: 'creator' } })).rejects.toThrow(/table official/)
    await expect(setGameVerificationLocal({ gameId: game.id, status: 'official', actor: { userId: 'helper' } })).rejects.toThrow()
    const official = await setGameVerificationLocal({ gameId: game.id, status: 'official', actor: { userId: 'table' } })
    expect(official.verification_status).toBe('official')
    expect(official.verification_set_by).toBe('table')
  })

  it('never downgrades or re-applies the same status', async () => {
    const perms = { canCoachConfirm: true, canMarkOfficial: true, linkedToEvent: true }
    expect(canUpgradeVerification({ verification_status: 'official' }, 'coach_confirmed', perms)).toBe(false)
    expect(canUpgradeVerification({ verification_status: 'coach_confirmed' }, 'coach_confirmed', perms)).toBe(false)
    expect(canUpgradeVerification({ verification_status: 'coach_confirmed' }, 'self_logged', perms)).toBe(false)
    expect(canUpgradeVerification({ verification_status: 'coach_confirmed' }, 'official', perms)).toBe(true)
    expect(canUpgradeVerification({}, 'coach_confirmed', { ...perms, canCoachConfirm: false })).toBe(false)
  })
})

describe('game verification sync safety', () => {
  it('strips local verification fields from cloud uploads', async () => {
    const stripped = stripLocalGameFields({ id: 'g', verification_status: 'official', verification_set_by: 'x', verification_set_by_name: 'X', verification_set_at: ts, title: 'T' })
    expect(stripped).toEqual({ id: 'g', title: 'T' })

    const game = await createGameLocal({ created_by: 'creator' })
    await setGameVerificationLocal({ gameId: game.id, status: 'coach_confirmed', actor: { userId: 'creator' } })
    const queued = (await db.sync_queue.toArray()).filter((q) => q.table === 'games')
    expect(queued.length).toBeGreaterThan(0)
    for (const q of queued) expect(q.payload).not.toHaveProperty('verification_status')

    const uploaded: Record<string, unknown>[] = []
    const remote: Remote = {
      async upsert(table: SyncTable, rows) { if (table === 'games') uploaded.push(...rows) },
      async rpc() {}, async remove() {}, async pull() { return [] },
    }
    await pushQueue(remote)
    for (const row of uploaded) {
      expect(row).not.toHaveProperty('verification_status')
      expect(row).not.toHaveProperty('verification_set_by')
    }
  })

  it('keeps local verification when a pulled cloud row lacks or defaults the column', async () => {
    const local = { verification_status: 'official', verification_set_by: 'host', verification_set_by_name: 'Host', verification_set_at: ts }
    expect(preserveLocalGameVerification({ id: 'g', home_score: 4 }, local)).toMatchObject({ home_score: 4, ...local })
    expect(preserveLocalGameVerification({ id: 'g', verification_status: 'self_logged' }, local)).toMatchObject(local)
    expect(preserveLocalGameVerification({ id: 'g', verification_status: 'coach_confirmed' }, { verification_status: 'self_logged' }))
      .toMatchObject({ verification_status: 'coach_confirmed' })
    expect(preserveLocalGameVerification({ id: 'g' }, null)).toEqual({ id: 'g' })

    const game = await createGameLocal({ created_by: 'creator' })
    await setGameVerificationLocal({ gameId: game.id, status: 'coach_confirmed', actor: { userId: 'creator' } })
    await db.sync_queue.clear()
    await db.games.update(game.id, { _dirty: 0 })
    const stored = (await db.games.get(game.id))!
    const server = { games: [{ ...stored, _dirty: undefined, verification_status: 'self_logged', verification_set_by: null, updated_at: '2099-01-01T00:00:00.000Z' }] }
    delete (server.games[0] as Record<string, unknown>)._dirty
    const remote: Remote = {
      async upsert() {}, async rpc() {}, async remove() {},
      async pull(table, since) { return table === 'games' ? server.games.filter((r) => r.updated_at > since) : [] },
    }
    await pullIncremental(remote)
    const after = await db.games.get(game.id)
    expect(after?.verification_status).toBe('coach_confirmed')
    expect(after?.verification_set_by).toBe('creator')
  })
})
