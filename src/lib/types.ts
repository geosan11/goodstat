// Shared domain types. Mirrors supabase/migrations/0001 + 0002 + 0003.

export type Position = 'PG' | 'SG' | 'SF' | 'PF' | 'C'
export type PlanTier = 'free' | 'pro'
export type SubscriptionStatus = 'free' | 'active' | 'past_due' | 'canceled'
export type OrganizerStatus = 'free' | 'active' | 'past_due' | 'canceled'
export type PlanOfferCode =
  | 'hooper_pro_monthly'
  | 'hooper_pro_quarterly'
  | 'hooper_pro_yearly'
  | 'organizer_event_pass'
  | 'organizer_pro_monthly'
export type TeamRole = 'owner' | 'member'
export type InviteStatus = 'pending' | 'accepted' | 'declined' | 'revoked'
export type GameStatus = 'scheduled' | 'live' | 'completed'
export type GameVerificationStatus = 'self_logged' | 'coach_confirmed' | 'official'
export type PeriodFormat = 'quarters' | 'halves'
/** Period advance rule: by point thresholds ('points') or purely by the clock ('time'). */
export type PeriodMode = 'points' | 'time'
export type TrafficLevel = 'light' | 'typical' | 'heavy'
export type CheckinStatus = 'not_started' | 'en_route' | 'arrived'
export type FeedbackCategory = 'experience' | 'feature_request' | 'bug'
export type Side = 'home' | 'away'
export type VoidReason = 'undo' | 'correction'

export type EventType =
  | 'fg2_made' | 'fg2_miss' | 'fg3_made' | 'fg3_miss' | 'ft_made' | 'ft_miss'
  | 'reb_off' | 'reb_def' | 'ast' | 'stl' | 'blk' | 'tov' | 'pf'

export const EVENT_TYPES: readonly EventType[] = [
  'fg2_made', 'fg2_miss', 'fg3_made', 'fg3_miss', 'ft_made', 'ft_miss',
  'reb_off', 'reb_def', 'ast', 'stl', 'blk', 'tov', 'pf',
]

export type AnalyticsEventName =
  | 'game_started'
  | 'stat_logged'
  | 'game_completed'
  | 'checkout_clicked'
  | 'subscription_activated'
  | 'sync_succeeded'
  | 'sync_failed'

export interface Profile {
  id: string
  handle: string | null
  display_name: string | null
  position: Position | null
  height_cm: number | null
  jersey_number: number | null
  bio: string | null
  avatar_url: string | null
  plan_tier: PlanTier
  subscription_status: SubscriptionStatus
  paystack_customer_code: string | null
  paystack_subscription_code: string | null
  subscription_updated_at: string | null
  plan_code?: PlanOfferCode | string | null
  pro_expires_at?: string | null
  organizer_status?: OrganizerStatus | null
  organizer_expires_at?: string | null
  organizer_event_credits?: number | null
  /** Optional onboarding fields. Stored locally in Dexie; stripped from cloud profile upserts. */
  role?: 'player' | 'spectator' | 'coach' | null
  weight_kg?: number | null
  state?: string | null
  city?: string | null
  home_court?: string | null
  skill_level?: 'casual' | 'regular' | 'competitive' | 'pro-am' | null
  goals?: string[] | null
  notifications_enabled?: boolean | null
  onboarding_completed_at?: string | null
  created_at: string
  updated_at: string
}

export interface Team {
  id: string
  owner_id: string
  name: string
  short_name: string | null
  city: string | null
  created_at: string
  updated_at: string
}

export interface TeamMember {
  team_id: string
  user_id: string
  role: TeamRole
  joined_at: string
  updated_at: string
}

export interface TeamInvite {
  id: string
  team_id: string
  invited_by: string
  invitee_email: string | null
  invitee_handle: string | null
  invitee_user_id: string | null
  status: InviteStatus
  created_at: string
  responded_at: string | null
  updated_at: string
}

