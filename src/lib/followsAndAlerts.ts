// Follow / unfollow + "Competition started" alerts.
// Pure helpers here are shared by the UI, Dexie writers and tests.
import type { CompetitionAlert, FollowTargetType, Game, GamePlayer, Team, UserFollow } from './types'

export const FOLLOW_TARGET_TYPES: readonly FollowTargetType[] = ['court', 'organizer', 'player', 'team']

/** Normalised key: trimmed, collapsed whitespace, lower-case (same rule as standings courtKey). */
export function normKey(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
}

/** Court follow target id. */
export function courtTargetId(courtName: string | null | undefined): string {
  return normKey(courtName)
}

/** Player follow target id, matching the Player Stats route key ('u:<id>' or 'n:<name>'). */
export function playerTargetId(p: Pick<GamePlayer, 'user_id' | 'guest_name'>): string | null {
  const name = (p.guest_name ?? '').trim()
  return p.user_id ? 'u:' + p.user_id : name ? 'n:' + normKey(name) : null
}

/** Side-label team follow target id for sides that are not saved teams. */
export function labelTeamTargetId(label: string | null | undefined): string | null {
  const n = normKey(label)
  return n ? 'l:' + n : null
}

export function isActiveFollow(f: Pick<UserFollow, 'deleted_at'>): boolean {
  return f.deleted_at == null
}

export function isFollowing(
  follows: readonly Pick<UserFollow, 'follower_user_id' | 'target_type' | 'target_id' | 'deleted_at'>[],
  followerId: string | null | undefined,
  type: FollowTargetType,
  targetId: string | null | undefined,
): boolean {
  if (!followerId || !targetId) return false
  return follows.some((f) => f.follower_user_id === followerId && f.target_type === type && f.target_id === targetId && isActiveFollow(f))
}

/**
 * The user id behind a follow target that represents a person, or null for courts, teams and guest players.
 * player targets are 'u:<id>'; organizer targets are the organizer's user id.
 */
export function followTargetUserId(type: FollowTargetType, targetId: string | null | undefined): string | null {
  if (!targetId) return null
  if (type === 'organizer') return targetId
  if (type === 'player' && targetId.startsWith('u:') && targetId.length > 2) return targetId.slice(2)
  return null
}

/**
 * True when the person behind this target actively follows the viewer (as a player 'u:<viewer>'
 * or as an organizer), i.e. the viewer can "Follow back".
 */
export function targetFollowsViewer(
  follows: readonly Pick<UserFollow, 'follower_user_id' | 'target_type' | 'target_id' | 'deleted_at'>[],
  viewerId: string | null | undefined,
  type: FollowTargetType,
  targetId: string | null | undefined,
): boolean {
  const other = followTargetUserId(type, targetId)
  if (!viewerId || !other || other === viewerId) return false
  return isFollowing(follows, other, 'player', 'u:' + viewerId) || isFollowing(follows, other, 'organizer', viewerId)
}

export interface AlertTargets {
  court_key: string | null
  court_keys?: string[]
  organizer_user_id: string
  team_ids: string[]
  player_ids: string[]
  participant_user_ids: string[]
}

/** Build the alert target keys for a game from its players (and saved teams, to map side labels). */
export function buildAlertTargets(
  game: Pick<Game, 'created_by' | 'team_id' | 'court_name' | 'venue_name' | 'home_label' | 'away_label'>,
  players: readonly Pick<GamePlayer, 'user_id' | 'guest_name'>[],
  teams: readonly Pick<Team, 'id' | 'name'>[] = [],
): AlertTargets & { court_name: string | null; team_names: string[] } {
  const courtName = (game.venue_name ?? '').trim() || (game.court_name ?? '').trim() || null
  const teamIds = new Set<string>()
  if (game.team_id) teamIds.add(game.team_id)
  const teamNames: string[] = []
  for (const label of [game.home_label, game.away_label]) {
    const lid = labelTeamTargetId(label)
    if (!lid) continue
    teamIds.add(lid)
    teamNames.push((label ?? '').trim())
    const saved = teams.find((t) => normKey(t.name) === normKey(label))
    if (saved) teamIds.add(saved.id)
  }
  const playerIds = new Set<string>()
  const participants = new Set<string>()
  for (const p of players) {
    const k = playerTargetId(p)
    if (k) playerIds.add(k)
    if (p.user_id) participants.add(p.user_id)
  }
  const courtKeys = [...new Set([courtTargetId(game.venue_name), courtTargetId(game.court_name)].filter(Boolean))]
  return {
    court_name: courtName,
    court_key: courtName ? courtTargetId(courtName) : null,
    court_keys: courtKeys,
    organizer_user_id: game.created_by,
    team_ids: [...teamIds],
    team_names: teamNames,
    player_ids: [...playerIds],
    participant_user_ids: [...participants],
  }
}

export type AlertReason = 'organizer' | 'participant' | 'court' | 'organizer_follow' | 'team' | 'player'

/**
 * Why (if at all) this viewer should be alerted about a started competition.
 * - The organizer who started it is not alerted about their own start.
 * - Participating players are always alerted (compulsory for competitions).
 * - Otherwise only an ACTIVE follow (deleted_at == null) of the court, organizer,
 *   a participating team or a participating player qualifies. Unfollowing removes it.
 */
