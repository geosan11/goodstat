import Dexie, { type EntityTable } from 'dexie'
import { teamPoints } from '../lib/stats'
import { isOnCourt, type RosterEntry } from '../lib/roster'
import { DEFAULT_COURT_LAYOUT, gameSideSize } from '../lib/scrimmage'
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
  LocalFlags, Profile, StatClaim, StatClaimSnapshot, SyncMeta, SyncQueueItem, SyncTable, Team, TeamInvite, TeamMember,
} from '../lib/types'
import {
  LISTING_DESCRIPTION_MAX, LISTING_LOCATION_MAX, LISTING_TITLE_MAX, MAX_LISTING_PHOTOS,
  groupForCategory, isCondition, listingQuantity, MAX_LISTING_QUANTITY,
  isMarketplaceCatalogCategory, isFulfillmentMode, normalizeMarketplaceVariants,
  type LocalMarketplaceOrder, type MarketplaceFulfillmentMode, type MarketplaceVariant, type MarketplaceCatalogCategory,
  type MarketplaceGroup, type MarketplaceListing,
} from '../lib/marketplace'
import type { MarketplaceCondition } from '../lib/marketplace'
import { buildAlertTargets } from '../lib/followsAndAlerts'
import { resolvePrizePercent, rosterBoundsFromRules } from '../lib/competitionRules'
import type {
  BracketMatch, CompetitionRules, EventChecklistItem, EventOrganizer, EventRegistration, EventScanLog, EventStaff, EventStaffRole, EventStatus,
  EventTicket, GoodstatEvent, JerseySize, OrganizerInviteStatus, OrganizerPayoutMethod,
  Highlight, HighlightComment, HighlightLike, HighlightShare,
  OrganizerPayoutStatus, RegistrationPaymentStatus, ScanMode, TicketPassType, UserFollow,
} from '../lib/types'
import {
  FORFEIT_LOSS_SCORE, FORFEIT_WIN_SCORE, generate16TeamBracket, resolveBracketMatchResult, swapBracketR16Slots,
  type R16SlotRef,
} from '../lib/bracket'
import {
  buildQrPayload, generateTicketHmacSecret, MAX_TICKETS_PER_TIER_PER_ORDER, validatePassOffline, type OfflineValidationResult,
} from '../lib/tickets'
import type { TicketIssuanceSource } from '../lib/types'
import {
  buildEventCode, DEFAULT_CHECKLIST_ITEMS, EVENT_COURT_MAX, EVENT_NOTES_MAX,
  EVENT_TITLE_MAX, generateRegistrationNumber, matchesOrganizerInvite, normalizeContact, ORGANIZER_ROLE_MAX,
  type UserIdentity,
} from '../lib/events'
import { HANDLE_TAKEN_MSG, isHandleTaken } from '../lib/handleUniqueness'

export type LocalProfile = Profile & LocalFlags
export type LocalTeam = Team & LocalFlags
export type LocalTeamMember = TeamMember & LocalFlags & { key: string }
export type LocalTeamInvite = TeamInvite & LocalFlags
export type LocalGame = Game & LocalFlags
export type LocalGamePlayer = GamePlayer & LocalFlags
export type LocalGameEvent = GameEvent & LocalFlags
export type LocalFeedback = FeedbackEntry & LocalFlags
export type LocalFeedPost = FeedPost & LocalFlags

/** Local binary for a 15s Feed video. Never synced as a row; uploaded to Storage separately. */
export interface FeedVideoBlob {
  post_id: string
  blob: Blob
  mime: string
  poster_data_url: string | null
  duration_sec: number
  /** 1 once the bytes are in Supabase Storage (or there is nothing left to upload). */
  uploaded: 0 | 1
  created_at: string
}
export type LocalMarketplaceListing = MarketplaceListing & LocalFlags
export type LocalCompetitionCheckin = CompetitionCheckin & LocalFlags
export type LocalUserFollow = UserFollow & LocalFlags
export type LocalCompetitionAlert = CompetitionAlert & LocalFlags
export type LocalEvent = GoodstatEvent & LocalFlags
export type LocalEventRegistration = EventRegistration & LocalFlags
export type LocalEventOrganizer = EventOrganizer & LocalFlags
export type LocalEventChecklistItem = EventChecklistItem & LocalFlags
export type LocalStatClaim = StatClaim & LocalFlags
export type LocalBracketMatch = BracketMatch & LocalFlags
export type LocalEventTicket = EventTicket & LocalFlags
export type LocalEventScanLog = EventScanLog & LocalFlags
export type LocalEventStaff = EventStaff & LocalFlags
export type LocalHighlight = Highlight
export type LocalHighlightLike = HighlightLike & { key: string }
export type LocalHighlightComment = HighlightComment
export type LocalHighlightShare = HighlightShare
export const highlightLikeKey = (highlightId: string, userId: string) => highlightId + ':' + userId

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
  marketplace_orders!: EntityTable<LocalMarketplaceOrder, 'id'>
  competition_checkins!: EntityTable<LocalCompetitionCheckin, 'id'>
  user_follows!: EntityTable<LocalUserFollow, 'id'>
  competition_alerts!: EntityTable<LocalCompetitionAlert, 'id'>
  events!: EntityTable<LocalEvent, 'id'>
  event_registrations!: EntityTable<LocalEventRegistration, 'id'>
  event_organizers!: EntityTable<LocalEventOrganizer, 'id'>
  event_checklist_items!: EntityTable<LocalEventChecklistItem, 'id'>
  feed_video_blobs!: EntityTable<FeedVideoBlob, 'post_id'>
  stat_claims!: EntityTable<LocalStatClaim, 'id'>
  bracket_matches!: EntityTable<LocalBracketMatch, 'id'>
  tickets!: EntityTable<LocalEventTicket, 'id'>
  scan_logs!: EntityTable<LocalEventScanLog, 'id'>
  event_staff!: EntityTable<LocalEventStaff, 'id'>
  highlights!: EntityTable<LocalHighlight, 'id'>
  highlight_likes!: EntityTable<LocalHighlightLike, 'key'>
  highlight_comments!: EntityTable<LocalHighlightComment, 'id'>
  highlight_shares!: EntityTable<LocalHighlightShare, 'id'>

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
    // Event registration, co-organizer invites, payouts & preparation checklist.
    // Adds new stores only; every existing store and its rows are kept untouched.
    this.version(10).stores({
      events: 'id, host_user_id, status, event_date, updated_at, _dirty',
      event_registrations: 'id, event_id, user_id, [event_id+registration_number], payment_status, updated_at, _dirty',
      event_organizers: 'id, event_id, host_user_id, invitee_user_id, invitee_contact, invite_status, updated_at, _dirty',
      event_checklist_items: 'id, event_id, sort_order, updated_at, _dirty',
    })
    // 15-second Feed video posts. Local binary blobs live in their own store so
    // feed_posts rows stay small and sync payloads never carry the video bytes.
    this.version(11).stores({
      feed_video_blobs: 'post_id, uploaded, created_at',
    })
    // Bench Statman "Claim Your Stats" tokens & snapshots (migration 0015).
    this.version(12).stores({
      stat_claims: 'id, &token, game_id, player_id, created_by, claimed_by_user_id, updated_at, _dirty',
    })
    // Jan 2nd tournament-day modules: 16-team bracket, separate spectator/snack QR tickets,
    // offline scan logs, and event staff roles (migration 0017). Non-breaking additive stores only.
    this.version(13).stores({
      bracket_matches: 'id, event_id, round, match_index, [event_id+round+match_index], status, winner_team_id, linked_game_id, updated_at, _dirty',
      tickets: 'id, event_id, ticket_type, payload, gate_checked_in, snack_redeemed, user_id, updated_at, _dirty',
      scan_logs: 'id, event_id, ticket_id, mode, scanned_at, result',
      event_staff: 'id, event_id, host_user_id, staff_user_id, staff_contact, updated_at, _dirty',
    })
    // Structured competition rules: events.competition_rules is a non-indexed, local-only field,
    // so no store or index changes. Existing events simply have no rules.
    this.version(14).stores({})
    // Game verification: non-indexed, local-only fields. Existing games read as self-logged.
    this.version(15).stores({}).upgrade(async (tx) => {
      await tx.table('games').toCollection().modify((g: Record<string, unknown>) => {
        if (g.verification_status == null) g.verification_status = 'self_logged'
      })
    })
    // Scrimmage formats: non-indexed, local-only fields. Existing games read as 5v5 full court.
    this.version(16).stores({}).upgrade(async (tx) => {
      await tx.table('games').toCollection().modify((g: Record<string, unknown>) => {
        if (g.side_size == null) g.side_size = 5
        if (g.court_layout == null) g.court_layout = 'full'
      })
    })
    // Highlights local cache (migration 0022). Kept separate from sync_queue so missing remote tables never block general sync.
    this.version(17).stores({
      highlights: 'id, user_id, game_id, created_at',
      highlight_likes: 'key, highlight_id, user_id, created_at',
      highlight_comments: 'id, highlight_id, user_id, created_at',
      highlight_shares: 'id, highlight_id, user_id, created_at',
    })
    // Marketplace merch variants + local pickup passes (migration 0030).
    this.version(18).stores({
      marketplace_orders: 'id, reference, status, created_at',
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
  if (table === 'games' && op === 'upsert') {
    payload = { ...payload }
    delete payload.verification_status
    delete payload.verification_set_by
    delete payload.verification_set_by_name
    delete payload.verification_set_at
    delete payload.side_size
    delete payload.court_layout
  }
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
  // Block assigning a handle another account already uses. Keeping your own handle is allowed,
  // and existing duplicates are never renamed.
  if (profile.handle && await isHandleTaken(profile.handle, profile.id)) {
    throw new Error(HANDLE_TAKEN_MSG)
  }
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
    plan_code: _pc,
    pro_expires_at: _pea,
    organizer_status: _os,
    organizer_expires_at: _oea,
    organizer_event_credits: _oec,
    role: _role,
    weight_kg: _weight,
    state: _state,
    city: _city,
    home_court: _homeCourt,
    skill_level: _skill,
    goals: _goals,
    notifications_enabled: _notif,
    onboarding_completed_at: _onboardedAt,
    ...editable
  } = row
  void _role; void _weight; void _state; void _city; void _homeCourt
  void _skill; void _goals; void _notif; void _onboardedAt
  void _d; void _pt; void _ss; void _pcc; void _psc; void _sua
  void _pc; void _pea; void _os; void _oea; void _oec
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
export async function createGameLocal(input: { created_by: string; team_id?: string | null; title?: string | null; court_name?: string | null; status?: GameStatus; target_score?: number; period_format?: Game['period_format']; team_foul_limit?: number; home_label?: string | null; away_label?: string | null; period_mode?: Game['period_mode']; period_duration_seconds?: number | null; is_competition?: boolean; venue_name?: string | null; venue_address?: string | null; venue_lat?: number | null; venue_lng?: number | null; scheduled_start_at?: string | null; arrival_buffer_mins?: number | null; traffic_level?: Game['traffic_level']; side_size?: number | null; court_layout?: 'half' | 'full' | null }) {
  const ts = nowIso()
  const game: LocalGame = {
    id: newId(), created_by: input.created_by, team_id: input.team_id ?? null,
    title: input.title?.trim() || null, court_name: input.court_name?.trim() || null,
    played_at: ts, status: input.status ?? 'live', home_score: 0, away_score: 0,
    verification_status: 'self_logged',
    side_size: gameSideSize({ side_size: input.side_size }),
    court_layout: input.court_layout === 'half' || input.court_layout === 'full' ? input.court_layout : DEFAULT_COURT_LAYOUT,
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
    [db.profiles, db.teams, db.team_members, db.team_invites, db.games, db.game_players, db.game_events, db.feedback_entries, db.feed_posts, db.feed_video_blobs, db.marketplace_listings, db.competition_checkins, db.user_follows, db.competition_alerts, db.sync_queue, db.sync_meta],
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
        db.feed_video_blobs.clear(),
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
  const game = await db.games.get(gameId)
  return players.filter((p) => p.side === side && isOnCourt(p)).length < gameSideSize(game)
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
    const onCourt = targetOnCourt < gameSideSize(game)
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
  video?: {
    blob: Blob
    mime?: string
    poster_data_url?: string | null
    duration_sec: number
  } | null
}): Promise<LocalFeedPost> {
  const body = input.body.trim().slice(0, FEED_POST_MAX_LENGTH)
  const video = input.video ?? null
  if (!body && !video) throw new Error('Post is empty')
  if (video) {
    const d = video.duration_sec
    if (!Number.isFinite(d) || d <= 0 || d > 15.5) throw new Error('Clips must be 15 seconds or shorter.')
  }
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
    video_url: null,
    video_poster_url: video?.poster_data_url ?? null,
    video_duration_sec: video ? Math.round(video.duration_sec * 10) / 10 : null,
    deleted_at: null,
    created_at: ts,
    updated_at: ts,
    _dirty: 1,
  }
  await db.transaction('rw', db.feed_posts, db.feed_video_blobs, db.sync_queue, async () => {
    await db.feed_posts.add(row)
    if (video) {
      await db.feed_video_blobs.put({
        post_id: row.id,
        blob: video.blob,
        mime: video.mime || video.blob.type || 'video/mp4',
        poster_data_url: video.poster_data_url ?? null,
        duration_sec: row.video_duration_sec ?? video.duration_sec,
        uploaded: 0,
        created_at: ts,
      })
    }
    await enqueue('feed_posts', 'upsert', row.id, feedPostSyncPayload(row))
  })
  return row
}