export interface Game {
  id: string
  created_by: string
  /** null = pickup game */
  team_id: string | null
  title: string | null
  court_name: string | null
  played_at: string
  status: GameStatus
  home_score: number
  away_score: number
  /** Phase 5: score a side must reach (default 100). Missing on pre-Phase 5 local rows. */
  target_score?: number
  /** Phase 5: 'quarters' (4) or 'halves' (2). */
  period_format?: PeriodFormat
  /** Phase 5: collective team fouls in a period that put the other side in the bonus. */
  team_foul_limit?: number
  /** Optional side labels for demos, e.g. "Younger Guys" / "Veterans". */
  home_label?: string | null
  away_label?: string | null
  /** 'points' (default) = periods by score thresholds; 'time' = periods by the clock only. */
  period_mode?: PeriodMode
  /** Time mode: configured length of one period in seconds. */
  period_duration_seconds?: number | null
  /** Settled elapsed seconds per period (index 0 = period 1), both modes. */
  period_elapsed_seconds?: number[]
  /** Period the clock is currently attributing time to (time mode: the current period). */
  clock_period?: number
  clock_running?: boolean
  /** True when the game was decided by forfeit/walkover (excluded from player stats/leaderboards). */
  is_forfeit?: boolean
  /** Winning side when is_forfeit is true. */
  forfeit_winner_side?: Side | null
  /** When the current running segment started (ISO); null while paused. */
  clock_anchor_at?: string | null
  /** Competition & Court Map (migration 0010). Optional so pickup games stay zero-friction. */
  is_competition?: boolean
  venue_name?: string | null
  venue_address?: string | null
  venue_lat?: number | null
  venue_lng?: number | null
  scheduled_start_at?: string | null
  arrival_buffer_mins?: number | null
  traffic_level?: TrafficLevel | null
  /** Trust label for this game. Missing on older games = 'self_logged'. Local-only until migration 0019 is synced. */
  verification_status?: GameVerificationStatus | null
  verification_set_by?: string | null
  verification_set_by_name?: string | null
  verification_set_at?: string | null
  /** Scrimmage side size: 1..5 players per side (1v1..5v5). Missing = 5. Local-only until migration 0021 is synced. */
  side_size?: number | null
  /** Court layout for scrimmages. Missing = 'full'. Local-only until migration 0021 is synced. */
  court_layout?: 'half' | 'full' | null
  created_at: string
  updated_at: string
}

export interface GamePlayer {
  id: string
  game_id: string
  user_id: string | null
  guest_name: string | null
  side: Side
  jersey_number: number | null
  /** Demo lineups: true = on court (starter), false = bench. Missing on older local rows = on court. */
  on_court?: boolean
  /** Optional small avatar data URL for this game player. */
  avatar_url?: string | null
  created_at: string
  updated_at: string
}

export interface GameEvent {
  id: string
  /** Client-generated UUID; makes replaying a batched offline sync idempotent. */
  client_id: string
  game_id: string
  game_player_id: string
  recorded_by: string
  event_type: EventType
  period: number | null
  /** Phase 5: derived period (1-4 quarters, 1-2 halves) at the time of logging. */
  period_number?: number
  /** Audit trail: why the event was voided ('undo' = latest action, 'correction' = Minus flow). */
  void_reason?: VoidReason | null
  voided_at?: string | null
  /** Who voided it (record-keeper user id). */
  voided_by?: string | null
  occurred_at: string
  voided: boolean
  created_at: string
  updated_at: string
}

export interface ErrorLogEntry {
  id: string
  user_id: string | null
  source: 'client'
  severity: 'warn' | 'error' | 'fatal'
  message: string
  context: Record<string, unknown>
  app_version: string
  created_at: string
}

export interface AnalyticsEventEntry {
  id: string
  user_id: string | null
  event_name: AnalyticsEventName
  properties: Record<string, unknown>
  device_id?: string | null
  client_ts: string
}

export interface FeedbackEntry {
  id: string
  user_id: string | null
  device_id: string | null
  category: FeedbackCategory
  message: string
  page_context: string | null
  created_at: string
}

/** Local-only marker for rows written on this device and not yet pushed. */
export interface LocalFlags {
  _dirty?: 0 | 1
}

export type SyncTable = 'profiles' | 'teams' | 'team_members' | 'team_invites' | 'games' | 'game_players' | 'game_events' | 'feedback' | 'feed_posts' | 'marketplace_listings' | 'competition_checkins' | 'user_follows' | 'competition_alerts' | 'events' | 'event_registrations' | 'event_organizers' | 'event_checklist_items' | 'stat_claims' | 'bracket_matches' | 'tickets' | 'scan_logs' | 'event_staff'
export type SyncOp = 'upsert' | 'delete' | 'rpc' | 'void'

