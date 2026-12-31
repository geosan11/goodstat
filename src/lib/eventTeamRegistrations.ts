import { getSupabase } from './supabase'

export type TeamRosterRole = 'player' | 'coach'
export type TeamPaymentStatus = 'pending' | 'paid' | 'refunded'

export const TEAM_PLAYER_CAP = 10

export interface EventDivisionConfig {
  id: string
  event_id: string
  division: string
  team_cap: number
  entry_fee_ngn: number | null
  min_players: number
  max_players: number
  coach_counts_toward_cap: boolean
  created_at: string
  updated_at: string
}

export interface EventTeamMemberEntry {
  id: string
  user_id: string
  display_name: string
  role: TeamRosterRole
  joined_at: string
}

export interface EventTeamRegistrationView {
  id: string
  event_id: string
  division: string
  team_name: string
  delegate_user_id: string
  is_delegate: boolean
  payment_status: TeamPaymentStatus
  amount_ngn: number | null
  payment_reference: string | null
  paid_at: string | null
  invite_token: string | null
  exception_note: string | null
  captain_email?: string | null
  captain_phone?: string | null
  min_players: number
  max_players: number
  coach_counts_toward_cap: boolean
  player_count: number
  coach_filled: boolean
  meets_min_players: boolean
  created_at: string
  updated_at: string
  members: EventTeamMemberEntry[]
}

export interface OrganizerTeamRegistrationView {
  id: string
  event_id: string
  division: string
  team_name: string
  delegate_user_id: string
  delegate_display_name: string
  payment_status: TeamPaymentStatus
  amount_ngn: number | null
  payment_reference: string | null
  paid_at: string | null
  invite_token: string
  exception_note: string | null
  captain_email?: string | null
  captain_phone?: string | null
  min_players: number
  max_players: number
  coach_counts_toward_cap: boolean
  player_count: number
  coach_filled: boolean
  meets_min_players: boolean
  duplicate_name_count: number
  created_at: string
  updated_at: string
  members: EventTeamMemberEntry[]
}

export interface TeamInvitePreview {
  registration_id: string
  event_id: string
  event_title: string
  event_date: string
  event_status: string
  division: string
  team_name: string
  is_paid: boolean
  player_count: number
  player_cap: number
  min_players: number
  coach_filled: boolean
  coach_counts_toward_cap: boolean
  meets_min_players: boolean
  can_join: boolean
  block_reason: string | null
  user_has_display_name: boolean
  user_display_name: string | null
  user_already_on_this_team: boolean
  user_already_in_division: boolean
  is_delegate: boolean
}

export interface CheckoutEligibility {
  eligible: boolean
  block_reason: string | null
  event_id: string
  division: string
  amount_ngn: number | null
  paid_count: number
  team_cap: number
}

const ERROR_MESSAGES: Record<string, string> = {
  authentication_required: 'Sign in with your own account to continue.',
  organizer_required: 'Only the event host or an accepted co-organizer can do that.',
  not_authorized: 'You do not have permission for this team registration.',
  event_not_found: 'This event could not be found.',
  event_closed: 'This event is no longer open for registration or roster changes.',
  event_started: 'This event has already started. Roster and team edits are locked.',
  division_not_found: 'That division is not configured for this event yet.',
  division_full: 'This division is full. No more teams can be confirmed.',
  invalid_division: 'Enter a valid division name (1–40 characters).',
  invalid_team_cap: 'Division team cap must be between 2 and 128.',
  invalid_min_players: 'Minimum players must be between 1 and 20.',
  invalid_max_players: 'Maximum players must be between the minimum and 30 (coach counts toward cap).',
  invalid_team_name: 'Team name must be between 1 and 80 characters.',
  invalid_role: 'Choose either Player or Coach.',
  invalid_invite_token: 'This invite link is invalid or has been replaced by the team captain.',
  captain_email_invalid: 'Enter a valid captain email address.',
  captain_phone_invalid: 'Enter a valid Nigerian phone number (e.g. 0803 123 4567).',
  invalid_payment_reference: 'Enter a payment reference to confirm payment.',
  duplicate_payment_reference: 'That payment reference has already been used for another team.',
  already_paid: 'This team registration is already paid.',
  registration_refunded: 'This team registration has been refunded.',
  team_not_paid: 'This team must complete payment before players or a coach can join.',
  display_name_required: 'Set your own display name before joining the team roster.',
  already_on_team: 'You are already on this team roster.',
  already_in_division: 'You are already on another team in this event and division.',
  coach_slot_filled: 'This team already has a coach. Choose Player or ask the captain to free the coach slot.',
  roster_full: 'This team roster has reached its maximum capacity for this division.',
  division_locked_after_payment: 'Division cannot be changed after payment is confirmed.',
  cannot_self_confirm_payment: 'Team captains cannot mark their own team as paid.',
  payment_confirmation_forbidden: 'Payment can only be confirmed by the server webhook or an event organizer.',
  exception_note_too_long: 'Exception note must be 500 characters or fewer.',
  registration_not_found: 'Team registration could not be found.',
  migration_missing: 'Event team registration is not set up yet. The organizer needs to run the latest database migration.',
}