export function alertReasonFor(
  alert: AlertTargets,
  viewerId: string | null | undefined,
  follows: readonly Pick<UserFollow, 'follower_user_id' | 'target_type' | 'target_id' | 'deleted_at'>[],
): AlertReason | null {
  if (!viewerId) return null
  if (alert.organizer_user_id === viewerId) return 'organizer'
  if (alert.participant_user_ids.includes(viewerId) || alert.player_ids.includes('u:' + viewerId)) return 'participant'
  const active = follows.filter((f) => f.follower_user_id === viewerId && isActiveFollow(f))
  for (const f of active) {
    if (f.target_type === 'court' && ((alert.court_key && f.target_id === alert.court_key) || (alert.court_keys ?? []).includes(f.target_id))) return 'court'
    if (f.target_type === 'organizer' && f.target_id === alert.organizer_user_id) return 'organizer_follow'
    if (f.target_type === 'team' && alert.team_ids.includes(f.target_id)) return 'team'
    if (f.target_type === 'player' && alert.player_ids.includes(f.target_id)) return 'player'
  }
  return null
}

/** True when the viewer should SEE the alert as a notification (organizer excluded). */
export function shouldNotify(
  alert: AlertTargets,
  viewerId: string | null | undefined,
  follows: readonly Pick<UserFollow, 'follower_user_id' | 'target_type' | 'target_id' | 'deleted_at'>[],
): boolean {
  const r = alertReasonFor(alert, viewerId, follows)
  return r !== null && r !== 'organizer'
}

export function alertHeadline(alert: Pick<CompetitionAlert, 'court_name' | 'title'>): string {
  const court = (alert.court_name ?? '').trim()
  return court ? 'Competition at ' + court + ' has started' : (alert.title?.trim() ? alert.title.trim() + ' has started' : 'A competition has started')
}

// ---------------------------------------------------------------------------
// Local (device) preferences: dismissed banners, browser-notification opt-in, shown notices.
// ---------------------------------------------------------------------------
const DISMISSED_KEY = 'goodstat.liveAlerts.dismissed'
const NOTIFIED_KEY = 'goodstat.liveAlerts.notified'
export const BROWSER_ALERTS_KEY = 'goodstat.liveAlerts.browser'
const PREF_EVENT = 'goodstat:live-alerts-pref'

function readList(key: string): string[] {
  try {
    const raw = localStorage.getItem(key)
    const v = raw ? JSON.parse(raw) : []
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []
  } catch {
    return []
  }
}
function writeList(key: string, list: string[]) {
  try { localStorage.setItem(key, JSON.stringify(list.slice(-200))) } catch { /* storage unavailable */ }
}

export function getDismissedAlerts(): string[] { return readList(DISMISSED_KEY) }
export function dismissAlert(id: string) {
  const list = getDismissedAlerts()
  if (!list.includes(id)) writeList(DISMISSED_KEY, [...list, id])
  window.dispatchEvent(new Event(PREF_EVENT))
}
export function getNotifiedAlerts(): string[] { return readList(NOTIFIED_KEY) }
export function markAlertNotified(id: string) {
  const list = getNotifiedAlerts()
  if (!list.includes(id)) writeList(NOTIFIED_KEY, [...list, id])
}

export function browserAlertsEnabled(): boolean {
  try { return localStorage.getItem(BROWSER_ALERTS_KEY) === 'on' } catch { return false }
}
export function setBrowserAlertsEnabled(on: boolean) {
  try { localStorage.setItem(BROWSER_ALERTS_KEY, on ? 'on' : 'off') } catch { /* ignore */ }
  window.dispatchEvent(new Event(PREF_EVENT))
}
export function onAlertPrefsChange(fn: () => void): () => void {
  window.addEventListener(PREF_EVENT, fn)
  window.addEventListener('storage', fn)
  return () => {
    window.removeEventListener(PREF_EVENT, fn)
    window.removeEventListener('storage', fn)
  }
}

/** Show a system notification only if the user opted in AND permission is granted. Never asks. */
export function showBrowserAlert(alert: Pick<CompetitionAlert, 'id' | 'game_id' | 'court_name' | 'title'>): boolean {
  if (typeof Notification === 'undefined') return false
  if (!browserAlertsEnabled() || Notification.permission !== 'granted') return false
  try {
    const n = new Notification('🔴 LIVE · ' + alertHeadline(alert), {
      body: 'Tap to watch the live stats.',
      tag: 'goodstat-live-' + alert.id,
    })
    n.onclick = () => {
      try { window.focus(); window.location.assign('/games/' + alert.game_id) } catch { /* ignore */ }
    }
    return true
  } catch {
    return false
  }
}

const LIVE_ALERTS_PROMPT_DISMISSED_KEY = 'goodstat-live-alerts-prompt-dismissed'

export function isLiveAlertsPromptDismissed(): boolean {
  try { return localStorage.getItem(LIVE_ALERTS_PROMPT_DISMISSED_KEY) === '1' } catch { return false }
}

export function dismissLiveAlertsPrompt() {
  try { localStorage.setItem(LIVE_ALERTS_PROMPT_DISMISSED_KEY, '1') } catch { /* ignore */ }
  window.dispatchEvent(new Event(PREF_EVENT))
}

/** Show the live-alerts opt-in prompt once, only after the user has followed at least one thing. */
export function shouldShowLiveAlertsPrompt(activeFollowCount: number): boolean {
  if (activeFollowCount <= 0) return false
  if (isLiveAlertsPromptDismissed()) return false
  if (browserAlertsEnabled()) return false
  return true
}