export interface SyncQueueItem {
  seq?: number
  table: SyncTable
  op: SyncOp
  record_id: string
  payload: Record<string, unknown>
  created_at: string
  attempts: number
  last_error: string | null
  next_retry_at?: string | null
}

export interface SyncMeta {
  key: string
  value: string
}

export type FeedCategory = 'court_info' | 'run_alert' | 'game_recap' | 'general'

/** A post on the home/feed page. Deletes are soft (deleted_at) so sync can propagate them. */
export interface FeedPost {
  id: string
  author_id: string
  author_name: string | null
  body: string
  category: FeedCategory
  court_name: string | null
  game_id: string | null
  game_title: string | null
  game_home_score: number | null
  game_away_score: number | null
  game_status: GameStatus | null
  /** Public Storage URL once uploaded. Null while the clip is only on this device. */
  video_url?: string | null
  /** JPEG poster (data URL locally, public URL after upload). */
  video_poster_url?: string | null
  video_duration_sec?: number | null
  deleted_at: string | null
  created_at: string
  updated_at: string
}

/** One compact live ETA & check-in row per player per competition game. */
export interface CompetitionCheckin {
  id: string
  game_id: string
  player_id: string | null
  user_id: string | null
  team_side: Side
  player_name: string
  lat: number | null
  lng: number | null
  eta_minutes: number | null
  distance_km: number | null
  status: CheckinStatus
  sharing_consented: boolean
  created_at: string
  updated_at: string
}

export type FollowTargetType = 'court' | 'organizer' | 'player' | 'team'

/** A follow edge (migration 0011). Unfollow is a soft delete (deleted_at) so it syncs. */
export interface UserFollow {
  id: string
  follower_user_id: string
  target_type: FollowTargetType
  /** court: normalised court name; player: 'u:<id>' | 'n:<name>'; team: team id | 'l:<label>'; organizer: user id */
  target_id: string
  target_label: string | null
  deleted_at: string | null
  created_at: string
  updated_at: string
}

/** "Competition started" alert written by the organizer when they tap Start (migration 0011). */
export interface CompetitionAlert {
  id: string
  game_id: string
  title: string | null
  court_name: string | null
  court_key: string | null
  /** All normalised court keys for this game (venue name and court name). */
  court_keys?: string[]
  organizer_user_id: string
  organizer_name: string | null
  team_names: string[]
  team_ids: string[]
  player_ids: string[]
  participant_user_ids: string[]
  started_at: string
  created_at: string
  updated_at: string
}

export type EventStatus = 'open' | 'closed' | 'completed' | 'cancelled'
export type RegistrationPaymentStatus = 'pending' | 'paid' | 'refunded'
export type JerseySize = 'S' | 'M' | 'L' | 'XL' | 'XXL'
export type OrganizerInviteStatus = 'pending' | 'accepted' | 'declined'
export type OrganizerPayoutStatus = 'unpaid' | 'processing' | 'paid'
export type OrganizerPayoutMethod = 'manual' | 'paystack'

export type GenderDivision = 'all_female' | 'all_male' | 'mixed'

/** Share of collected entry fees paid out as prizes: any integer 0–100. */
export type PrizePercent = number

/** Structured competition rules set by the organizer at event creation (stored locally on the event). */
export interface CompetitionRules {
  gender_division: GenderDivision
  male_team_count?: number | null
  male_min_players?: number | null
  male_max_players?: number | null
  female_team_count?: number | null
  female_min_players?: number | null
  female_max_players?: number | null
  /** @deprecated Legacy single roster size kept for reading pre-division-limits events. */
  roster_size: number
  /** @deprecated Legacy co-ed minimum female players kept for reading pre-division-limits events. */
  min_female_players: number
  /** Whether the coach counts toward the division max player cap. Default false. */
  coach_counts_toward_cap: boolean
  /** Share of collected entry fees paid out as prizes: any integer 0–100. Missing on legacy events = 50. */
  prize_percent?: PrizePercent
  /** @deprecated Legacy fixed prizes from before the percentage model; no longer written or displayed. */
  male_prize_winner_ngn?: number | null
  /** @deprecated Legacy fixed prizes from before the percentage model; no longer written or displayed. */
  male_prize_runner_up_ngn?: number | null
  /** @deprecated Legacy fixed prizes from before the percentage model; no longer written or displayed. */
  female_prize_winner_ngn?: number | null
  /** @deprecated Legacy fixed prizes from before the percentage model; no longer written or displayed. */
  female_prize_runner_up_ngn?: number | null
  /** Free-text rules, displayed verbatim. */
  custom_rules?: string | null
}