/** Sync payload for a feed post. Local-only blob URLs are never sent. */
export function feedPostSyncPayload(row: LocalFeedPost): Record<string, unknown> {
  const payload = stripLocal(row)
  const url = payload.video_url
  if (typeof url === 'string' && url.startsWith('blob:')) payload.video_url = null
  return payload
}

const objectUrls = new Map<string, string>()

/** Stable object URL for a locally stored Feed video. Revoked when the blob is deleted. */
export async function getFeedVideoObjectUrl(postId: string): Promise<string | null> {
  const cached = objectUrls.get(postId)
  if (cached) return cached
  const rec = await db.feed_video_blobs.get(postId)
  if (!rec) return null
  const url = URL.createObjectURL(rec.blob)
  objectUrls.set(postId, url)
  return url
}

export function revokeFeedVideoObjectUrl(postId: string) {
  const url = objectUrls.get(postId)
  if (!url) return
  URL.revokeObjectURL(url)
  objectUrls.delete(postId)
}

export async function getFeedVideoBlob(postId: string): Promise<FeedVideoBlob | undefined> {
  return db.feed_video_blobs.get(postId)
}

/** Remove the local video bytes for a post and revoke its object URL. */
export async function deleteFeedVideoBlob(postId: string): Promise<void> {
  revokeFeedVideoObjectUrl(postId)
  await db.feed_video_blobs.delete(postId)
}

