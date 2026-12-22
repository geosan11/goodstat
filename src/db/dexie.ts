import Dexie, { type EntityTable } from 'dexie'
import type {
  Game, GameEvent, GamePlayer, Profile, SyncMeta, SyncQueueItem, SyncTable,
  Team, TeamInvite, TeamMember, LocalFlags,
} from '../lib/types'

export type LocalProfile = Profile & LocalFlags
export type LocalTeam = Team & LocalFlags
export type LocalTeamMember = TeamMember & LocalFlags & { key: string }
export type LocalTeamInvite = TeamInvite & LocalFlags
export type LocalGame = Game & LocalFlags
export type LocalGamePlayer = GamePlayer & LocalFlags
export type LocalGameEvent = GameEvent & LocalFlags

export const memberKey = (teamId: string, userId: string) => teamId + ':' + userId

export class GoodstatDB extends Dexie {
  profiles!: EntityTable<LocalProfile, 'id'>
  teams!: EntityTable<LocalTeam, 'id'>
  team_members!: EntityTable<LocalTeamMember, 'key'>
  team_invites!: EntityTable<LocalTeamInvite, 'id'>
  games!: EntityTable<LocalGame, 'id'>
  game_players!: EntityTable<LocalGamePlayer, 'id'>
  game_events!: EntityTable<LocalGameEvent, 'id'>
  sync_queue!: EntityTable<SyncQueueItem, 'seq'>
  sync_meta!: EntityTable<SyncMeta, 'key'>

  constructor(name = 'goodstat') {
    super(name)
    this.version(1).stores({
      profiles: 'id, handle, updated_at, _dirty',
      teams: 'id, owner_id, updated_at, _dirty',
      team_members: 'key, team_id, user_id, updated_at, _dirty',
      team_invites: 'id, team_id, invitee_user_id, status, updated_at, _dirty',
      games: 'id, created_by, team_id, status, played_at, updated_at, _dirty',
      game_players: 'id, game_id, user_id, updated_at, _dirty',
      game_events: 'id, &client_id, game_id, game_player_id, updated_at, _dirty',
      sync_queue: '++seq, table, record_id, created_at',
      sync_meta: 'key',
    })
  }
}

export const db = new GoodstatDB()

export const nowIso = () => new Date().toISOString()
export const newId = () => crypto.randomUUID()

async function enqueue(table: SyncTable, op: SyncQueueItem['op'], recordId: string, payload: Record<string, unknown>) {
  await db.sync_queue.add({
    table, op, record_id: recordId, payload,
    created_at: nowIso(), attempts: 0, last_error: null,
  })
}

/**
 * Every user action writes to Dexie first and queues the change for a later
 * batched sync. Nothing here touches the network.
 */
export async function saveProfileLocal(profile: LocalProfile) {
  const row = { ...profile, updated_at: nowIso(), _dirty: 1 as const }
  await db.transaction('rw', db.profiles, db.sync_queue, async () => {
    await db.profiles.put(row)
    await enqueue('profiles', 'upsert', row.id, stripLocal(row))
  })
  return row
}

export async function createTeamLocal(input: { owner_id: string; name: string; short_name?: string | null; city?: string | null }) {
  const ts = nowIso()
  const team: LocalTeam = {
    id: newId(), owner_id: input.owner_id, name: input.name.trim(),
    short_name: input.short_name?.trim() || null, city: input.city?.trim() || null,
    created_at: ts, updated_at: ts, _dirty: 1,
  }
  await db.transaction('rw', db.teams, db.sync_queue, async () => {
    await db.teams.add(team)
    await enqueue('teams', 'upsert', team.id, stripLocal(team))
  })
  return team
}

/** Pickup game: team_id stays null unless a team is explicitly chosen. */
export async function createGameLocal(input: { created_by: string; team_id?: string | null; title?: string | null; court_name?: string | null }) {
  const ts = nowIso()
  const game: LocalGame = {
    id: newId(), created_by: input.created_by, team_id: input.team_id ?? null,
    title: input.title?.trim() || null, court_name: input.court_name?.trim() || null,
    played_at: ts, status: 'scheduled', home_score: 0, away_score: 0,
    created_at: ts, updated_at: ts, _dirty: 1,
  }
  await db.transaction('rw', db.games, db.sync_queue, async () => {
    await db.games.add(game)
    await enqueue('games', 'upsert', game.id, stripLocal(game))
  })
  return game
}

export async function addGamePlayerLocal(input: { game_id: string; user_id?: string | null; guest_name?: string | null; side?: 'home' | 'away'; jersey_number?: number | null }) {
  const ts = nowIso()
  const p: LocalGamePlayer = {
    id: newId(), game_id: input.game_id, user_id: input.user_id ?? null,
    guest_name: input.guest_name?.trim() || null, side: input.side ?? 'home',
    jersey_number: input.jersey_number ?? null, created_at: ts, updated_at: ts, _dirty: 1,
  }
  await db.transaction('rw', db.game_players, db.sync_queue, async () => {
    await db.game_players.add(p)
    await enqueue('game_players', 'upsert', p.id, stripLocal(p))
  })
  return p
}

export async function recordEventLocal(input: { game_id: string; game_player_id: string; recorded_by: string; event_type: GameEvent['event_type']; period?: number | null }) {
  const ts = nowIso()
  const ev: LocalGameEvent = {
    id: newId(), client_id: newId(), game_id: input.game_id, game_player_id: input.game_player_id,
    recorded_by: input.recorded_by, event_type: input.event_type, period: input.period ?? null,
    occurred_at: ts, voided: false, created_at: ts, updated_at: ts, _dirty: 1,
  }
  await db.transaction('rw', db.game_events, db.sync_queue, async () => {
    await db.game_events.add(ev)
    await enqueue('game_events', 'upsert', ev.id, stripLocal(ev))
  })
  return ev
}

export function stripLocal<T extends LocalFlags>(row: T): Record<string, unknown> {
  const { _dirty: _ignored, ...rest } = row
  void _ignored
  return rest as Record<string, unknown>
}

export async function getMeta(key: string): Promise<string | null> {
  return (await db.sync_meta.get(key))?.value ?? null
}

export async function setMeta(key: string, value: string) {
  await db.sync_meta.put({ key, value })
}

/** The id that owns local data: the signed-in user, or a device-local id in preview mode. */
export async function getLocalUserId(authUserId: string | null): Promise<string> {
  if (authUserId) return authUserId
  const existing = await getMeta('local_user_id')
  if (existing) return existing
  const id = newId()
  await setMeta('local_user_id', id)
  return id
}