/** Competition / launch event with registration fees, jersey/court logistics, and co-organizers (migration 0012). */
export interface GoodstatEvent {
  id: string
  host_user_id: string
  host_name: string | null
  title: string
  event_code: string
  court_name: string
  event_date: string
  registration_fee_ngn: number | null
  max_players: number
  jersey_notes: string | null
  bank_account_info: string | null
  status: EventStatus
  deleted_at: string | null
  created_at: string
  updated_at: string
  /** Local-only structured rules (not a column on public.events yet); stripped before cloud upsert. */
  competition_rules?: CompetitionRules | null
  /** Optional banner/flyer image (public Storage URL or local compressed data URL). Local-only until migration 0018 adds the column. */
  banner_url?: string | null
  /** Per-tier ticket stock caps (migration 0028). Defaults: 100 REG / 50 VIP / 100 SNACK. */
  ticket_cap_reg?: number | null
  ticket_cap_vip?: number | null
  ticket_cap_snack?: number | null
  /** Per-tier ticket prices in NGN (migration 0032). null = not configured, 0 = free. */
  ticket_price_reg_ngn?: number | null
  ticket_price_vip_ngn?: number | null
  ticket_price_snack_ngn?: number | null
  /** Per-tier benefit copy and per-order limit (migration 0033). */
  ticket_benefit_reg?: string | null
  ticket_benefit_vip?: string | null
  ticket_benefit_snack?: string | null
  max_tickets_per_order?: number | null
  /** Prize share of collected team fees (0–100) synced from organizer rules (migration 0033/0034). */
  prize_percent?: number | null
  /** Per-team roster bounds synced from organizer rules (migration 0033/0034). */
  roster_min_players?: number | null
  roster_max_players?: number | null
  /** Event rule text + version (migration 0034). */
  rules_text?: string | null
  rules_version?: number | null
  /** Registration / roster lock timestamps (migration 0034). */
  registration_closes_at?: string | null
  roster_locks_at?: string | null
  /** Set when a paid/completed event is archived to read-only Event History (migration 0029). */
  archived_at?: string | null
}

/** A player registration for an event, carrying a unique human-readable registration number. */
export interface EventRegistration {
  id: string
  event_id: string
  user_id: string | null
  player_name: string
  phone: string | null
  jersey_size: JerseySize
  preferred_position: 1 | 2 | 3 | 4 | 5
  registration_number: string
  payment_status: RegistrationPaymentStatus
  amount_ngn: number
  payment_method: 'manual' | 'paystack' | 'free'
  payment_reference: string | null
  paid_at: string | null
  deleted_at: string | null
  created_at: string
  updated_at: string
}

/** A co-organizer invite & payout ledger row for an event. */
export interface EventOrganizer {
  id: string
  event_id: string
  host_user_id: string
  invitee_user_id: string | null
  invitee_name: string
  invitee_contact: string
  role: string
  invite_status: OrganizerInviteStatus
  decline_note: string | null
  responded_at: string | null
  agreed_payout_ngn: number
  payout_status: OrganizerPayoutStatus
  payout_method: OrganizerPayoutMethod
  payout_reference: string | null
  bank_name: string | null
  bank_account_number: string | null
  bank_account_name: string | null
  paid_at: string | null
  deleted_at: string | null
  created_at: string
  updated_at: string
}