/** Soft-delete one of your own posts locally and queue the change for sync. */
export async function deleteFeedPostLocal(postId: string, actorId: string): Promise<boolean> {
  let ok = false
  await db.transaction('rw', db.feed_posts, db.feed_video_blobs, db.sync_queue, async () => {
    const post = await db.feed_posts.get(postId)
    if (!post || post.author_id !== actorId) return
    const ts = nowIso()
    const next: LocalFeedPost = { ...post, deleted_at: ts, updated_at: ts, _dirty: 1 }
    await db.feed_posts.put(next)
    await db.feed_video_blobs.delete(postId)
    revokeFeedVideoObjectUrl(postId)
    await enqueue('feed_posts', 'upsert', postId, feedPostSyncPayload(next))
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
  catalog_category?: MarketplaceCatalogCategory | null
  fulfillment_mode?: MarketplaceFulfillmentMode | null
  variants?: MarketplaceVariant[] | null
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
  const catalogCategoryRaw = input.catalog_category !== undefined ? input.catalog_category : (base?.catalog_category ?? null)
  if (catalogCategoryRaw !== null && catalogCategoryRaw !== undefined && !isMarketplaceCatalogCategory(catalogCategoryRaw)) {
    throw new Error('Pick a valid browse category.')
  }
  const catalogCategory = catalogCategoryRaw ?? null
  const fulfillmentRaw = input.fulfillment_mode !== undefined ? input.fulfillment_mode : (base?.fulfillment_mode ?? 'instant_pickup')
  const fulfillmentMode: MarketplaceFulfillmentMode = isFulfillmentMode(fulfillmentRaw) ? fulfillmentRaw : 'instant_pickup'
  const rawVariants = input.variants !== undefined ? input.variants : (base?.variants ?? [])
  const variants = normalizeMarketplaceVariants(rawVariants)
  for (const v of variants) {
    if (v.stock < 0 || v.stock > MAX_LISTING_QUANTITY) throw new Error('Variant stock must be a whole number.')
  }
  const variantTotal = variants.reduce((sum, v) => sum + v.stock, 0)
  const rawQty = variants.length > 0 ? variantTotal : (input.quantity !== undefined ? input.quantity : base ? listingQuantity(base) : 1)
  const quantity = Math.floor(Number(rawQty))
  if (!Number.isFinite(quantity) || quantity < 0 || quantity > MAX_LISTING_QUANTITY) throw new Error('Enter a whole-number quantity.')
  // A new active listing needs at least 1 in stock; edits may set 0 (sold out).
  if (!base && quantity < 1) throw new Error('Quantity must be at least 1.')
  return {
    quantity, title, price_ngn: price, category, group, condition, location,
    whatsapp_phone: phone.slice(0, 32), photos, description,
    catalog_category: catalogCategory,
    fulfillment_mode: fulfillmentMode,
    variants,
  }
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

/** Seller adjusts one variant's remaining stock on game day (0 marks the variant sold out). */
export async function setListingVariantStockLocal(
  id: string,
  variantId: string,
  stock: number,
  actorId: string,
): Promise<LocalMarketplaceListing | null> {
  const q = Math.floor(Number(stock))
  if (!Number.isFinite(q) || q < 0 || q > MAX_LISTING_QUANTITY) return null
  const existing = await db.marketplace_listings.get(id)
  if (!existing || existing.deleted_at || !(await ownsListing(existing, actorId))) return null
  let result: LocalMarketplaceListing | null = null
  await db.transaction('rw', db.marketplace_listings, db.sync_queue, async () => {
    const row = await db.marketplace_listings.get(id)
    if (!row) return
    const variants = normalizeMarketplaceVariants(row.variants).map((v) => (v.id === variantId ? { ...v, stock: q } : v))
    if (!variants.some((v) => v.id === variantId)) return
    const total = variants.reduce((sum, v) => sum + v.stock, 0)
    const next: LocalMarketplaceListing = {
      ...row,
      variants,
      quantity: total,
      status: total === 0 ? 'sold' : 'active',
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

/** Toggle one variant sold out (stock 0) / restocked (stock 1). */
export async function toggleListingVariantSoldOutLocal(
  id: string,
  variantId: string,
  actorId: string,
): Promise<LocalMarketplaceListing | null> {
  const row = await db.marketplace_listings.get(id)
  if (!row) return null
  const variant = normalizeMarketplaceVariants(row.variants).find((v) => v.id === variantId)
  if (!variant) return null
  return setListingVariantStockLocal(id, variantId, variant.stock > 0 ? 0 : 1, actorId)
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

// ---------------------------------------------------------------------------
// Events, Player Registration, Co-Organizer Invites & Payouts (v10)
// ---------------------------------------------------------------------------

/**
 * Cloud payload for an event: competition_rules stays local (no public.events column yet).
 * Syncs banner_url when it is a public Storage URL or an explicit null removal,
 * while keeping compressed local data: URLs device-only.
 */
export function eventSyncPayload(event: LocalEvent): Record<string, unknown> {
  const { competition_rules: _rules, ...rest } = stripLocal(event)
  void _rules
  if (typeof rest.banner_url === 'string' && rest.banner_url.startsWith('data:')) {
    delete rest.banner_url
  } else if (rest.banner_url === undefined) {
    delete rest.banner_url
  }
  return rest
}

function sanitizeTicketPriceNgn(raw: number | null | undefined, fallback: number): number {
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback
}

function sanitizeTicketCap(raw: number | null | undefined, fallback: number): number {
  const n = Number(raw)
  return Number.isFinite(n) ? Math.min(100000, Math.max(0, Math.round(n))) : fallback
}

export async function createEventLocal(input: {
  host_user_id: string
  host_name?: string | null
  title: string
  court_name: string
  event_date: string
  registration_fee_ngn: number
  max_players: number
  jersey_notes?: string | null
  bank_account_info?: string | null
  competition_rules?: CompetitionRules | null
  banner_url?: string | null
  ticket_cap_reg?: number
  ticket_cap_vip?: number
  ticket_cap_snack?: number
  ticket_price_reg_ngn?: number
  ticket_price_vip_ngn?: number
  ticket_price_snack_ngn?: number
  ticket_benefit_reg?: string | null
  ticket_benefit_vip?: string | null
  ticket_benefit_snack?: string | null
  max_tickets_per_order?: number
}): Promise<LocalEvent> {
  const title = input.title.trim().slice(0, EVENT_TITLE_MAX)
  if (!title) throw new Error('Event title is required.')
  const court = input.court_name.trim().slice(0, EVENT_COURT_MAX)
  if (!court) throw new Error('Court or venue name is required.')
  const fee = Math.max(0, Math.round(Number.isFinite(input.registration_fee_ngn) ? input.registration_fee_ngn : 0))
  const maxPlayers = Math.max(2, Math.min(500, Math.round(Number.isFinite(input.max_players) ? input.max_players : 24)))
  const eventDate = input.event_date.trim() || nowIso()
  const ts = nowIso()
  const event: LocalEvent = {
    id: newId(),
    host_user_id: input.host_user_id,
    host_name: input.host_name?.trim().slice(0, 100) || null,
    title,
    event_code: buildEventCode(title, eventDate),
    court_name: court,
    event_date: eventDate,
    registration_fee_ngn: fee,
    max_players: maxPlayers,
    jersey_notes: input.jersey_notes?.trim().slice(0, EVENT_NOTES_MAX) || null,
    bank_account_info: input.bank_account_info?.trim().slice(0, EVENT_NOTES_MAX) || null,
    status: 'open',
    deleted_at: null,
    ticket_cap_reg: sanitizeTicketCap(input.ticket_cap_reg, 100),
    ticket_cap_vip: sanitizeTicketCap(input.ticket_cap_vip, 50),
    ticket_cap_snack: sanitizeTicketCap(input.ticket_cap_snack, 100),
    ticket_price_reg_ngn: sanitizeTicketPriceNgn(input.ticket_price_reg_ngn, 1000),
    ticket_price_vip_ngn: sanitizeTicketPriceNgn(input.ticket_price_vip_ngn, 2500),
    ticket_price_snack_ngn: sanitizeTicketPriceNgn(input.ticket_price_snack_ngn, 2000),
    ticket_benefit_reg: input.ticket_benefit_reg?.trim() || 'General admission and gate entry.',
    ticket_benefit_vip: input.ticket_benefit_vip?.trim() || 'Front-row seat and priority gate entry.',
    ticket_benefit_snack: input.ticket_benefit_snack?.trim() || 'One court-side fuel pack (snack + drink).',
    max_tickets_per_order: Math.max(1, Math.min(MAX_TICKETS_PER_TIER_PER_ORDER, Math.round(Number(input.max_tickets_per_order) || MAX_TICKETS_PER_TIER_PER_ORDER))),
    prize_percent: resolvePrizePercent(input.competition_rules?.prize_percent),
    roster_min_players: rosterBoundsFromRules(input.competition_rules).min,
    roster_max_players: rosterBoundsFromRules(input.competition_rules).max,
    archived_at: null,
    created_at: ts,
    updated_at: ts,
    ...(input.competition_rules ? { competition_rules: input.competition_rules } : {}),
    ...(input.banner_url ? { banner_url: input.banner_url } : {}),
    _dirty: 1,
  }
  const defaults: LocalEventChecklistItem[] = DEFAULT_CHECKLIST_ITEMS.map((item, idx) => ({
    id: newId(),
    event_id: event.id,
    label: item.label,
    budget_ngn: item.budget_ngn,
    completed: false,
    sort_order: idx,
    deleted_at: null,
    created_at: ts,
    updated_at: ts,
    _dirty: 1,
  }))
  await db.transaction('rw', db.events, db.event_checklist_items, db.sync_queue, async () => {
    await db.events.put(event)
    await enqueue('events', 'upsert', event.id, eventSyncPayload(event))
    for (const c of defaults) {
      await db.event_checklist_items.put(c)
      await enqueue('event_checklist_items', 'upsert', c.id, stripLocal(c))
    }
  })
  return event
}

export async function updateEventLocal(
  eventId: string,
  patch: Partial<Pick<GoodstatEvent, 'title' | 'court_name' | 'event_date' | 'registration_fee_ngn' | 'max_players' | 'jersey_notes' | 'bank_account_info' | 'status' | 'banner_url' | 'competition_rules' | 'archived_at' | 'ticket_cap_reg' | 'ticket_cap_vip' | 'ticket_cap_snack' | 'ticket_price_reg_ngn' | 'ticket_price_vip_ngn' | 'ticket_price_snack_ngn' | 'ticket_benefit_reg' | 'ticket_benefit_vip' | 'ticket_benefit_snack' | 'max_tickets_per_order' | 'prize_percent' | 'roster_min_players' | 'roster_max_players'>>,
): Promise<LocalEvent | null> {
  let updated: LocalEvent | null = null
  const ts = nowIso()
  await db.transaction('rw', db.events, db.sync_queue, async () => {
    const existing = await db.events.get(eventId)
    if (!existing || existing.deleted_at) return
    const next: LocalEvent = {
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title.trim().slice(0, EVENT_TITLE_MAX) || existing.title } : {}),
      ...(patch.court_name !== undefined ? { court_name: patch.court_name.trim().slice(0, EVENT_COURT_MAX) || existing.court_name } : {}),
      ...(patch.event_date !== undefined ? { event_date: patch.event_date } : {}),
      ...(patch.registration_fee_ngn !== undefined ? { registration_fee_ngn: patch.registration_fee_ngn == null ? null : Math.max(0, Math.round(patch.registration_fee_ngn)) } : {}),
      ...(patch.max_players !== undefined ? { max_players: Math.max(2, Math.min(500, Math.round(patch.max_players))) } : {}),
      ...(patch.jersey_notes !== undefined ? { jersey_notes: patch.jersey_notes?.trim().slice(0, EVENT_NOTES_MAX) || null } : {}),
      ...(patch.bank_account_info !== undefined ? { bank_account_info: patch.bank_account_info?.trim().slice(0, EVENT_NOTES_MAX) || null } : {}),
      ...(patch.status !== undefined ? { status: patch.status as EventStatus } : {}),
      ...(patch.banner_url !== undefined ? { banner_url: patch.banner_url || null } : {}),
      ...(patch.competition_rules !== undefined ? {
        competition_rules: patch.competition_rules,
        prize_percent: resolvePrizePercent(patch.competition_rules?.prize_percent),
        roster_min_players: rosterBoundsFromRules(patch.competition_rules).min,
        roster_max_players: rosterBoundsFromRules(patch.competition_rules).max,
      } : {}),
      ...(patch.prize_percent !== undefined ? { prize_percent: resolvePrizePercent(patch.prize_percent) } : {}),
      ...(patch.archived_at !== undefined ? { archived_at: patch.archived_at } : {}),
      ...(patch.ticket_cap_reg !== undefined ? { ticket_cap_reg: sanitizeTicketCap(patch.ticket_cap_reg, existing.ticket_cap_reg ?? 100) } : {}),
      ...(patch.ticket_cap_vip !== undefined ? { ticket_cap_vip: sanitizeTicketCap(patch.ticket_cap_vip, existing.ticket_cap_vip ?? 50) } : {}),
      ...(patch.ticket_cap_snack !== undefined ? { ticket_cap_snack: sanitizeTicketCap(patch.ticket_cap_snack, existing.ticket_cap_snack ?? 100) } : {}),
      ...(patch.ticket_price_reg_ngn !== undefined ? { ticket_price_reg_ngn: sanitizeTicketPriceNgn(patch.ticket_price_reg_ngn, existing.ticket_price_reg_ngn ?? 1000) } : {}),
      ...(patch.ticket_price_vip_ngn !== undefined ? { ticket_price_vip_ngn: sanitizeTicketPriceNgn(patch.ticket_price_vip_ngn, existing.ticket_price_vip_ngn ?? 2500) } : {}),
      ...(patch.ticket_price_snack_ngn !== undefined ? { ticket_price_snack_ngn: sanitizeTicketPriceNgn(patch.ticket_price_snack_ngn, existing.ticket_price_snack_ngn ?? 2000) } : {}),
      ...(patch.ticket_benefit_reg !== undefined ? { ticket_benefit_reg: patch.ticket_benefit_reg?.trim() || null } : {}),
      ...(patch.ticket_benefit_vip !== undefined ? { ticket_benefit_vip: patch.ticket_benefit_vip?.trim() || null } : {}),
      ...(patch.ticket_benefit_snack !== undefined ? { ticket_benefit_snack: patch.ticket_benefit_snack?.trim() || null } : {}),
      ...(patch.max_tickets_per_order !== undefined ? { max_tickets_per_order: Math.max(1, Math.min(MAX_TICKETS_PER_TIER_PER_ORDER, Math.round(Number(patch.max_tickets_per_order ?? MAX_TICKETS_PER_TIER_PER_ORDER)))) } : {}),
      updated_at: ts,
      _dirty: 1,
    }
    await db.events.put(next)
    await enqueue('events', 'upsert', next.id, eventSyncPayload(next))
    updated = next
  })
  return updated
}

/**
 * Archives a paid/completed event to read-only Event History on this device and queues
 * the server `archive_event` RPC (host or accepted co-organizer).
 */
export async function archiveEventLocal(eventId: string): Promise<LocalEvent | null> {
  let updated: LocalEvent | null = null
  const ts = nowIso()
  await db.transaction('rw', db.events, db.sync_queue, async () => {
    const existing = await db.events.get(eventId)
    if (!existing || existing.deleted_at) return
    if (existing.status === 'completed' || existing.archived_at) {
      updated = existing
      return
    }
    const shouldUpsert = existing._dirty === 1
    const next: LocalEvent = {
      ...existing,
      status: 'completed',
      archived_at: ts,
      updated_at: ts,
      _dirty: shouldUpsert ? 1 : 0,
    }
    await db.events.put(next)
    if (shouldUpsert) await enqueue('events', 'upsert', next.id, eventSyncPayload(next))
    await enqueue('events', 'rpc', next.id, { fn: 'archive_event', args: { p_event_id: next.id } })
    updated = next
  })
  return updated
}

/**
 * Hard-deletes an empty draft/unstarted event locally and queues the Supabase DELETE
 * (child rows cascade server-side). Refuses when the event has paid registrations,
 * issued tickets, or started/completed games, or is already archived.
 */
export async function deleteEventLocal(eventId: string): Promise<void> {
  const existing = await db.events.get(eventId)
  if (!existing || existing.deleted_at) return
  if (existing.status === 'completed' || existing.archived_at) {
    throw new Error('Archived events cannot be deleted.')
  }
  const [regs, tickets, matches] = await Promise.all([
    db.event_registrations.where('event_id').equals(eventId).toArray(),
    db.tickets.where('event_id').equals(eventId).toArray(),
    db.bracket_matches.where('event_id').equals(eventId).toArray(),
  ])
  const paidRegs = regs.filter((r) => !r.deleted_at && r.payment_status === 'paid' && r.payment_method !== 'free').length
  const issuedTickets = tickets.filter((t) => !t.deleted_at).length
  const loggedGames = matches.filter((m) => !m.deleted_at && (m.linked_game_id !== null || m.status !== 'scheduled')).length
  if (paidRegs > 0 || issuedTickets > 0 || loggedGames > 0) {
    throw new Error('event_has_paid_or_logged_records')
  }

  const ts = nowIso()
  await db.transaction(
    'rw',
    [db.events, db.event_registrations, db.event_organizers, db.event_checklist_items, db.bracket_matches, db.tickets, db.scan_logs, db.event_staff, db.sync_queue],
    async () => {
      const organizers = await db.event_organizers.where('event_id').equals(eventId).toArray()
      const checklist = await db.event_checklist_items.where('event_id').equals(eventId).toArray()
      const scanLogs = await db.scan_logs.where('event_id').equals(eventId).toArray()
      const staff = await db.event_staff.where('event_id').equals(eventId).toArray()

      const idsByTable: Record<string, Set<string>> = {
        events: new Set([eventId]),
        event_registrations: new Set(regs.map((r) => r.id)),
        event_organizers: new Set(organizers.map((o) => o.id)),
        event_checklist_items: new Set(checklist.map((c) => c.id)),
        bracket_matches: new Set(matches.map((m) => m.id)),
        tickets: new Set(tickets.map((t) => t.id)),
        scan_logs: new Set(scanLogs.map((l) => l.id)),
        event_staff: new Set(staff.map((s) => s.id)),
      }
      await db.sync_queue.filter((q) => Boolean(idsByTable[q.table]?.has(q.record_id))).delete()

      await db.event_registrations.where('event_id').equals(eventId).delete()
      await db.event_organizers.where('event_id').equals(eventId).delete()
      await db.event_checklist_items.where('event_id').equals(eventId).delete()
      await db.bracket_matches.where('event_id').equals(eventId).delete()
      await db.tickets.where('event_id').equals(eventId).delete()
      await db.scan_logs.where('event_id').equals(eventId).delete()
      await db.event_staff.where('event_id').equals(eventId).delete()
      await db.events.delete(eventId)
      await enqueue('events', 'delete', eventId, { id: eventId, deleted_at: ts })
    },
  )
}

export async function registerForEventLocal(input: {
  event_id: string
  user_id: string | null
  player_name: string
  phone?: string | null
  jersey_size: JerseySize
  preferred_position: 1 | 2 | 3 | 4 | 5
}): Promise<LocalEventRegistration> {
  const playerName = input.player_name.trim().slice(0, 80)
  if (!playerName) throw new Error('Player name is required.')
  const ts = nowIso()
  let created!: LocalEventRegistration
  await db.transaction('rw', db.events, db.event_registrations, db.sync_queue, async () => {
    const ev = await db.events.get(input.event_id)
    if (!ev || ev.deleted_at) throw new Error('Event not found.')
    if (ev.status !== 'open') throw new Error('Registration is closed for this event.')
    const allRegs = await db.event_registrations.where('event_id').equals(ev.id).toArray()
    const activeRegs = allRegs.filter((r) => !r.deleted_at && r.payment_status !== 'refunded')
    if (input.user_id) {
      const dup = activeRegs.find((r) => r.user_id === input.user_id)
      if (dup) throw new Error('You are already registered (' + dup.registration_number + ').')
    }
    if (activeRegs.length >= ev.max_players) {
      throw new Error('This event has reached its max capacity of ' + ev.max_players + ' players.')
    }
    const id = newId()
    const regNumber = generateRegistrationNumber(
      ev.event_code,
      allRegs.map((r) => r.registration_number),
      id,
    )
    const isFree = ev.registration_fee_ngn === 0
    const row: LocalEventRegistration = {
      id,
      event_id: ev.id,
      user_id: input.user_id,
      player_name: playerName,
      phone: input.phone?.trim().slice(0, 32) || null,
      jersey_size: input.jersey_size,
      preferred_position: input.preferred_position,
      registration_number: regNumber,
      payment_status: isFree ? 'paid' : 'pending',
      amount_ngn: Math.max(0, Math.round(ev.registration_fee_ngn ?? 0)),
      payment_method: isFree ? 'free' : 'manual',
      payment_reference: null,
      paid_at: isFree ? ts : null,
      deleted_at: null,
      created_at: ts,
      updated_at: ts,
      _dirty: 1,
    }
    await db.event_registrations.put(row)
    await enqueue('event_registrations', 'upsert', row.id, stripLocal(row))
    created = row
  })
  return created
}

export async function updateRegistrationPaymentLocal(input: {
  registration_id: string
  payment_status: RegistrationPaymentStatus
  payment_reference?: string | null
  payment_method?: 'manual' | 'paystack' | 'free'
  /** Required for host-controlled paid/refunded flips (audited). */
  actorUserId?: string | null
  actorEmail?: string | null
  actorHandle?: string | null
  auditNote?: string | null
  /** Internal: allow Paystack-verified webhook path without host check. */
  _paystackVerified?: boolean
}): Promise<LocalEventRegistration | null> {
  let updated: LocalEventRegistration | null = null
  const ts = nowIso()
  const existingProbe = await db.event_registrations.get(input.registration_id)
  if (!existingProbe || existingProbe.deleted_at) return null

  // Non-host clients cannot arbitrarily flip payment_status to paid/refunded.
  // Only host/accepted-organizer (manual override) or verified Paystack webhook path.
  if (input.payment_status === 'paid' || input.payment_status === 'refunded') {
    if (!input._paystackVerified) {
      await assertEventHostOrAcceptedOrganizer(existingProbe.event_id, {
        userId: input.actorUserId ?? null,
        email: input.actorEmail,
        handle: input.actorHandle,
      })
    }
  }

  await db.transaction('rw', db.event_registrations, db.scan_logs, db.sync_queue, async () => {
    const existing = await db.event_registrations.get(input.registration_id)
    if (!existing || existing.deleted_at) return
    const next: LocalEventRegistration = {
      ...existing,
      payment_status: input.payment_status,
      payment_method: input.payment_method ?? existing.payment_method,
      payment_reference: input.payment_reference !== undefined
        ? (input.payment_reference?.trim().slice(0, 80) || null)
        : existing.payment_reference,
      paid_at: input.payment_status === 'paid' ? (existing.paid_at ?? ts) : null,
      updated_at: ts,
      _dirty: 1,
    }
    await db.event_registrations.put(next)
    await enqueue('event_registrations', 'upsert', next.id, stripLocal(next))
    updated = next

    // Audit host manual payment confirmation / refund into scan_logs.
    if (!input._paystackVerified && (input.payment_status === 'paid' || input.payment_status === 'refunded')) {
      const audit: LocalEventScanLog = {
        id: newId(),
        event_id: existing.event_id,
        ticket_id: null,
        scanned_code: 'AUDIT|REG_PAYMENT|' + existing.id + '|' + input.payment_status + '|' + (input.auditNote ?? ''),
        mode: 'gate',
        result: 'valid',
        attendee_name: existing.player_name,
        ticket_type: 'TEAM',
        scanner_user_id: input.actorUserId ?? null,
        scanned_at: ts,
        created_at: ts,
        updated_at: ts,
        _dirty: 1,
      }
      await db.scan_logs.put(audit)
      await enqueue('scan_logs', 'upsert', audit.id, stripLocal(audit))
    }
  })
  return updated
}

export async function inviteEventOrganizerLocal(input: {
  event_id: string
  host_user_id: string
  invitee_name: string
  invitee_contact: string
  invitee_user_id?: string | null
  role: string
  agreed_payout_ngn: number
}): Promise<LocalEventOrganizer> {
  const name = input.invitee_name.trim().slice(0, 80)
  const contact = normalizeContact(input.invitee_contact)
  const role = input.role.trim().slice(0, ORGANIZER_ROLE_MAX)
  if (!name) throw new Error('Co-organizer name is required.')
  if (!contact) throw new Error('Email or @handle is required.')
  if (!role) throw new Error('Role is required.')
  const payout = Math.max(0, Math.round(Number.isFinite(input.agreed_payout_ngn) ? input.agreed_payout_ngn : 0))
  const ts = nowIso()
  let saved!: LocalEventOrganizer
  await db.transaction('rw', db.event_organizers, db.sync_queue, async () => {
    const existing = (await db.event_organizers.where('event_id').equals(input.event_id).toArray())
      .find((o) => !o.deleted_at && normalizeContact(o.invitee_contact) === contact)
    if (existing) throw new Error('This organizer has already been invited to this event.')
    const row: LocalEventOrganizer = {
      id: newId(),
      event_id: input.event_id,
      host_user_id: input.host_user_id,
      invitee_user_id: input.invitee_user_id ?? null,
      invitee_name: name,
      invitee_contact: contact,
      role,
      invite_status: 'pending',
      decline_note: null,
      responded_at: null,
      agreed_payout_ngn: payout,
      payout_status: 'unpaid',
      payout_method: 'manual',
      payout_reference: null,
      bank_name: null,
      bank_account_number: null,
      bank_account_name: null,
      paid_at: null,
      deleted_at: null,
      created_at: ts,
      updated_at: ts,
      _dirty: 1,
    }
    await db.event_organizers.put(row)
    await enqueue('event_organizers', 'upsert', row.id, stripLocal(row))
    saved = row
  })
  return saved
}

export async function respondToOrganizerInviteLocal(input: {
  organizer_id: string
  invite_status: Extract<OrganizerInviteStatus, 'accepted' | 'declined'>
  responder_user_id?: string | null
  decline_note?: string | null
}): Promise<LocalEventOrganizer | null> {
  let updated: LocalEventOrganizer | null = null
  const ts = nowIso()
  await db.transaction('rw', db.event_organizers, db.sync_queue, async () => {
    const existing = await db.event_organizers.get(input.organizer_id)
    if (!existing || existing.deleted_at) return
    const next: LocalEventOrganizer = {
      ...existing,
      invite_status: input.invite_status,
      invitee_user_id: existing.invitee_user_id ?? input.responder_user_id ?? null,
      decline_note: input.invite_status === 'declined' ? (input.decline_note?.trim().slice(0, 200) || null) : null,
      responded_at: ts,
      updated_at: ts,
      _dirty: 1,
    }
    await db.event_organizers.put(next)
    await enqueue('event_organizers', 'upsert', next.id, stripLocal(next))
    updated = next
  })
  return updated
}

export async function removeEventOrganizerLocal(organizerId: string): Promise<void> {
  const ts = nowIso()
  await db.transaction('rw', db.event_organizers, db.sync_queue, async () => {
    const existing = await db.event_organizers.get(organizerId)
    if (!existing || existing.deleted_at) return
    const next: LocalEventOrganizer = { ...existing, deleted_at: ts, updated_at: ts, _dirty: 1 }
    await db.event_organizers.put(next)
    await enqueue('event_organizers', 'upsert', next.id, stripLocal(next))
  })
}

export async function updateOrganizerBankDetailsLocal(input: {
  organizer_id: string
  bank_name: string
  bank_account_number: string
  bank_account_name: string
}): Promise<LocalEventOrganizer | null> {
  let updated: LocalEventOrganizer | null = null
  const ts = nowIso()
  await db.transaction('rw', db.event_organizers, db.sync_queue, async () => {
    const existing = await db.event_organizers.get(input.organizer_id)
    if (!existing || existing.deleted_at) return
    const next: LocalEventOrganizer = {
      ...existing,
      bank_name: input.bank_name.trim().slice(0, 80) || null,
      bank_account_number: input.bank_account_number.trim().slice(0, 24) || null,
      bank_account_name: input.bank_account_name.trim().slice(0, 100) || null,
      updated_at: ts,
      _dirty: 1,
    }
    await db.event_organizers.put(next)
    await enqueue('event_organizers', 'upsert', next.id, stripLocal(next))
    updated = next
  })
  return updated
}

export async function recordOrganizerPayoutLocal(input: {
  organizer_id: string
  payout_status: OrganizerPayoutStatus
  payout_method?: OrganizerPayoutMethod
  payout_reference?: string | null
}): Promise<LocalEventOrganizer | null> {
  let updated: LocalEventOrganizer | null = null
  const ts = nowIso()
  await db.transaction('rw', db.event_organizers, db.sync_queue, async () => {
    const existing = await db.event_organizers.get(input.organizer_id)
    if (!existing || existing.deleted_at) return
    if (existing.invite_status !== 'accepted' && input.payout_status === 'paid') {
      throw new Error('Only accepted co-organizers can be marked paid.')
    }
    const next: LocalEventOrganizer = {
      ...existing,
      payout_status: input.payout_status,
      payout_method: input.payout_method ?? existing.payout_method,
      payout_reference: input.payout_reference !== undefined
        ? (input.payout_reference?.trim().slice(0, 80) || null)
        : existing.payout_reference,
      paid_at: input.payout_status === 'paid' ? (existing.paid_at ?? ts) : null,
      updated_at: ts,
      _dirty: 1,
    }
    await db.event_organizers.put(next)
    await enqueue('event_organizers', 'upsert', next.id, stripLocal(next))
    updated = next
  })
  return updated
}

export async function toggleChecklistItemLocal(itemId: string): Promise<LocalEventChecklistItem | null> {
  let updated: LocalEventChecklistItem | null = null
  const ts = nowIso()
  await db.transaction('rw', db.event_checklist_items, db.sync_queue, async () => {
    const existing = await db.event_checklist_items.get(itemId)
    if (!existing || existing.deleted_at) return
    const next: LocalEventChecklistItem = {
      ...existing,
      completed: !existing.completed,
      updated_at: ts,
      _dirty: 1,
    }
    await db.event_checklist_items.put(next)
    await enqueue('event_checklist_items', 'upsert', next.id, stripLocal(next))
    updated = next
  })
  return updated
}

export async function updateChecklistItemBudgetLocal(itemId: string, budgetNgn: number): Promise<LocalEventChecklistItem | null> {
  let updated: LocalEventChecklistItem | null = null
  const ts = nowIso()
  await db.transaction('rw', db.event_checklist_items, db.sync_queue, async () => {
    const existing = await db.event_checklist_items.get(itemId)
    if (!existing || existing.deleted_at) return
    const next: LocalEventChecklistItem = {
      ...existing,
      budget_ngn: Math.max(0, Math.round(Number.isFinite(budgetNgn) ? budgetNgn : 0)),
      updated_at: ts,
      _dirty: 1,
    }
    await db.event_checklist_items.put(next)
    await enqueue('event_checklist_items', 'upsert', next.id, stripLocal(next))
    updated = next
  })
  return updated
}

export async function addChecklistItemLocal(input: {
  event_id: string
  label: string
  budget_ngn?: number
}): Promise<LocalEventChecklistItem> {
  const label = input.label.trim().slice(0, 100)
  if (!label) throw new Error('Checklist item label is required.')
  const ts = nowIso()
  let saved!: LocalEventChecklistItem
  await db.transaction('rw', db.event_checklist_items, db.sync_queue, async () => {
    const existing = await db.event_checklist_items.where('event_id').equals(input.event_id).toArray()
    const nextOrder = existing.reduce((m, c) => Math.max(m, c.sort_order), -1) + 1
    const row: LocalEventChecklistItem = {
      id: newId(),
      event_id: input.event_id,
      label,
      budget_ngn: Math.max(0, Math.round(Number.isFinite(input.budget_ngn ?? 0) ? (input.budget_ngn ?? 0) : 0)),
      completed: false,
      sort_order: nextOrder,
      deleted_at: null,
      created_at: ts,
      updated_at: ts,
      _dirty: 1,
    }
    await db.event_checklist_items.put(row)
    await enqueue('event_checklist_items', 'upsert', row.id, stripLocal(row))
    saved = row
  })
  return saved
}

export async function saveStatClaimLocal(input: {
  token: string
  game_id: string
  player_id: string
  player_name: string
  court_name: string | null
  game_title: string | null
  game_date: string
  stats_snapshot: StatClaimSnapshot
  created_by: string
}): Promise<LocalStatClaim> {
  const ts = nowIso()
  let saved!: LocalStatClaim
  await db.transaction('rw', db.stat_claims, db.sync_queue, async () => {
    const existing = await db.stat_claims
      .where('game_id').equals(input.game_id)
      .filter((c) => c.player_id === input.player_id && c.claimed_by_user_id === null)
      .first()
    if (existing) {
      const next: LocalStatClaim = {
        ...existing,
        player_name: input.player_name.trim() || existing.player_name,
        court_name: input.court_name,
        game_title: input.game_title,
        game_date: input.game_date,
        stats_snapshot: input.stats_snapshot,
        updated_at: ts,
        _dirty: 1,
      }
      await db.stat_claims.put(next)
      await enqueue('stat_claims', 'upsert', next.id, stripLocal(next))
      saved = next
      return
    }
    const row: LocalStatClaim = {
      id: newId(),
      token: input.token,
      game_id: input.game_id,
      player_id: input.player_id,
      player_name: input.player_name.trim() || 'Player',
      court_name: input.court_name,
      game_title: input.game_title,
      game_date: input.game_date,
      stats_snapshot: input.stats_snapshot,
      created_by: input.created_by,
      claimed_by_user_id: null,
      claimed_player_id: null,
      claimed_at: null,
      created_at: ts,
      updated_at: ts,
      _dirty: 1,
    }
    await db.stat_claims.put(row)
    await enqueue('stat_claims', 'upsert', row.id, stripLocal(row))
    saved = row
  })
  return saved
}

export async function getStatClaimByTokenLocal(token: string): Promise<LocalStatClaim | undefined> {
  return db.stat_claims.where('token').equals(token).first()
}

export async function markStatClaimClaimedLocal(
  claim: StatClaim,
  claimedByUserId: string,
  claimedPlayerId: string,
): Promise<LocalStatClaim> {
  const ts = nowIso()
  let saved!: LocalStatClaim
  await db.transaction('rw', db.stat_claims, async () => {
    const existing = await db.stat_claims.where('token').equals(claim.token).first()
    const base = existing ?? { ...claim, _dirty: 0 as const }
    const next: LocalStatClaim = {
      ...base,
      claimed_by_user_id: claimedByUserId,
      claimed_player_id: claimedPlayerId,
      claimed_at: ts,
      updated_at: ts,
      _dirty: 0,
    }
    await db.stat_claims.put(next)
    saved = next
  })
  return saved
}


async function assertEventHostOrAcceptedOrganizer(
  eventId: string,
  actor: { userId: string | null; email?: string | null; handle?: string | null },
): Promise<void> {
  if (!actor.userId) throw new Error('Sign in required.')
  const event = await db.events.get(eventId)
  if (!event || event.deleted_at) throw new Error('Event not found.')
  if (event.host_user_id === actor.userId) return
  const orgs = await db.event_organizers.where('event_id').equals(eventId).toArray()
  const identity: UserIdentity = {
    userId: actor.userId,
    email: actor.email ?? null,
    handle: actor.handle ?? null,
  }
  const ok = orgs.some(
    (o) => !o.deleted_at && o.invite_status === 'accepted' && matchesOrganizerInvite(o, identity),
  )
  if (!ok) throw new Error('Only the host or an accepted co-organizer can do this.')
}

async function assertCanOfficiateBracket(
  eventId: string,
  actor: { userId: string | null; email?: string | null; handle?: string | null },
): Promise<void> {
  if (!actor.userId) throw new Error('Sign in required.')
  try {
    await assertEventHostOrAcceptedOrganizer(eventId, actor)
    return
  } catch {
    /* fall through to table official check */
  }
  const identity: UserIdentity = {
    userId: actor.userId,
    email: actor.email ?? null,
    handle: actor.handle ?? null,
  }
  const staff = await db.event_staff.where('event_id').equals(eventId).toArray()
  const ok = staff.some(
    (s) =>
      !s.deleted_at &&
      s.role === 'table_official' &&
      ((s.staff_user_id && s.staff_user_id === actor.userId) ||
        (identity.email && normalizeContact(s.staff_contact) === normalizeContact(identity.email)) ||
        (identity.handle && normalizeContact(s.staff_contact) === normalizeContact(identity.handle ?? ''))),
  )
  if (!ok) throw new Error('Only the host, accepted co-organizer, or table official can do this.')
}

// ---------------------------------------------------------------------------
// Tournament-day modules: 16-Team Bracket, Separate QR Tickets, Offline Scanner, Forfeit
// ---------------------------------------------------------------------------

/** Generate (or regenerate before tip-off) a 15-game 16-team straight-knockout bracket. */
export async function generateEventBracketLocal(input: {
  eventId: string
  randomize?: boolean
  rng?: () => number
  actorUserId?: string | null
  actorEmail?: string | null
  actorHandle?: string | null
}): Promise<LocalBracketMatch[]> {
  await assertEventHostOrAcceptedOrganizer(input.eventId, {
    userId: input.actorUserId ?? null,
    email: input.actorEmail,
    handle: input.actorHandle,
  })
  const ts = nowIso()
  let saved: LocalBracketMatch[] = []
  await db.transaction('rw', [db.event_registrations, db.bracket_matches, db.sync_queue], async () => {
    const regs = await db.event_registrations.where('event_id').equals(input.eventId).toArray()
    const existing = await db.bracket_matches.where('event_id').equals(input.eventId).toArray()
    const generated = generate16TeamBracket({
      eventId: input.eventId,
      registrations: regs,
      randomize: Boolean(input.randomize),
      rng: input.rng,
      existingMatches: existing,
      nowIso: ts,
      makeId: newId,
    })
    saved = generated.map((m) => ({ ...m, _dirty: 1 as const }))
    await db.bracket_matches.bulkPut(saved)
    for (const row of saved) {
      await enqueue('bracket_matches', 'upsert', row.id, stripLocal(row))
    }
  })
  return saved
}

/** Swap two Round-of-16 bracket slots before any match has tipped off. */
export async function swapBracketR16SlotsLocal(
  eventId: string,
  first: R16SlotRef,
  second: R16SlotRef,
  actor?: { userId?: string | null; email?: string | null; handle?: string | null },
): Promise<LocalBracketMatch[]> {
  await assertEventHostOrAcceptedOrganizer(eventId, {
    userId: actor?.userId ?? null,
    email: actor?.email,
    handle: actor?.handle,
  })
  const ts = nowIso()
  let nextRows: LocalBracketMatch[] = []
  await db.transaction('rw', [db.bracket_matches, db.sync_queue], async () => {
    const existing = await db.bracket_matches.where('event_id').equals(eventId).toArray()
    const swapped = swapBracketR16Slots(existing, first, second, ts)
    nextRows = swapped.map((m) => ({ ...m, _dirty: 1 as const }))
    const changed = nextRows.filter((m) => m.updated_at === ts)
    if (changed.length > 0) {
      await db.bracket_matches.bulkPut(changed)
      for (const row of changed) {
        await enqueue('bracket_matches', 'upsert', row.id, stripLocal(row))
      }
    }
  })
  return nextRows
}

/** Update tip-off slot label for a bracket match. */
export async function updateBracketTipoffLocal(matchId: string, tipoffSlot: string): Promise<LocalBracketMatch | null> {
  const ts = nowIso()
  let saved: LocalBracketMatch | null = null
  await db.transaction('rw', [db.bracket_matches, db.sync_queue], async () => {
    const existing = await db.bracket_matches.get(matchId)
    if (!existing) return
    const next: LocalBracketMatch = {
      ...existing,
      tipoff_slot: tipoffSlot.trim() || null,
      updated_at: ts,
      _dirty: 1,
    }
    await db.bracket_matches.put(next)
    await enqueue('bracket_matches', 'upsert', next.id, stripLocal(next))
    saved = next
  })
  return saved
}

/**
 * Create and link a Quick-Log game for a bracket match (marks bracket match LIVE).
 * If already linked to a game, returns the existing game_id.
 */
export async function launchBracketMatchGameLocal(input: {
  matchId: string
  actorUserId: string
  courtName: string | null
  eventTitle?: string | null
  actorEmail?: string | null
  actorHandle?: string | null
}): Promise<string> {
  const existingMatch = await db.bracket_matches.get(input.matchId)
  if (!existingMatch || existingMatch.deleted_at) {
    throw new Error('Bracket match not found.')
  }
  await assertCanOfficiateBracket(existingMatch.event_id, {
    userId: input.actorUserId,
    email: input.actorEmail,
    handle: input.actorHandle,
  })
  if (existingMatch.linked_game_id) {
    return existingMatch.linked_game_id
  }
  const teamA = existingMatch.team_a_name?.trim() || 'Team A'
  const teamB = existingMatch.team_b_name?.trim() || 'Team B'
  const title = (input.eventTitle ? input.eventTitle + ' · ' : '') + existingMatch.round + ' M' + (existingMatch.match_index + 1)
  const game = await createGameLocal({
    created_by: input.actorUserId,
    team_id: null,
    title,
    court_name: input.courtName,
    home_label: teamA,
    away_label: teamB,
    status: 'live',
  })
  await addGamePlayerLocal({ game_id: game.id, guest_name: teamA, side: 'home' })
  await addGamePlayerLocal({ game_id: game.id, guest_name: teamB, side: 'away' })

  const ts = nowIso()
  await db.transaction('rw', [db.bracket_matches, db.sync_queue], async () => {
    const fresh = await db.bracket_matches.get(input.matchId)
    if (!fresh) return
    const next: LocalBracketMatch = {
      ...fresh,
      linked_game_id: game.id,
      status: 'live',
      score_a: 0,
      score_b: 0,
      updated_at: ts,
      _dirty: 1,
    }
    await db.bracket_matches.put(next)
    await enqueue('bracket_matches', 'upsert', next.id, stripLocal(next))
  })
  return game.id
}

/**
 * Auto-advance a tournament bracket when a linked Quick-Log game ends.
 * Safe no-op if the game is not linked to any bracket match.
 */
export async function advanceBracketFromGameLocal(
  gameId: string,
  homeScore: number,
  awayScore: number,
): Promise<LocalBracketMatch[]> {
  const linked = await db.bracket_matches.where('linked_game_id').equals(gameId).first()
  if (!linked || linked.deleted_at) return []
  const ts = nowIso()
  let updatedRows: LocalBracketMatch[] = []
  await db.transaction('rw', [db.bracket_matches, db.sync_queue], async () => {
    const all = await db.bracket_matches.where('event_id').equals(linked.event_id).toArray()
    const { updated } = resolveBracketMatchResult(all, linked.id, {
      scoreA: homeScore,
      scoreB: awayScore,
      nowIso: ts,
    })
    updatedRows = updated.map((m) => ({ ...m, _dirty: 1 as const }))
    if (updatedRows.length > 0) {
      await db.bracket_matches.bulkPut(updatedRows)
      for (const row of updatedRows) {
        await enqueue('bracket_matches', 'upsert', row.id, stripLocal(row))
      }
    }
  })
  return updatedRows
}

/**
 * Mark a bracket match (and/or linked Quick-Log game) as Forfeit / Walkover.
 * Advances opponent with Final (FF) 20-0 and marks game.is_forfeit = true so
 * player career averages, leaderboards, and achievements are NEVER polluted.
 */
export async function markBracketMatchForfeitLocal(input: {
  matchId?: string | null
  gameId?: string | null
  forfeitedSide: 'a' | 'b'
  actorUserId?: string | null
  actorEmail?: string | null
  actorHandle?: string | null
}): Promise<{ bracketUpdated: LocalBracketMatch[]; game: LocalGame | null }> {
  const ts = nowIso()
  let bracketUpdated: LocalBracketMatch[] = []
  let savedGame: LocalGame | null = null

  // Resolve match first so we can authorize against its event_id before writing.
  let preMatch: LocalBracketMatch | undefined
  if (input.matchId) {
    preMatch = await db.bracket_matches.get(input.matchId)
  } else if (input.gameId) {
    preMatch = await db.bracket_matches.where('linked_game_id').equals(input.gameId).first()
  }
  if (preMatch && !preMatch.deleted_at) {
    await assertCanOfficiateBracket(preMatch.event_id, {
      userId: input.actorUserId ?? null,
      email: input.actorEmail,
      handle: input.actorHandle,
    })
  } else if (!preMatch) {
    // No linked bracket match — still require an actor id for the game-only forfeit path.
    if (!input.actorUserId) throw new Error('Only the host, accepted co-organizer, or table official can do this.')
  }

  await db.transaction('rw', [db.bracket_matches, db.games, db.sync_queue], async () => {
    let match: LocalBracketMatch | undefined
    if (input.matchId) {
      match = await db.bracket_matches.get(input.matchId)
    } else if (input.gameId) {
      match = await db.bracket_matches.where('linked_game_id').equals(input.gameId).first()
    }

    if (match && !match.deleted_at) {
      const all = await db.bracket_matches.where('event_id').equals(match.event_id).toArray()
      const { updated } = resolveBracketMatchResult(all, match.id, {
        scoreA: input.forfeitedSide === 'a' ? FORFEIT_LOSS_SCORE : FORFEIT_WIN_SCORE,
        scoreB: input.forfeitedSide === 'b' ? FORFEIT_LOSS_SCORE : FORFEIT_WIN_SCORE,
        forfeitedSide: input.forfeitedSide,
        nowIso: ts,
      })
      bracketUpdated = updated.map((m) => ({ ...m, _dirty: 1 as const }))
      if (bracketUpdated.length > 0) {
        await db.bracket_matches.bulkPut(bracketUpdated)
        for (const row of bracketUpdated) {
          await enqueue('bracket_matches', 'upsert', row.id, stripLocal(row))
        }
      }
    }

    const targetGameId = input.gameId ?? match?.linked_game_id ?? null
    if (targetGameId) {
      const g = await db.games.get(targetGameId)
      if (g) {
        const winnerSide: 'home' | 'away' = input.forfeitedSide === 'a' ? 'away' : 'home'
        const homeScore = winnerSide === 'home' ? FORFEIT_WIN_SCORE : FORFEIT_LOSS_SCORE
        const awayScore = winnerSide === 'away' ? FORFEIT_WIN_SCORE : FORFEIT_LOSS_SCORE
        const paused = toPatch(pauseClock(readClock(g), Date.parse(ts)))
        const nextGame: LocalGame = {
          ...g,
          ...paused,
          status: 'completed',
          home_score: homeScore,
          away_score: awayScore,
          is_forfeit: true,
          forfeit_winner_side: winnerSide,
          updated_at: ts,
          _dirty: 1,
        }
        await db.games.put(nextGame)
        await enqueue('games', 'upsert', nextGame.id, stripLocal(nextGame))
        savedGame = nextGame
      }
    }
  })

  return { bracketUpdated, game: savedGame }
}

/**
 * Issue a tournament QR ticket pass in local Dexie (tickets table).
 * Strictly isolated from event_registrations so spectator/snack buyers NEVER consume team slots.
 * QR payload format: GS|<eventId>|<ticketId>|<type>
 */
export async function issueEventTicketLocal(input: {
  event_id: string
  user_id: string | null
  registration_id?: string | null
  attendee_name: string
  attendee_email?: string | null
  ticket_type: TicketPassType
  has_snack_pack?: boolean
  amount_ngn: number
  payment_method?: 'manual' | 'paystack' | 'free'
  payment_reference?: string | null
  ticket_id?: string
  /** Groups multi-ticket order passes for swipe/share UI. */
  order_id?: string | null
  /** Required: verified Paystack path OR audited host manual override. */
  issuance_source: TicketIssuanceSource
  issued_by?: string | null
  audit_note?: string | null
  paystack_reference?: string | null
  actorEmail?: string | null
  actorHandle?: string | null
}): Promise<LocalEventTicket> {
  const name = input.attendee_name.trim()
  if (!name) throw new Error('Attendee name is required.')

  if (input.issuance_source === 'host_manual_override') {
    await assertEventHostOrAcceptedOrganizer(input.event_id, {
      userId: input.issued_by ?? null,
      email: input.actorEmail,
      handle: input.actorHandle,
    })
  } else if (input.issuance_source === 'paystack_verified') {
    const ref = (input.paystack_reference ?? input.payment_reference ?? '').trim()
    if (!ref) throw new Error('Verified Paystack reference is required to issue a ticket.')
  } else {
    throw new Error('Tickets can only be issued via verified Paystack or host manual override.')
  }

  // Spectator / snack tickets MUST never write into event_registrations.
  if (input.ticket_type !== 'TEAM' && input.registration_id) {
    // Allow linking a Fuel Pack addon to a team registration id for convenience,
    // but never create/update event_registrations from this path.
  }

  const ts = nowIso()
  const id = input.ticket_id ?? newId()
  const hmacSecret = generateTicketHmacSecret()
  const built = buildQrPayload(input.event_id, id, input.ticket_type, hmacSecret)
  const paystackRef =
    input.issuance_source === 'paystack_verified'
      ? (input.paystack_reference ?? input.payment_reference ?? '').trim() || null
      : (input.paystack_reference?.trim() || null)

  const row: LocalEventTicket = {
    id,
    event_id: input.event_id,
    user_id: input.user_id,
    registration_id: input.registration_id ?? null,
    attendee_name: name,
    attendee_email: input.attendee_email?.trim().toLowerCase() || null,
    ticket_type: input.ticket_type,
    has_snack_pack: Boolean(input.has_snack_pack || input.ticket_type === 'SNACK_PACK'),
    amount_ngn: Math.max(0, Math.round(input.amount_ngn || 0)),
    payment_status: 'paid',
    payment_method: input.payment_method ?? (input.issuance_source === 'paystack_verified' ? 'paystack' : 'manual'),
    payment_reference: input.payment_reference?.trim() || paystackRef,
    paystack_reference: paystackRef,
    order_id: input.order_id ?? null,
    issuance_source: input.issuance_source,
    issued_by: input.issued_by ?? null,
    issued_at: ts,
    audit_note: input.audit_note?.trim() || null,
    hmac_secret: hmacSecret,
    payload_hmac: built.payloadHmac,
    payload: built.payload,
    gate_checked_in: false,
    gate_checked_in_at: null,
    snack_redeemed: false,
    snack_redeemed_at: null,
    gate_redemption_synced: false,
    snack_redemption_synced: false,
    gate_conflict: false,
    snack_conflict: false,
    deleted_at: null,
    created_at: ts,
    updated_at: ts,
    _dirty: 1,
  }

  await db.transaction('rw', [db.tickets, db.scan_logs, db.sync_queue], async () => {
    await db.tickets.put(row)
    await enqueue('tickets', 'upsert', row.id, stripLocal(row))

    if (input.issuance_source === 'host_manual_override') {
      const audit: LocalEventScanLog = {
        id: newId(),
        event_id: input.event_id,
        ticket_id: row.id,
        scanned_code: 'AUDIT|TICKET_ISSUE|' + row.id + '|' + row.ticket_type + '|' + (input.audit_note ?? ''),
        mode: 'gate',
        result: 'valid',
        attendee_name: row.attendee_name,
        ticket_type: row.ticket_type,
        scanner_user_id: input.issued_by ?? null,
        scanned_at: ts,
        created_at: ts,
        updated_at: ts,
        _dirty: 1,
      }
      await db.scan_logs.put(audit)
      await enqueue('scan_logs', 'upsert', audit.id, stripLocal(audit))
    }
  })
  return row
}

/** Lets the pass holder (or event host) correct the attendee name printed on a paid pass. */
export async function updateEventTicketNameLocal(input: {
  ticketId: string
  attendeeName: string
  actorUserId?: string | null
}): Promise<LocalEventTicket | null> {
  const name = input.attendeeName.trim().slice(0, 80)
  if (!name) return null
  const existing = await db.tickets.get(input.ticketId)
  if (!existing) return null
  await db.transaction('rw', [db.tickets, db.sync_queue], async () => {
    await db.tickets.update(input.ticketId, { attendee_name: name, _dirty: 1 })
    await enqueue('tickets', 'rpc', input.ticketId, {
      fn: 'rename_own_ticket',
      args: { p_ticket_id: input.ticketId, p_name: name },
    })
  })
  return (await db.tickets.get(input.ticketId)) ?? null
}

export async function redeemEventTicketLocal(input: {
  eventId: string
  code: string
  mode: ScanMode
  scannerUserId: string | null
}): Promise<OfflineValidationResult & { scanLog: LocalEventScanLog }> {
  const ts = nowIso()
  let validation!: OfflineValidationResult
  let scanLog!: LocalEventScanLog

  await db.transaction('rw', [db.tickets, db.scan_logs, db.sync_queue], async () => {
    const eventTickets = await db.tickets.where('event_id').equals(input.eventId).toArray()
    validation = validatePassOffline({
      code: input.code,
      eventId: input.eventId,
      mode: input.mode,
      tickets: eventTickets,
    })

    if (validation.outcome === 'valid' && validation.ticket) {
      const prev = validation.ticket as LocalEventTicket
      const updatedTicket: LocalEventTicket = {
        ...prev,
        gate_checked_in: input.mode === 'gate' ? true : prev.gate_checked_in,
        gate_checked_in_at: input.mode === 'gate' ? ts : prev.gate_checked_in_at,
        snack_redeemed: input.mode === 'snack' ? true : prev.snack_redeemed,
        snack_redeemed_at: input.mode === 'snack' ? ts : prev.snack_redeemed_at,
        gate_redemption_synced: input.mode === 'gate' ? false : prev.gate_redemption_synced,
        snack_redemption_synced: input.mode === 'snack' ? false : prev.snack_redemption_synced,
        gate_conflict: input.mode === 'gate' ? false : prev.gate_conflict,
        snack_conflict: input.mode === 'snack' ? false : prev.snack_conflict,
        updated_at: ts,
        _dirty: 1,
      }
      await db.tickets.put(updatedTicket)
      await enqueue('tickets', 'upsert', updatedTicket.id, stripLocal(updatedTicket))
      validation = { ...validation, ticket: updatedTicket }
    }

    scanLog = {
      id: newId(),
      event_id: input.eventId,
      ticket_id: validation.ticket?.id ?? null,
      scanned_code: input.code.trim().slice(0, 200),
      mode: input.mode,
      result: validation.outcome,
      attendee_name: validation.ticket?.attendee_name ?? null,
      ticket_type: validation.ticket?.ticket_type ?? null,
      scanner_user_id: input.scannerUserId,
      scanned_at: ts,
      created_at: ts,
      updated_at: ts,
      _dirty: 1,
    }
    await db.scan_logs.put(scanLog)
    await enqueue('scan_logs', 'upsert', scanLog.id, stripLocal(scanLog))
  })

  return { ...validation, scanLog }
}

/** Assign a Staff or Table Official to an event (host action). */
export async function addEventStaffLocal(input: {
  event_id: string
  host_user_id: string
  staff_name: string
  staff_contact: string
  role?: EventStaffRole
  staff_user_id?: string | null
}): Promise<LocalEventStaff> {
  const name = input.staff_name.trim()
  const contact = normalizeContact(input.staff_contact)
  if (!name) throw new Error('Staff name is required.')
  if (!contact) throw new Error('Staff email or @handle is required.')
  const ts = nowIso()
  const row: LocalEventStaff = {
    id: newId(),
    event_id: input.event_id,
    host_user_id: input.host_user_id,
    staff_user_id: input.staff_user_id ?? null,
    staff_name: name,
    staff_contact: contact,
    role: input.role ?? 'staff',
    deleted_at: null,
    created_at: ts,
    updated_at: ts,
    _dirty: 1,
  }
  await db.transaction('rw', [db.event_staff, db.sync_queue], async () => {
    await db.event_staff.put(row)
    await enqueue('event_staff', 'upsert', row.id, stripLocal(row))
  })
  return row
}

/** Soft-remove an assigned event staff member. */
export async function removeEventStaffLocal(staffId: string): Promise<void> {
  const ts = nowIso()
  await db.transaction('rw', [db.event_staff, db.sync_queue], async () => {
    const existing = await db.event_staff.get(staffId)
    if (!existing || existing.deleted_at) return
    const next: LocalEventStaff = { ...existing, deleted_at: ts, updated_at: ts, _dirty: 1 }
    await db.event_staff.put(next)
    await enqueue('event_staff', 'upsert', next.id, stripLocal(next))
  })
}
