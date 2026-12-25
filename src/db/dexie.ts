import Dexie, { type EntityTable } from 'dexie'
import { teamPoints } from '../lib/stats'
import { isOnCourt, STARTERS_PER_SIDE, type RosterEntry } from '../lib/roster'
import {
  DEFAULT_PERIOD_FORMAT, DEFAULT_TARGET_SCORE, DEFAULT_TEAM_FOUL_LIMIT,
  normalizeFoulLimit, normalizePeriodFormat, normalizeTargetScore, periodCount, periodForLeadingScore,
} from '../lib/periods'
import {
  DEFAULT_PERIOD_MINUTES, DEFAULT_PERIOD_MODE, allPeriodElapsed, clockPeriod, moveClockToPeriod, normalizePeriodDuration,
  normalizePeriodMode, pauseClock, readClock, settle, startClock, toPatch,
} from '../lib/clock'
import type {
  AnalyticsEventEntry, CheckinStatus, CompetitionAlert, CompetitionCheckin, ErrorLogEntry, FeedbackEntry, Game, GameEvent, GamePlayer, GameStatus,
  FeedPost, FollowTargetType,
  LocalFlags, Profile, SyncMeta, SyncQueueItem, SyncTable, Team, TeamInvite, TeamMember,
} from '../lib/types'
import {
  LISTING_DESCRIPTION_MAX, LISTING_LOCATION_MAX, LISTING_TITLE_MAX, MAX_LISTING_PHOTOS,
  groupForCategory, isCondition, listingQuantity, MAX_LISTING_QUANTITY,
  type MarketplaceGroup, type MarketplaceListing,
} from '../lib/marketplace'
import type { MarketplaceCondition } from '../lib/marketplace'
import { buildAlertTargets } from '../lib/followsAndAlerts'
import type { UserFollow } from '../lib/types'

export type LocalProfile = Profile & LocalFlags
export type LocalTeam = Team & LocalFlags
export type LocalTeamMember = TeamMember & LocalFlags & { key: string }
export type LocalTeamInvite = TeamInvite & LocalFlags
export type LocalGame = Game & LocalFlags
export type LocalGamePlayer = GamePlayer & LocalFlags
export type LocalGameEvent = GameEvent & LocalFlags
export type LocalFeedback = FeedbackEntry & LocalFlags
export type LocalFeedPost = FeedPost & LocalFlags
export type LocalMarketplaceListing = MarketplaceListing & LocalFlags
export type LocalCompetitionCheckin = CompetitionCheckin & LocalFlags
export type LocalUserFollow = UserFollow & LocalFlags
export type LocalCompetitionAlert = CompetitionAlert & LocalFlags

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
  error_logs!: EntityTable<ErrorLogEntry, 'id'>
  analytics_events!: EntityTable<AnalyticsEventEntry, 'id'>
  feedback_entries!: EntityTable<LocalFeedback, 'id'>
  feed_posts!: EntityTable<LocalFeedPost, 'id'>
  marketplace_listings!: EntityTable<LocalMarketplaceListing, 'id'>
  competition_checkins!: EntityTable<LocalCompetitionCheckin, 'id'>
  user_follows!: EntityTable<LocalUserFollow, 'id'>
  competition_alerts!: EntityTable<LocalCompetitionAlert, 'id'>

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
    this.version(2).stores({
      error_logs: 'id, created_at',
      analytics_events: 'id, event_name, client_ts',
    })
    this.version(3).stores({
      feedback_entries: 'id, created_at, _dirty',
    })
    // Demo lineups: on_court / avatar_url are non-indexed fields, so no store change is
    // needed; backfill defaults on older rows so every game player has an explicit flag.
    this.version(4).stores({}).upgrade(async (tx) => {
      await tx.table('game_players').toCollection().modify((p: { on_court?: boolean; avatar_url?: string | null }) => {
        if (p.on_court === undefined) p.on_court = true
        if (p.avatar_url === undefined) p.avatar_url = null
      })
    })
    // Period modes & timers: non-indexed fields; backfill older games as points mode.
    this.version(5).stores({}).upgrade(async (tx) => {
      await tx.table('games').toCollection().modify((g: Record<string, unknown>) => {
        if (g.period_mode === undefined) g.period_mode = 'points'
        if (g.period_elapsed_seconds === undefined) g.period_elapsed_seconds = []
        if (g.clock_period === undefined) g.clock_period = 1
        if (g.clock_running === undefined) g.clock_running = false
        if (g.clock_anchor_at === undefined) g.clock_anchor_at = null
      })
    })
    // Feed posts (home/feed page).
    this.version(6).stores({
      feed_posts: 'id, author_id, created_at, updated_at, _dirty',
    })
    // Marketplace (basketball gear & gym equipment). Adds a new store only; every
    // existing store and its rows are kept untouched.
    this.version(7).stores({
      marketplace_listings: 'id, seller_user_id, group, category, status, created_at, updated_at, _dirty',
    })
    // Competition court check-ins & live ETA tracking. Adds a new store only; every
    // existing store and its rows are kept untouched.
    this.version(8).stores({
      competition_checkins: 'id, game_id, player_id, user_id, team_side, status, updated_at, _dirty',
    })
    // Follows & competition start alerts. Adds new stores only; every existing store
    // and its rows are kept untouched.
    this.version(9).stores({
      user_follows: 'id, follower_user_id, [follower_user_id+target_type+target_id], target_type, target_id, updated_at, _dirty',
      competition_alerts: 'id, &game_id, organizer_user_id, started_at, updated_at, _dirty',
    })
  }
}

export const db = new GoodstatDB()

let lastMonotonicMs = 0

/** Strictly monotonic ISO timestamp so rapid court taps preserve exact LIFO Undo order. */
export function monotonicIso(): string {
  const now = Date.now()
  lastMonotonicMs = now > lastMonotonicMs ? now : lastMonotonicMs + 1
  return new Date(lastMonotonicMs).toISOString()
}

export const nowIso = () => monotonicIso()
export const newId = () => crypto.randomUUID()