export function formatTeamRegError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  // Check migration_missing first so it takes priority over division_not_found
  if (raw.includes('migration_missing')) return ERROR_MESSAGES.migration_missing
  for (const [code, msg] of Object.entries(ERROR_MESSAGES)) {
    if (raw.includes(code)) return msg
  }
  return raw || 'Something went wrong. Check your connection and try again.'
}

export function buildTeamInviteUrl(token: string, origin?: string): string {
  const base = origin ?? (typeof window !== 'undefined' ? window.location.origin : '')
  return `${base}/events/team-join/${encodeURIComponent(token)}`
}

export function isMigrationMissingError(err: unknown): boolean {
  const raw = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase()
  return (
    raw.includes('42p01') ||
    raw.includes('42883') ||
    raw.includes('pgrst202') ||
    raw.includes('pgrst205') ||
    raw.includes('could not find the function') ||
    raw.includes('could not find the table')
  )
}

function requireClient() {
  const sb = getSupabase()
  if (!sb) throw new Error('Online connection to Supabase is required for team registration.')
  return sb
}

export async function fetchEventDivisions(eventId: string): Promise<EventDivisionConfig[]> {
  const sb = requireClient()
  const { data, error } = await sb
    .from('event_divisions')
    .select('id, event_id, division, team_cap, entry_fee_ngn, min_players, max_players, coach_counts_toward_cap, created_at, updated_at')
    .eq('event_id', eventId)
    .order('division', { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? []) as EventDivisionConfig[]
}

export async function upsertEventDivision(input: {
  eventId: string
  division: string
  teamCap: number
  entryFeeNgn?: number | null
  minPlayers: number
  maxPlayers: number
  coachCountsTowardCap: boolean
}): Promise<EventDivisionConfig> {
  const sb = requireClient()
  const { data, error } = await sb.rpc('upsert_event_division', {
    p_event_id: input.eventId,
    p_division: input.division.trim().toLowerCase(),
    p_team_cap: Math.round(input.teamCap),
    p_entry_fee_ngn: input.entryFeeNgn === undefined || input.entryFeeNgn === null ? null : Math.max(0, Math.round(input.entryFeeNgn)),
    p_min_players: Math.round(input.minPlayers),
    p_max_players: Math.round(input.maxPlayers),
    p_coach_counts_toward_cap: Boolean(input.coachCountsTowardCap),
  })
  if (error) throw new Error(formatTeamRegError(error))
  return data as EventDivisionConfig
}

export async function createEventTeamRegistration(input: {
  eventId: string
  division: string
  teamName: string
  captainEmail?: string
  captainPhone?: string
}): Promise<EventTeamRegistrationView> {
  const sb = requireClient()
  const { data, error } = await sb.rpc('create_event_team_registration', {
    p_event_id: input.eventId,
    p_division: input.division.trim().toLowerCase(),
    p_team_name: input.teamName.trim(),
    p_captain_email: input.captainEmail?.trim() ?? null,
    p_captain_phone: input.captainPhone?.trim() ?? null,
  })
  if (error) throw new Error(formatTeamRegError(error))
  const created = data as { id?: string }
  const fresh = created?.id ? await fetchMyEventTeamRegistrations(input.eventId).catch(() => []) : []
  const matched = fresh.find((r) => r.id === created.id)
  if (matched) return matched
  const row = data as Record<string, unknown>
  return {
    ...(row as unknown as Omit<EventTeamRegistrationView, 'is_delegate' | 'members' | 'min_players' | 'max_players' | 'coach_counts_toward_cap' | 'player_count' | 'coach_filled' | 'meets_min_players'>),
    is_delegate: true,
    captain_email: input.captainEmail?.trim() ?? null,
    captain_phone: input.captainPhone?.trim() ?? null,
    min_players: 0,
    max_players: 0,
    coach_counts_toward_cap: true,
    player_count: 0,
    coach_filled: false,
    meets_min_players: false,
    members: [],
  }
}

export async function checkTeamCheckoutEligibility(registrationId: string): Promise<CheckoutEligibility> {
  const sb = requireClient()
  const { data, error } = await sb.rpc('check_event_team_checkout_eligibility', {
    p_registration_id: registrationId,
  })
  if (error) throw new Error(formatTeamRegError(error))
  const row = Array.isArray(data) ? data[0] : data
  return row as CheckoutEligibility
}

export async function confirmTeamPaymentByOrganizer(input: {
  registrationId: string
  paymentReference: string
  amountNgn?: number | null
}): Promise<void> {
  const sb = requireClient()
  const { error } = await sb.rpc('confirm_event_team_payment', {
    p_registration_id: input.registrationId,
    p_payment_reference: input.paymentReference.trim(),
    p_amount_ngn: input.amountNgn ?? null,
  })
  if (error) throw new Error(formatTeamRegError(error))
}

export async function fetchMyEventTeamRegistrations(eventId: string): Promise<EventTeamRegistrationView[]> {
  const sb = requireClient()
  const { data, error } = await sb.rpc('get_my_event_team_registrations', {
    p_event_id: eventId,
  })
  if (error) throw new Error(formatTeamRegError(error))
  return ((data ?? []) as EventTeamRegistrationView[]).map((r) => ({
    ...r,
    members: Array.isArray(r.members) ? r.members : [],
  }))
}

export async function fetchOrganizerTeamRegistrations(input: {
  eventId: string
  division?: string | null
  paymentStatus?: TeamPaymentStatus | null
}): Promise<OrganizerTeamRegistrationView[]> {
  const sb = requireClient()
  const { data, error } = await sb.rpc('list_event_team_registrations_for_organizer', {
    p_event_id: input.eventId,
    p_division: input.division || null,
    p_payment_status: input.paymentStatus || null,
  })
  if (error) throw new Error(formatTeamRegError(error))
  return ((data ?? []) as OrganizerTeamRegistrationView[]).map((r) => ({
    ...r,
    members: Array.isArray(r.members) ? r.members : [],
  }))
}

export async function fetchTeamInvitePreview(token: string): Promise<TeamInvitePreview | null> {
  const sb = requireClient()
  const { data, error } = await sb.rpc('get_event_team_invite_preview', {
    p_invite_token: token.trim(),
  })
  if (error) throw new Error(formatTeamRegError(error))
  const row = Array.isArray(data) ? data[0] : data
  return (row as TeamInvitePreview | undefined) ?? null
}

export async function joinTeamByInviteToken(input: {
  token: string
  role: TeamRosterRole
}): Promise<{ team_name: string; division: string; role: TeamRosterRole; display_name: string }> {
  const sb = requireClient()
  const { data, error } = await sb.rpc('join_event_team_by_token', {
    p_invite_token: input.token.trim(),
    p_role: input.role,
  })
  if (error) throw new Error(formatTeamRegError(error))
  const row = Array.isArray(data) ? data[0] : data
  return row as { team_name: string; division: string; role: TeamRosterRole; display_name: string }
}

export async function leaveTeamRoster(registrationId: string): Promise<boolean> {
  const sb = requireClient()
  const { data, error } = await sb.rpc('leave_event_team_roster', {
    p_registration_id: registrationId,
  })
  if (error) throw new Error(formatTeamRegError(error))
  return Boolean(data)
}

export async function removeTeamMember(registrationId: string, memberUserId: string): Promise<boolean> {
  const sb = requireClient()
  const { data, error } = await sb.rpc('remove_event_team_member', {
    p_registration_id: registrationId,
    p_member_user_id: memberUserId,
  })
  if (error) throw new Error(formatTeamRegError(error))
  return Boolean(data)
}

export async function renameEventTeam(registrationId: string, teamName: string): Promise<void> {
  const sb = requireClient()
  const { error } = await sb.rpc('rename_event_team', {
    p_registration_id: registrationId,
    p_team_name: teamName.trim(),
  })
  if (error) throw new Error(formatTeamRegError(error))
}

export async function changeEventTeamDivision(registrationId: string, division: string): Promise<void> {
  const sb = requireClient()
  const { error } = await sb.rpc('change_event_team_division', {
    p_registration_id: registrationId,
    p_division: division.trim().toLowerCase(),
  })
  if (error) throw new Error(formatTeamRegError(error))
}

export async function regenerateTeamInviteToken(registrationId: string): Promise<string> {
  const sb = requireClient()
  const { data, error } = await sb.rpc('regenerate_event_team_invite_token', {
    p_registration_id: registrationId,
  })
  if (error) throw new Error(formatTeamRegError(error))
  return String(data)
}

export async function saveTeamExceptionNote(registrationId: string, note: string): Promise<void> {
  const sb = requireClient()
  const { error } = await sb.rpc('set_event_team_exception_note', {
    p_registration_id: registrationId,
    p_note: note.trim(),
  })
  if (error) throw new Error(formatTeamRegError(error))
}

/** Update the signed-in user's own profile display_name online before joining a team roster. */
export async function updateOwnDisplayNameOnline(userId: string, displayName: string): Promise<string> {
  const clean = displayName.trim()
  if (!clean || clean.length > 80) {
    throw new Error('Display name must be between 1 and 80 characters.')
  }
  const sb = requireClient()
  const { error } = await sb
    .from('profiles')
    .update({ display_name: clean, updated_at: new Date().toISOString() })
    .eq('id', userId)
  if (error) throw new Error(error.message)
  return clean
}