/** A preparation / logistics checklist item for an event (court, jerseys, refs, water). */
export interface EventChecklistItem {
  id: string
  event_id: string
  label: string
  budget_ngn: number
  completed: boolean
  sort_order: number
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export interface StatClaimSnapshot {
  pts: number
  reb: number
  oreb?: number
  dreb?: number
  ast: number
  stl: number
  blk: number
  tov: number
  pf: number
  fgm: number
  fga: number
  tpm: number
  tpa: number
  ftm: number
  fta: number
  side: Side
  home_score: number
  away_score: number
  home_label: string
  away_label: string
  position: string | null
  jersey_number: number | null
  is_mvp?: boolean
}

/** Bench Statman "Claim Your Stats" token & snapshot (migration 0015). */
export interface StatClaim {
  id: string
  token: string
  game_id: string
  player_id: string
  player_name: string
  court_name: string | null
  game_title: string | null
  game_date: string
  stats_snapshot: StatClaimSnapshot
  created_by: string
  claimed_by_user_id: string | null
  claimed_player_id: string | null
  claimed_at: string | null
  created_at: string
  updated_at: string
}

export type BracketRound = 'r16' | 'qf' | 'sf' | 'f'
export type BracketMatchStatus = 'scheduled' | 'live' | 'final' | 'forfeit'

/** A single match slot in a 16-team straight-knockout tournament bracket (15 games total). */
export interface BracketMatch {
  id: string
  event_id: string
  round: BracketRound
  /** 0..7 for r16, 0..3 for qf, 0..1 for sf, 0 for f. */
  match_index: number
  tipoff_slot: string | null
  team_a_id: string | null
  team_a_name: string | null
  team_a_seed: number | null
  team_b_id: string | null
  team_b_name: string | null
  team_b_seed: number | null
  score_a: number | null
  score_b: number | null
  status: BracketMatchStatus
  winner_side: 'a' | 'b' | null
  winner_team_id: string | null
  winner_name: string | null
  forfeited_side: 'a' | 'b' | null
  linked_game_id: string | null
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type TicketPassType = 'TEAM' | 'SPECTATOR_REG' | 'SPECTATOR_VIP' | 'SNACK_PACK'
export type TicketIssuanceSource = 'paystack_verified' | 'host_manual_override' | 'free_verified'

/**
 * Separate tournament ticket / QR pass (never consumes Team Registration slots or appears in Roster).
 * QR payload format: GS|<eventId>|<ticketId>|<type>|<hmac>
 */
export interface EventTicket {
  id: string
  event_id: string
  user_id: string | null
  registration_id: string | null
  attendee_name: string
  attendee_email: string | null
  ticket_type: TicketPassType
  has_snack_pack: boolean
  amount_ngn: number
  payment_status: RegistrationPaymentStatus
  payment_method: 'manual' | 'paystack' | 'free'
  payment_reference: string | null
  /** Verified Paystack charge reference when issuance_source = paystack_verified. */
  paystack_reference: string | null
  /** Groups all passes bought in one multi-ticket order (migration 0028). */
  order_id?: string | null
  issuance_source: TicketIssuanceSource
  issued_by: string | null
  issued_at: string | null
  audit_note: string | null
  /** Per-ticket secret used to verify the offline HMAC tag in the QR payload. */
  hmac_secret: string
  /** Hex HMAC-SHA256 of GS|<eventId>|<ticketId>|<type> with hmac_secret. */
  payload_hmac: string
  payload: string
  gate_checked_in: boolean
  gate_checked_in_at: string | null
  snack_redeemed: boolean
  snack_redeemed_at: string | null
  /** True once an authoritative server-side gate redemption has been pulled/synced. */
  gate_redemption_synced: boolean
  snack_redemption_synced: boolean
  /** True if a later local redemption lost to an earlier server-side write. */
  gate_conflict: boolean
  snack_conflict: boolean
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export type ScanMode = 'gate' | 'snack'
export type ScanOutcome = 'valid' | 'already_used' | 'already_redeemed_synced' | 'invalid' | 'hmac_mismatch' | 'not_eligible'

export interface EventScanLog {
  id: string
  event_id: string
  ticket_id: string | null
  scanned_code: string
  mode: ScanMode
  result: ScanOutcome
  attendee_name: string | null
  ticket_type: TicketPassType | null
  scanner_user_id: string | null
  scanned_at: string
  created_at: string
  updated_at: string
  voided?: boolean
}

export type EventStaffRole = 'staff' | 'table_official'

export interface EventStaff {
  id: string
  event_id: string
  host_user_id: string
  staff_user_id: string | null
  staff_name: string
  staff_contact: string
  role: EventStaffRole
  deleted_at: string | null
  created_at: string
  updated_at: string
}

export interface Highlight {
  id: string
  user_id: string
  video_path: string
  caption: string | null
  game_id: string | null
  duration_seconds: number
  created_at: string
  /** Optional cached public/playback URL for offline-first rendering. */
  video_url?: string | null
}

export interface HighlightLike {
  highlight_id: string
  user_id: string
  created_at: string
}

export interface HighlightComment {
  id: string
  highlight_id: string
  user_id: string
  body: string
  created_at: string
}

export interface HighlightShare {
  id: string
  highlight_id: string
  user_id: string
  created_at: string
}