async function enqueue(table: SyncTable, op: SyncQueueItem['op'], recordId: string, payload: Record<string, unknown>) {
  await db.sync_queue.add({
    table, op, record_id: recordId, payload,
    created_at: nowIso(), attempts: 0, last_error: null, next_retry_at: null,
  })
}

/**
 * Every user action writes to Dexie first and queues the change for a later
 * batched sync. Nothing here touches the network.
 */
export async function saveProfileLocal(profile: LocalProfile) {
  const row: LocalProfile = {
    ...profile,
    subscription_status: profile.subscription_status ?? 'free',
    paystack_customer_code: profile.paystack_customer_code ?? null,
    paystack_subscription_code: profile.paystack_subscription_code ?? null,
    subscription_updated_at: profile.subscription_updated_at ?? null,
    updated_at: nowIso(),
    _dirty: 1 as const,
  }
  // Never send server-managed billing columns from the client.
  const {
    _dirty: _d,
    plan_tier: _pt,
    subscription_status: _ss,
    paystack_customer_code: _pcc,
    paystack_subscription_code: _psc,
    subscription_updated_at: _sua,
    ...editable
  } = row
  void _d; void _pt; void _ss; void _pcc; void _psc; void _sua
  await db.transaction('rw', db.profiles, db.sync_queue, async () => {
    await db.profiles.put(row)
    await enqueue('profiles', 'upsert', row.id, editable)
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

/** Owner-only member removal: removes locally from Dexie and queues delete for sync. */
export async function removeTeamMemberLocal(teamId: string, userId: string) {
  const key = memberKey(teamId, userId)
  await db.transaction('rw', db.team_members, db.sync_queue, async () => {
    await db.team_members.delete(key)
    await enqueue('team_members', 'delete', key, { team_id: teamId, user_id: userId })
  })
}

/** Owner-only invite revocation: marks revoked locally and queues RPC for sync. */
export async function revokeTeamInviteLocal(inviteId: string) {
  const ts = nowIso()
  await db.transaction('rw', db.team_invites, db.sync_queue, async () => {
    await db.team_invites.update(inviteId, { status: 'revoked', responded_at: ts, updated_at: ts, _dirty: 1 })
    await enqueue('team_invites', 'rpc', inviteId, { fn: 'revoke_team_invite', args: { p_invite_id: inviteId } })
  })
}

/** Pickup game: team_id stays null unless a team is explicitly chosen. */
export async function createGameLocal(input: { created_by: string; team_id?: string | null; title?: string | null; court_name?: string | null; status?: GameStatus; target_score?: number; period_format?: Game['period_format']; team_foul_limit?: number; home_label?: string | null; away_label?: string | null; period_mode?: Game['period_mode']; period_duration_seconds?: number | null; is_competition?: boolean; venue_name?: string | null; venue_address?: string | null; venue_lat?: number | null; venue_lng?: number | null; scheduled_start_at?: string | null; arrival_buffer_mins?: number | null; traffic_level?: Game['traffic_level'] }) {
  const ts = nowIso()
  const game: LocalGame = {
    id: newId(), created_by: input.created_by, team_id: input.team_id ?? null,
    title: input.title?.trim() || null, court_name: input.court_name?.trim() || null,
    played_at: ts, status: input.status ?? 'live', home_score: 0, away_score: 0,
    target_score: normalizeTargetScore(input.target_score ?? DEFAULT_TARGET_SCORE),
    period_format: normalizePeriodFormat(input.period_format ?? DEFAULT_PERIOD_FORMAT),
    team_foul_limit: normalizeFoulLimit(input.team_foul_limit ?? DEFAULT_TEAM_FOUL_LIMIT),
    home_label: input.home_label?.trim().slice(0, 30) || null,
    away_label: input.away_label?.trim().slice(0, 30) || null,
    period_mode: normalizePeriodMode(input.period_mode ?? DEFAULT_PERIOD_MODE),
    period_duration_seconds: normalizePeriodDuration(input.period_duration_seconds ?? DEFAULT_PERIOD_MINUTES * 60),
    period_elapsed_seconds: Array.from({ length: periodCount(normalizePeriodFormat(input.period_format ?? DEFAULT_PERIOD_FORMAT)) }, () => 0),
    clock_period: 1,
    // A game created live starts its period clock at creation (tip-off).
    clock_running: (input.status ?? 'live') === 'live',
    clock_anchor_at: (input.status ?? 'live') === 'live' ? ts : null,
    ...(input.is_competition !== undefined ? { is_competition: Boolean(input.is_competition) } : {}),
    ...(input.venue_name !== undefined ? { venue_name: input.venue_name?.trim() || null } : {}),
    ...(input.venue_address !== undefined ? { venue_address: input.venue_address?.trim() || null } : {}),
    ...(input.venue_lat !== undefined ? { venue_lat: input.venue_lat } : {}),
    ...(input.venue_lng !== undefined ? { venue_lng: input.venue_lng } : {}),
    ...(input.scheduled_start_at !== undefined ? { scheduled_start_at: input.scheduled_start_at } : {}),
    ...(input.arrival_buffer_mins !== undefined ? { arrival_buffer_mins: input.arrival_buffer_mins } : {}),
    ...(input.traffic_level !== undefined ? { traffic_level: input.traffic_level } : {}),
    created_at: ts, updated_at: ts, _dirty: 1,
  }
  await db.transaction('rw', db.games, db.sync_queue, async () => {
    await db.games.add(game)
    await enqueue('games', 'upsert', game.id, stripLocal(game))
  })
  return game
}

export async function updateGameLocal(
  gameId: string,
  patch: Partial<Pick<Game, 'status' | 'home_score' | 'away_score' | 'title' | 'court_name' | 'is_competition' | 'venue_name' | 'venue_address' | 'venue_lat' | 'venue_lng' | 'scheduled_start_at' | 'arrival_buffer_mins' | 'traffic_level'>>,
) {
  const box: { updated: LocalGame | null } = { updated: null }
  await db.transaction('rw', db.games, db.sync_queue, async () => {
    const existing = await db.games.get(gameId)
    if (!existing) return
    const next: LocalGame = { ...existing, ...patch, updated_at: nowIso(), _dirty: 1 }
    // Period clock follows game status: Start/Resume runs it, End Game freezes it.
    if (patch.status && patch.status !== existing.status) {
      const now = Date.now()
      const c = readClock(existing)
      if (patch.status === 'live') Object.assign(next, toPatch(startClock(c, now)))
      else if (patch.status === 'completed') Object.assign(next, toPatch(pauseClock(c, now)))
    }
    await db.games.put(next)
    await enqueue('games', 'upsert', next.id, stripLocal(next))
    box.updated = next
  })
  return box.updated
}

export async function addGamePlayerLocal(input: { game_id: string; user_id?: string | null; guest_name?: string | null; side?: 'home' | 'away'; jersey_number?: number | null; on_court?: boolean; avatar_url?: string | null }) {
  const ts = nowIso()
  const p: LocalGamePlayer = {
    id: newId(), game_id: input.game_id, user_id: input.user_id ?? null,
    guest_name: input.guest_name?.trim() || null, side: input.side ?? 'home',
    jersey_number: input.jersey_number ?? null,
    on_court: input.on_court ?? true, avatar_url: input.avatar_url ?? null,
    created_at: ts, updated_at: ts, _dirty: 1,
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
  await db.transaction('rw', [db.game_events, db.game_players, db.games, db.sync_queue], async () => {
    const before = (await db.games.get(input.game_id))?.status
    ev.period_number = input.period ?? await periodBeforeEventInTx(input.game_id)
    ev.period = ev.period ?? ev.period_number
    await db.game_events.add(ev)
    await enqueue('game_events', 'upsert', ev.id, stripLocal(ev))
    await syncPeriodClockInTx(input.game_id, before)
  })
  return ev
}

/**
 * Atomic Quick-Log write: records the stat event and recalculates the persisted
 * home/away score inside a single Dexie transaction so rapid taps never race.
 */
export async function recordEventAndUpdateScoreLocal(input: {
  game_id: string
  game_player_id: string
  recorded_by: string
  event_type: GameEvent['event_type']
  period?: number | null
}): Promise<LocalGameEvent> {
  const ts = nowIso()
  const ev: LocalGameEvent = {
    id: newId(), client_id: newId(), game_id: input.game_id, game_player_id: input.game_player_id,
    recorded_by: input.recorded_by, event_type: input.event_type, period: input.period ?? null,
    occurred_at: ts, voided: false, created_at: ts, updated_at: ts, _dirty: 1,
  }
  await db.transaction('rw', [db.game_events, db.game_players, db.games, db.sync_queue], async () => {
    const before = (await db.games.get(input.game_id))?.status
    ev.period_number = await periodBeforeEventInTx(input.game_id)
    ev.period = ev.period_number
    await db.game_events.add(ev)
    await enqueue('game_events', 'upsert', ev.id, stripLocal(ev))
    // Logging a stat never starts a not-yet-started game: only the explicit Start button does.
    await recomputeGameScoreInTx(input.game_id, false)
    await syncPeriodClockInTx(input.game_id, before)
  })
  return ev
}

/**
 * Instant Undo by explicit event id: marks the event voided locally in Dexie
 * and queues the void tombstone for incremental sync.
 */
export async function voidEventLocal(eventId: string): Promise<LocalGameEvent | null> {
  let result: LocalGameEvent | null = null
  await db.transaction('rw', [db.game_events, db.game_players, db.games, db.sync_queue], async () => {
    const existing = await db.game_events.get(eventId)
    if (!existing || existing.voided) return
    const ts = nowIso()
    const updated: LocalGameEvent = { ...existing, voided: true, void_reason: 'undo', voided_at: ts, updated_at: ts, _dirty: 1 }
    await db.game_events.put(updated)
    await enqueue('game_events', 'void', updated.id, { client_id: updated.client_id, voided: true, void_reason: 'undo', voided_at: ts, voided_by: null })
    await recomputeGameScoreInTx(existing.game_id, false)
    await syncPeriodClockInTx(existing.game_id, undefined)
    result = updated
  })
  return result
}

/**
 * Atomic Undo-spam-safe helper: finds and voids the latest non-voided event
 * for a game inside a single serialized Dexie transaction, then recalculates scores.
 */
export async function voidLatestGameEventLocal(gameId: string): Promise<LocalGameEvent | null> {
  let voided: LocalGameEvent | null = null
  await db.transaction('rw', [db.game_events, db.game_players, db.games, db.sync_queue], async () => {
    const all = await db.game_events.where('game_id').equals(gameId).sortBy('occurred_at')
    let latest: LocalGameEvent | null = null
    for (let i = all.length - 1; i >= 0; i--) {
      if (!all[i].voided) { latest = all[i]; break }
    }
    if (!latest) return
    const ts = nowIso()
    const updated: LocalGameEvent = { ...latest, voided: true, void_reason: 'undo', voided_at: ts, voided_by: latest.recorded_by, updated_at: ts, _dirty: 1 }
    await db.game_events.put(updated)
    await enqueue('game_events', 'void', updated.id, { client_id: updated.client_id, voided: true, void_reason: 'undo', voided_at: ts, voided_by: latest.recorded_by })
    await recomputeGameScoreInTx(gameId, false)
    await syncPeriodClockInTx(gameId, undefined)
    voided = updated
  })
  return voided
}

/**
 * Period in effect for a new event.
 * Points mode: based on the leading score before it is applied.
 * Time mode: the clock's current period (after catching up any expired periods).
 */
async function periodBeforeEventInTx(gameId: string): Promise<number> {
  const game = await db.games.get(gameId)
  if (!game) return 1
  if (normalizePeriodMode(game.period_mode) === 'time') {
    return clockPeriod(readClock(game), Date.now())
  }
  const players = await db.game_players.where('game_id').equals(gameId).toArray()
  const events = await db.game_events.where('game_id').equals(gameId).toArray()
  const homeIds = new Set(players.filter((p) => p.side === 'home').map((p) => p.id))
  const awayIds = new Set(players.filter((p) => p.side === 'away').map((p) => p.id))
  const leading = Math.max(teamPoints(events, homeIds), teamPoints(events, awayIds))
  return periodForLeadingScore(
    leading,
    normalizeTargetScore(game.target_score ?? DEFAULT_TARGET_SCORE),
    normalizePeriodFormat(game.period_format ?? DEFAULT_PERIOD_FORMAT),
  )
}

async function leadingScoreInTx(gameId: string): Promise<number> {
  const players = await db.game_players.where('game_id').equals(gameId).toArray()
  const events = await db.game_events.where('game_id').equals(gameId).toArray()
  const homeIds = new Set(players.filter((p) => p.side === 'home').map((p) => p.id))
  const awayIds = new Set(players.filter((p) => p.side === 'away').map((p) => p.id))
  return Math.max(teamPoints(events, homeIds), teamPoints(events, awayIds))
}

/**
 * Keeps the period clock consistent after a stat is logged / undone / the screen
 * re-checks time. Points mode: the clock follows the score-derived period, so a
 * threshold crossing rolls the elapsed timer over to the next period. Time mode:
 * catches up periods whose clock ran out (works after reloads / background time).
 * Scheduled games that a stat just activated start their clock.
 */
async function syncPeriodClockInTx(gameId: string, previousStatus: GameStatus | undefined) {
  const game = await db.games.get(gameId)
  if (!game) return
  const now = Date.now()
  let c = readClock(game)
  if (game.status === 'live') {
    if (previousStatus === 'scheduled') c = startClock(c, now)
    if (c.mode === 'time') c = settle(c, now)
    else {
      const leading = await leadingScoreInTx(gameId)
      const derived = periodForLeadingScore(
        leading,
        normalizeTargetScore(game.target_score ?? DEFAULT_TARGET_SCORE),
        normalizePeriodFormat(game.period_format ?? DEFAULT_PERIOD_FORMAT),
      )
      c = moveClockToPeriod(c, derived, now)
      // Games created before timers existed: start timing once play is under way.
      if (!c.running && !game.clock_anchor_at && game.clock_running === undefined) c = startClock(c, now)
    }
  } else if (game.status === 'completed' && c.running) {
    c = pauseClock(c, now)
  }
  const patch = toPatch(c)
  // Compare live values (settled + running segment) so merely folding the running
  // segment forward is not treated as a change and never spams the sync queue.
  const storedBefore = readClock(game)
  const liveBefore = allPeriodElapsed(storedBefore, now).map((v) => Math.round(v * 10) / 10)
  const liveAfter = allPeriodElapsed(c, now).map((v) => Math.round(v * 10) / 10)
  const same = JSON.stringify(liveBefore) === JSON.stringify(liveAfter)
    && storedBefore.period === c.period
    && storedBefore.running === c.running
    && (previousStatus !== 'scheduled' || game.status !== 'live' || storedBefore.running)
  if (same) return
  const updated: LocalGame = { ...game, ...patch, updated_at: nowIso(), _dirty: 1 }
  await db.games.put(updated)
  await enqueue('games', 'upsert', updated.id, stripLocal(updated))
}

export type ClockAction = 'start' | 'pause' | 'next' | 'previous' | 'sync'

/** Court-side clock controls and periodic catch-up. Writes only when something changed. */
export async function applyClockActionLocal(gameId: string, action: ClockAction, mutate?: (c: ReturnType<typeof readClock>, now: number) => ReturnType<typeof readClock>): Promise<void> {
  await db.transaction('rw', [db.games, db.game_players, db.game_events, db.sync_queue], async () => {
    const game = await db.games.get(gameId)
    if (!game) return
    if (action === 'sync') { await syncPeriodClockInTx(gameId, game.status); return }
    if (game.status !== 'live' || !mutate) return
    const patch = toPatch(mutate(readClock(game), Date.now()))
    const updated: LocalGame = { ...game, ...patch, updated_at: nowIso(), _dirty: 1 }
    await db.games.put(updated)
    await enqueue('games', 'upsert', updated.id, stripLocal(updated))
  })
}

async function recomputeGameScoreInTx(gameId: string, activateIfScheduled: boolean) {
  const game = await db.games.get(gameId)
  if (!game) return
  const players = await db.game_players.where('game_id').equals(gameId).toArray()
  const events = await db.game_events.where('game_id').equals(gameId).toArray()
  const homeIds = new Set(players.filter((p) => p.side === 'home').map((p) => p.id))
  const awayIds = new Set(players.filter((p) => p.side === 'away').map((p) => p.id))
  const nextHome = Math.max(0, teamPoints(events, homeIds))
  const nextAway = Math.max(0, teamPoints(events, awayIds))
  const nextStatus = activateIfScheduled && game.status === 'scheduled' ? 'live' : game.status
  if (game.home_score !== nextHome || game.away_score !== nextAway || game.status !== nextStatus) {
    const updated: LocalGame = {
      ...game,
      home_score: nextHome,
      away_score: nextAway,
      status: nextStatus,
      updated_at: nowIso(),
      _dirty: 1,
    }
    await db.games.put(updated)
    await enqueue('games', 'upsert', updated.id, stripLocal(updated))
  }
}

/**
 * Minus / correction flow (record-keeper only; Postgres enforces can_score_game on updates).
 * Voids the most recent non-voided event of one of \`eventTypes\` for this player, so a
 * specific mistaken stat can be removed without undoing everything logged after it.
 * Returns null when the player has none of that stat (stats never go below zero).
 */
export async function correctPlayerStatLocal(input: {
  game_id: string
  game_player_id: string
  event_types: GameEvent['event_type'][]
  corrected_by: string
}): Promise<LocalGameEvent | null> {
  let result: LocalGameEvent | null = null
  await db.transaction('rw', [db.game_events, db.game_players, db.games, db.sync_queue], async () => {
    const all = await db.game_events.where('game_id').equals(input.game_id).sortBy('occurred_at')
    let match: LocalGameEvent | null = null
    for (let i = all.length - 1; i >= 0; i--) {
      const e = all[i]
      if (!e.voided && e.game_player_id === input.game_player_id && input.event_types.includes(e.event_type)) { match = e; break }
    }
    if (!match) return
    const ts = nowIso()
    const updated: LocalGameEvent = {
      ...match, voided: true, void_reason: 'correction', voided_at: ts, voided_by: input.corrected_by, updated_at: ts, _dirty: 1,
    }
    await db.game_events.put(updated)
    await enqueue('game_events', 'void', updated.id, {
      client_id: updated.client_id, voided: true, void_reason: 'correction', voided_at: ts, voided_by: input.corrected_by,
    })
    await recomputeGameScoreInTx(input.game_id, false)
    await syncPeriodClockInTx(input.game_id, undefined)
    result = updated
  })
  return result
}

/** Clears all user-scoped local tables & sync cursors on sign-out or account switch. */
export async function clearLocalUserData() {
  await db.transaction(
    'rw',
    [db.profiles, db.teams, db.team_members, db.team_invites, db.games, db.game_players, db.game_events, db.feedback_entries, db.feed_posts, db.marketplace_listings, db.competition_checkins, db.user_follows, db.competition_alerts, db.sync_queue, db.sync_meta],
    async () => {
      await Promise.all([
        db.profiles.clear(),
        db.teams.clear(),
        db.team_members.clear(),
        db.team_invites.clear(),
        db.games.clear(),
        db.game_players.clear(),
        db.game_events.clear(),
        db.feedback_entries.clear(),
        db.feed_posts.clear(),
        db.marketplace_listings.clear(),
        db.competition_checkins.clear(),
        db.user_follows.clear(),
        db.competition_alerts.clear(),
        db.sync_queue.clear(),
        db.sync_meta.clear(),
      ])
    },
  )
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

export const FEEDBACK_MAX_LENGTH = 2000

/**
 * Offline-first feedback: stored locally in Dexie and queued for the batched
 * incremental sync outbox (public.feedback, insert-only). No polling.
 */
export async function saveFeedbackLocal(input: {
  user_id: string | null
  device_id: string | null
  category: FeedbackEntry['category']
  message: string
  page_context?: string | null
}): Promise<LocalFeedback> {
  const message = input.message.trim().slice(0, FEEDBACK_MAX_LENGTH)
  if (!message) throw new Error('Feedback message is empty')
  const row: LocalFeedback = {
    id: newId(),
    user_id: input.user_id,
    device_id: input.device_id,
    category: input.category,
    message,
    page_context: input.page_context?.slice(0, 200) ?? null,
    created_at: nowIso(),
    _dirty: 1,
  }
  await db.transaction('rw', db.feedback_entries, db.sync_queue, async () => {
    await db.feedback_entries.add(row)
    await enqueue('feedback', 'upsert', row.id, stripLocal(row))
  })
  return row
}

/** Saves a manually typed roster (no signup) into Dexie and queues each player for batched sync. */
export async function addRosterLocal(gameId: string, roster: RosterEntry[]): Promise<LocalGamePlayer[]> {
  const out: LocalGamePlayer[] = []
  await db.transaction('rw', db.game_players, db.sync_queue, async () => {
    for (const r of roster) {
      const ts = nowIso()
      const p: LocalGamePlayer = {
        id: newId(), game_id: gameId, user_id: null, guest_name: r.guest_name, side: r.side,
        jersey_number: null, on_court: r.on_court, avatar_url: null,
        created_at: ts, updated_at: ts, _dirty: 1,
      }
      await db.game_players.add(p)
      await enqueue('game_players', 'upsert', p.id, stripLocal(p))
      out.push(p)
    }
  })
  return out
}

/** Default on_court for a quick-added player: on court while the side has fewer than 5 on court. */
export async function defaultOnCourtForSide(gameId: string, side: 'home' | 'away'): Promise<boolean> {
  const players = await db.game_players.where('game_id').equals(gameId).toArray()
  return players.filter((p) => p.side === side && isOnCourt(p)).length < STARTERS_PER_SIDE
}

/**
 * Atomic substitution: outPlayer goes to the bench, inPlayer comes on court.
 * Stats stay attached to each player, so the Live Box Score keeps both.
 */
export async function substitutePlayerLocal(gameId: string, outPlayerId: string, inPlayerId: string): Promise<boolean> {
  let ok = false
  await db.transaction('rw', db.game_players, db.sync_queue, async () => {
    const outP = await db.game_players.get(outPlayerId)
    const inP = await db.game_players.get(inPlayerId)
    if (!outP || !inP || outP.game_id !== gameId || inP.game_id !== gameId || outP.id === inP.id) return
    const ts = nowIso()
    const outUpdated: LocalGamePlayer = { ...outP, on_court: false, updated_at: ts, _dirty: 1 }
    const inUpdated: LocalGamePlayer = { ...inP, on_court: true, updated_at: nowIso(), _dirty: 1 }
    await db.game_players.put(outUpdated)
    await db.game_players.put(inUpdated)
    await enqueue('game_players', 'upsert', outUpdated.id, stripLocal(outUpdated))
    await enqueue('game_players', 'upsert', inUpdated.id, stripLocal(inUpdated))
    ok = true
  })
  return ok
}

export interface SwitchSideResult {
  player: LocalGamePlayer
  from: 'home' | 'away'
  to: 'home' | 'away'
  onCourt: boolean
}

/**
 * Mid-game team switch: moves a player to the opposite side while the game is not Final.
 * Placement on the new side follows the latecomer rule: on court while that side has
 * fewer than STARTERS_PER_SIDE on court, otherwise on its bench. Stat events are never
 * touched; they stay attached to the player. Writes Dexie first and queues the
 * game_players upsert (plus the refreshed game score) for incremental sync.
 */
export async function switchPlayerSideLocal(gameId: string, playerId: string): Promise<SwitchSideResult | null> {
  let result: SwitchSideResult | null = null
  await db.transaction('rw', [db.games, db.game_players, db.game_events, db.sync_queue], async () => {
    const game = await db.games.get(gameId)
    const p = await db.game_players.get(playerId)
    if (!game || !p || p.game_id !== gameId || game.status === 'completed') return
    const from = p.side
    const to: 'home' | 'away' = from === 'home' ? 'away' : 'home'
    const players = await db.game_players.where('game_id').equals(gameId).toArray()
    const targetOnCourt = players.filter((o) => o.id !== p.id && o.side === to && isOnCourt(o)).length
    const onCourt = targetOnCourt < STARTERS_PER_SIDE
    const updated: LocalGamePlayer = { ...p, side: to, on_court: onCourt, updated_at: nowIso(), _dirty: 1 }
    await db.game_players.put(updated)
    await enqueue('game_players', 'upsert', updated.id, stripLocal(updated))
    await recomputeGameScoreInTx(gameId, false)
    result = { player: updated, from, to, onCourt }
  })
  return result
}

/** Moves a bench player onto the court without sending anyone off (used when a side has an open spot). */
export async function setPlayerOnCourtLocal(playerId: string, onCourt: boolean): Promise<void> {
  await db.transaction('rw', db.game_players, db.sync_queue, async () => {
    const p = await db.game_players.get(playerId)
    if (!p) return
    const updated: LocalGamePlayer = { ...p, on_court: onCourt, updated_at: nowIso(), _dirty: 1 }
    await db.game_players.put(updated)
    await enqueue('game_players', 'upsert', updated.id, stripLocal(updated))
  })
}

export const FEED_POST_MAX_LENGTH = 1000

/**
 * Offline-first feed post: stored in Dexie and queued for the batched incremental
 * sync outbox (public.feed_posts). No polling.
 */
export async function createFeedPostLocal(input: {
  author_id: string
  author_name: string | null
  body: string
  category: FeedPost['category']
  court_name?: string | null
  game?: Pick<Game, 'id' | 'title' | 'home_score' | 'away_score' | 'status'> | null
}): Promise<LocalFeedPost> {
  const body = input.body.trim().slice(0, FEED_POST_MAX_LENGTH)
  if (!body) throw new Error('Post is empty')
  const ts = nowIso()
  const row: LocalFeedPost = {
    id: newId(),
    author_id: input.author_id,
    author_name: input.author_name?.trim().slice(0, 60) || null,
    body,
    category: input.category,
    court_name: input.court_name?.trim().slice(0, 80) || null,
    game_id: input.game?.id ?? null,
    game_title: input.game ? (input.game.title ?? 'Pickup game').slice(0, 120) : null,
    game_home_score: input.game?.home_score ?? null,
    game_away_score: input.game?.away_score ?? null,
    game_status: input.game?.status ?? null,
    deleted_at: null,
    created_at: ts,
    updated_at: ts,
    _dirty: 1,
  }
  await db.transaction('rw', db.feed_posts, db.sync_queue, async () => {
    await db.feed_posts.add(row)
    await enqueue('feed_posts', 'upsert', row.id, stripLocal(row))
  })
  return row
}

/** Soft-delete one of your own posts locally and queue the change for sync. */
export async function deleteFeedPostLocal(postId: string, actorId: string): Promise<boolean> {
  let ok = false
  await db.transaction('rw', db.feed_posts, db.sync_queue, async () => {
    const post = await db.feed_posts.get(postId)
    if (!post || post.author_id !== actorId) return
    const ts = nowIso()
    const next: LocalFeedPost = { ...post, deleted_at: ts, updated_at: ts, _dirty: 1 }
    await db.feed_posts.put(next)
    await enqueue('feed_posts', 'upsert', postId, stripLocal(next))
    ok = true
  })
  return ok
}


export interface MarketplaceListingInput {
  seller_user_id: string
  seller_name?: string | null
  seller_avatar_url?: string | null
  title: string
  description?: string | null
  price_ngn: number
  category: string
  group?: MarketplaceGroup
  condition: MarketplaceCondition
  location: string
  whatsapp_phone?: string | null
  photos?: string[]
  quantity?: number
}

export type MarketplaceListingPatch = Partial<Omit<MarketplaceListingInput, 'seller_user_id'>>

function cleanListingFields(input: MarketplaceListingPatch, base?: LocalMarketplaceListing) {
  const title = (input.title ?? base?.title ?? '').trim().slice(0, LISTING_TITLE_MAX)
  if (!title) throw new Error('Add a title for your item.')
  const price = Math.round(Number(input.price_ngn ?? base?.price_ngn))
  if (!Number.isFinite(price) || price <= 0) throw new Error('Enter a price above ₦0.')
  const category = (input.category ?? base?.category ?? '').trim()
  const group = groupForCategory(category)
  if (!group) throw new Error('Pick a basketball or gym category.')
  const condition = input.condition ?? base?.condition ?? 'good'
  if (!isCondition(condition)) throw new Error('Pick the item condition.')
  const location = (input.location ?? base?.location ?? '').trim().slice(0, LISTING_LOCATION_MAX)
  if (!location) throw new Error('Add a location or court.')
  const phone = (input.whatsapp_phone !== undefined ? input.whatsapp_phone : base?.whatsapp_phone)?.trim() || null
  if (!phone) throw new Error('Add a WhatsApp / phone number so buyers can reach you.')
  const photos = (input.photos ?? base?.photos ?? []).filter((p) => typeof p === 'string' && p.length > 0).slice(0, MAX_LISTING_PHOTOS)
  const description = (input.description !== undefined ? input.description : base?.description)?.trim().slice(0, LISTING_DESCRIPTION_MAX) || null
  const rawQty = input.quantity !== undefined ? input.quantity : base ? listingQuantity(base) : 1
  const quantity = Math.floor(Number(rawQty))
  if (!Number.isFinite(quantity) || quantity < 0 || quantity > MAX_LISTING_QUANTITY) throw new Error('Enter a whole-number quantity.')
  // A new active listing needs at least 1 in stock; edits may set 0 (sold out).
  if (!base && quantity < 1) throw new Error('Quantity must be at least 1.')
  return { quantity, title, price_ngn: price, category, group, condition, location, whatsapp_phone: phone.slice(0, 32), photos, description }
}

/** Payload sent to Supabase: local-only flags (sync_status, _dirty) are stripped. */
function listingPayload(row: LocalMarketplaceListing): Record<string, unknown> {
  const { sync_status: _s, ...rest } = stripLocal(row) as Record<string, unknown> & { sync_status?: unknown }
  void _s
  return rest
}

/** True when the actor owns the listing (same account, or the device-local id used before sign-in). */
async function ownsListing(row: LocalMarketplaceListing, actorId: string): Promise<boolean> {
  if (row.seller_user_id === actorId) return true
  const localId = await getMeta('local_user_id')
  return Boolean(localId && row.seller_user_id === localId)
}

/** Offline-first marketplace post: stored in Dexie and queued for batched incremental sync. */
export async function createListingLocal(input: MarketplaceListingInput): Promise<LocalMarketplaceListing> {
  const fields = cleanListingFields(input)
  const ts = nowIso()
  const row: LocalMarketplaceListing = {
    id: newId(),
    seller_user_id: input.seller_user_id,
    seller_name: input.seller_name?.trim().slice(0, 60) || null,
    seller_avatar_url: input.seller_avatar_url?.trim() || null,
    ...fields,
    status: 'active',
    created_at: ts,
    updated_at: ts,
    deleted_at: null,
    sync_status: 'pending',
    _dirty: 1,
  }
  await db.transaction('rw', db.marketplace_listings, db.sync_queue, async () => {
    await db.marketplace_listings.add(row)
    await enqueue('marketplace_listings', 'upsert', row.id, listingPayload(row))
  })
  return row
}

/** Edit one of your own listings locally and queue the change. */
export async function updateListingLocal(id: string, patch: MarketplaceListingPatch, actorId: string): Promise<LocalMarketplaceListing | null> {
  let result: LocalMarketplaceListing | null = null
  const existing = await db.marketplace_listings.get(id)
  if (!existing || existing.deleted_at || !(await ownsListing(existing, actorId))) return null
  const fields = cleanListingFields(patch, existing)
  await db.transaction('rw', db.marketplace_listings, db.sync_queue, async () => {
    const row = await db.marketplace_listings.get(id)
    if (!row) return
    const next: LocalMarketplaceListing = {
      ...row,
      ...fields,
      seller_name: patch.seller_name !== undefined ? (patch.seller_name?.trim().slice(0, 60) || null) : row.seller_name,
      seller_avatar_url: patch.seller_avatar_url !== undefined ? (patch.seller_avatar_url?.trim() || null) : row.seller_avatar_url,
      // Editing stock to 0 marks sold; restocking a sold-out listing makes it available again.
      status: fields.quantity === 0 ? 'sold' : row.status === 'sold' && listingQuantity(row) === 0 && fields.quantity > 0 ? 'active' : row.status,
      updated_at: nowIso(),
      sync_status: 'pending',
      _dirty: 1,
    }
    await db.marketplace_listings.put(next)
    await enqueue('marketplace_listings', 'upsert', id, listingPayload(next))
    result = next
  })
  return result
}

/** Mark one of your own listings sold, or available again. */
export async function toggleListingSoldLocal(id: string, actorId: string, sold?: boolean): Promise<LocalMarketplaceListing | null> {
  let result: LocalMarketplaceListing | null = null
  const existing = await db.marketplace_listings.get(id)
  if (!existing || existing.deleted_at || !(await ownsListing(existing, actorId))) return null
  await db.transaction('rw', db.marketplace_listings, db.sync_queue, async () => {
    const row = await db.marketplace_listings.get(id)
    if (!row) return
    const nextSold = sold ?? row.status !== 'sold'
    // Marking available again when stock is 0 restores 1 in stock.
    const quantity = !nextSold && listingQuantity(row) === 0 ? 1 : listingQuantity(row)
    const next: LocalMarketplaceListing = { ...row, quantity, status: nextSold ? 'sold' : 'active', updated_at: nowIso(), sync_status: 'pending', _dirty: 1 }
    await db.marketplace_listings.put(next)
    await enqueue('marketplace_listings', 'upsert', id, listingPayload(next))
    result = next
  })
  return result
}

/** Soft-delete one of your own listings (deleted_at) so incremental sync propagates the removal. */
export async function deleteListingLocal(id: string, actorId: string): Promise<boolean> {
  let ok = false
  const existing = await db.marketplace_listings.get(id)
  if (!existing || !(await ownsListing(existing, actorId))) return false
  await db.transaction('rw', db.marketplace_listings, db.sync_queue, async () => {
    const row = await db.marketplace_listings.get(id)
    if (!row) return
    if (row.deleted_at) { ok = true; return }
    const ts = nowIso()
    const next: LocalMarketplaceListing = { ...row, deleted_at: ts, updated_at: ts, sync_status: 'pending', _dirty: 1 }
    await db.marketplace_listings.put(next)
    await enqueue('marketplace_listings', 'upsert', id, listingPayload(next))
    ok = true
  })
  return ok
}

/** All non-deleted listings stored locally, newest first. Never seeds sample data. */
export async function listMarketplaceListings(): Promise<LocalMarketplaceListing[]> {
  const rows = await db.marketplace_listings.orderBy('created_at').reverse().toArray()
  return rows.filter((r) => !r.deleted_at)
}

/**
 * Owner adjusts remaining stock. Reaching 0 marks the listing sold; raising stock above 0
 * on a sold listing makes it available again. Legacy rows without quantity count as 1.
 */
export async function setListingQuantityLocal(id: string, quantity: number, actorId: string): Promise<LocalMarketplaceListing | null> {
  let result: LocalMarketplaceListing | null = null
  const q = Math.floor(Number(quantity))
  if (!Number.isFinite(q) || q < 0 || q > MAX_LISTING_QUANTITY) return null
  const existing = await db.marketplace_listings.get(id)
  if (!existing || existing.deleted_at || !(await ownsListing(existing, actorId))) return null
  await db.transaction('rw', db.marketplace_listings, db.sync_queue, async () => {
    const row = await db.marketplace_listings.get(id)
    if (!row) return
    const status: LocalMarketplaceListing['status'] = q === 0 ? 'sold' : 'active'
    const next: LocalMarketplaceListing = { ...row, quantity: q, status, updated_at: nowIso(), sync_status: 'pending', _dirty: 1 }
    await db.marketplace_listings.put(next)
    await enqueue('marketplace_listings', 'upsert', id, listingPayload(next))
    result = next
  })
  return result
}

/**
 * Upsert a player's single compact check-in row for a competition game.
 * Writes locally to Dexie immediately and queues one incremental sync upsert.
 */
export async function upsertCompetitionCheckinLocal(input: {
  id?: string
  game_id: string
  player_id: string | null
  user_id: string | null
  team_side: 'home' | 'away'
  player_name: string
  lat: number | null
  lng: number | null
  eta_minutes: number | null
  distance_km: number | null
  status: CheckinStatus
  sharing_consented: boolean
}): Promise<LocalCompetitionCheckin> {
  const ts = nowIso()
  let saved!: LocalCompetitionCheckin
  await db.transaction('rw', db.competition_checkins, db.sync_queue, async () => {
    let existing: LocalCompetitionCheckin | undefined
    if (input.id) {
      existing = await db.competition_checkins.get(input.id)
    }
    if (!existing && input.user_id) {
      existing = await db.competition_checkins
        .where('game_id')
        .equals(input.game_id)
        .filter((c) => c.user_id === input.user_id)
        .first()
    }
    if (!existing && input.player_id) {
      existing = await db.competition_checkins
        .where('game_id')
        .equals(input.game_id)
        .filter((c) => c.player_id === input.player_id)
        .first()
    }
    const row: LocalCompetitionCheckin = {
      id: existing?.id ?? input.id ?? newId(),
      game_id: input.game_id,
      player_id: input.player_id ?? existing?.player_id ?? null,
      user_id: input.user_id ?? existing?.user_id ?? null,
      team_side: input.team_side,
      player_name: input.player_name.trim().slice(0, 80) || 'Player',
      lat: input.lat,
      lng: input.lng,
      eta_minutes: input.eta_minutes,
      distance_km: input.distance_km,
      status: input.status,
      sharing_consented: input.sharing_consented,
      created_at: existing?.created_at ?? ts,
      updated_at: ts,
      _dirty: 1,
    }
    await db.competition_checkins.put(row)
    await enqueue('competition_checkins', 'upsert', row.id, stripLocal(row))
    saved = row
  })
  return saved
}


// ---------------------------------------------------------------------------
// Follows & competition start alerts (offline-first; queued for incremental sync)
// ---------------------------------------------------------------------------

/** Follow a court, organizer, player or team. Re-following revives the same row. */
export async function followTargetLocal(input: {
  follower_user_id: string
  target_type: FollowTargetType
  target_id: string
  target_label?: string | null
}): Promise<LocalUserFollow | null> {
  const targetId = input.target_id.trim()
  if (!input.follower_user_id || !targetId) return null
  const ts = nowIso()
  let saved!: LocalUserFollow
  await db.transaction('rw', db.user_follows, db.sync_queue, async () => {
    const existing = await db.user_follows
      .where('[follower_user_id+target_type+target_id]')
      .equals([input.follower_user_id, input.target_type, targetId])
      .first()
    const row: LocalUserFollow = {
      id: existing?.id ?? newId(),
      follower_user_id: input.follower_user_id,
      target_type: input.target_type,
      target_id: targetId,
      target_label: input.target_label?.trim().slice(0, 120) || existing?.target_label || null,
      deleted_at: null,
      created_at: existing?.created_at ?? ts,
      updated_at: ts,
      _dirty: 1,
    }
    await db.user_follows.put(row)
    await enqueue('user_follows', 'upsert', row.id, stripLocal(row))
    saved = row
  })
  return saved
}

/** Unfollow: soft-delete so the unfollow syncs, and notifications from this target stop immediately. */
export async function unfollowTargetLocal(input: {
  follower_user_id: string
  target_type: FollowTargetType
  target_id: string
}): Promise<void> {
  const ts = nowIso()
  await db.transaction('rw', db.user_follows, db.sync_queue, async () => {
    const existing = await db.user_follows
      .where('[follower_user_id+target_type+target_id]')
      .equals([input.follower_user_id, input.target_type, input.target_id.trim()])
      .first()
    if (!existing || existing.deleted_at) return
    const row: LocalUserFollow = { ...existing, deleted_at: ts, updated_at: ts, _dirty: 1 }
    await db.user_follows.put(row)
    await enqueue('user_follows', 'upsert', row.id, stripLocal(row))
  })
}

/**
 * Record that the organizer started a game (one alert per game). Written locally and
 * queued for sync; followers and participants receive it via sync / Realtime.
 */
export async function createCompetitionAlertLocal(gameId: string, organizerName?: string | null): Promise<LocalCompetitionAlert | null> {
  const game = await db.games.get(gameId)
  if (!game) return null
  const existing = await db.competition_alerts.where('game_id').equals(gameId).first()
  if (existing) return existing
  const players = await db.game_players.where('game_id').equals(gameId).toArray()
  const teams = await db.teams.toArray()
  const targets = buildAlertTargets(game, players, teams)
  const organizer = await db.profiles.get(game.created_by)
  const ts = nowIso()
  const row: LocalCompetitionAlert = {
    id: newId(),
    game_id: gameId,
    title: game.title ?? null,
    court_name: targets.court_name,
    court_key: targets.court_key,
    court_keys: targets.court_keys,
    organizer_user_id: game.created_by,
    organizer_name: organizerName?.trim() || organizer?.display_name?.trim() || (organizer?.handle ? '@' + organizer.handle : null),
    team_names: targets.team_names,
    team_ids: targets.team_ids,
    player_ids: targets.player_ids,
    participant_user_ids: targets.participant_user_ids,
    started_at: ts,
    created_at: ts,
    updated_at: ts,
    _dirty: 1,
  }
  try {
    await db.transaction('rw', db.competition_alerts, db.sync_queue, async () => {
      const dup = await db.competition_alerts.where('game_id').equals(gameId).first()
      if (dup) { row.id = dup.id; return }
      await db.competition_alerts.add(row)
      await enqueue('competition_alerts', 'upsert', row.id, stripLocal(row))
    })
  } catch {
    // Unique game_id race: another tab already wrote the alert.
    return (await db.competition_alerts.where('game_id').equals(gameId).first()) ?? null
  }
  return row
}
