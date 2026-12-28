import {
  db, getStatClaimByTokenLocal, markStatClaimClaimedLocal, newId, nowIso,
  saveProfileLocal, saveStatClaimLocal, type LocalGame, type LocalGameEvent, type LocalGamePlayer,
} from '../db/dexie'
import { boxScores } from './stats'
import { computeGameMvpId, GOODSTAT_SHARE_URL } from './shareCards'
import { positionPill } from './gamePosition'
import { normalizeHandle } from './invites'
import { getSupabase } from './supabase'
import type { EventType, Game, GameEvent, GamePlayer, Position, StatClaim, StatClaimSnapshot } from './types'

export interface ClaimUrlPayload {
  v: 1
  t: string
  g: string
  p: string
  n: string
  c: string | null
  gt: string | null
  d: string
  s: StatClaimSnapshot
}

const TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'

/** Generates an 18-char URL-safe unguessable claim token. */
export function generateClaimToken(length = 18): string {
  const bytes = new Uint8Array(length)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  let out = ''
  for (let i = 0; i < length; i++) out += TOKEN_ALPHABET[bytes[i] % TOKEN_ALPHABET.length]
  return out
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function fromBase64Url(encoded: string): string | null {
  try {
    const padded = encoded.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((encoded.length + 3) % 4)
    const bin = atob(padded)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return new TextDecoder().decode(bytes)
  } catch {
    return null
  }
}

export function encodeClaimPayload(
  claim: Pick<StatClaim, 'token' | 'game_id' | 'player_id' | 'player_name' | 'court_name' | 'game_title' | 'game_date' | 'stats_snapshot'>,
): string {
  const payload: ClaimUrlPayload = {
    v: 1,
    t: claim.token,
    g: claim.game_id,
    p: claim.player_id,
    n: claim.player_name,
    c: claim.court_name,
    gt: claim.game_title,
    d: claim.game_date,
    s: claim.stats_snapshot,
  }
  return toBase64Url(JSON.stringify(payload))
}

export function decodeClaimPayload(encoded: string | null | undefined): StatClaim | null {
  if (!encoded || encoded.length > 4096) return null
  const json = fromBase64Url(encoded)
  if (!json) return null
  try {
    const raw = JSON.parse(json) as Partial<ClaimUrlPayload>
    if (raw.v !== 1 || typeof raw.t !== 'string' || typeof raw.n !== 'string' || !raw.s || typeof raw.s !== 'object') {
      return null
    }
    const s = raw.s as Partial<StatClaimSnapshot>
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0)
    const snapshot: StatClaimSnapshot = {
      pts: num(s.pts),
      reb: num(s.reb),
      ...(s.oreb !== undefined ? { oreb: num(s.oreb) } : {}),
      ...(s.dreb !== undefined ? { dreb: num(s.dreb) } : {}),
      ast: num(s.ast),
      stl: num(s.stl),
      blk: num(s.blk),
      tov: num(s.tov),
      pf: num(s.pf),
      fgm: num(s.fgm),
      fga: num(s.fga),
      tpm: num(s.tpm),
      tpa: num(s.tpa),
      ftm: num(s.ftm),
      fta: num(s.fta),
      side: s.side === 'away' ? 'away' : 'home',
      home_score: num(s.home_score),
      away_score: num(s.away_score),
      home_label: typeof s.home_label === 'string' && s.home_label.trim() ? s.home_label : 'Home',
      away_label: typeof s.away_label === 'string' && s.away_label.trim() ? s.away_label : 'Away',
      position: typeof s.position === 'string' ? s.position : null,
      jersey_number: typeof s.jersey_number === 'number' && Number.isFinite(s.jersey_number) ? s.jersey_number : null,
      is_mvp: Boolean(s.is_mvp),
    }
    const gameDate = typeof raw.d === 'string' && raw.d ? raw.d : nowIso()
    return {
      id: 'url-' + raw.t,
      token: raw.t,
      game_id: typeof raw.g === 'string' && raw.g ? raw.g : newId(),
      player_id: typeof raw.p === 'string' && raw.p ? raw.p : newId(),
      player_name: raw.n.trim() || 'Player',
      court_name: typeof raw.c === 'string' ? raw.c : null,
      game_title: typeof raw.gt === 'string' ? raw.gt : null,
      game_date: gameDate,
      stats_snapshot: snapshot,
      created_by: 'statman',
      claimed_by_user_id: null,
      claimed_player_id: null,
      claimed_at: null,
      created_at: gameDate,
      updated_at: gameDate,
    }
  } catch {
    return null
  }
}

export function buildClaimUrl(claim: StatClaim, origin?: string): string {
    const base = (origin && origin.startsWith('http') ? origin : GOODSTAT_SHARE_URL).replace(/\/+$/, '')
  const encoded = encodeClaimPayload(claim)
  return `${base}/claim/${encodeURIComponent(claim.token)}?p=${encoded}`
}

export function buildClaimWhatsAppMessage(claim: StatClaim, claimUrl: string): string {
  const s = claim.stats_snapshot
  const parts: string[] = [`${s.pts} PTS`]
  if (s.reb > 0) parts.push(`${s.reb} REB`)
  if (s.ast > 0) parts.push(`${s.ast} AST`)
  if (s.stl > 0 && parts.length < 3) parts.push(`${s.stl} STL`)
  if (s.blk > 0 && parts.length < 3) parts.push(`${s.blk} BLK`)
  const court = claim.court_name?.trim() || 'the court'
  return `You dropped ${parts.join(', ')} at ${court} today 🔥 Claim your verified goodStat card before it's gone: ${claimUrl}`
}

export async function createGameStatClaim(opts: {
  game: Game
  player: GamePlayer
  players: GamePlayer[]
  events: GameEvent[]
  homeLabel: string
  awayLabel: string
  createdBy: string
}): Promise<StatClaim> {
  const boxes = boxScores(opts.events, opts.players.map((p) => p.id))
  const box = boxes.get(opts.player.id)
  const mvpId = computeGameMvpId(opts.players, boxes)
  const pos = positionPill(opts.player.jersey_number)

  const snapshot: StatClaimSnapshot = {
    pts: box?.pts ?? 0,
    reb: box?.reb ?? 0,
    oreb: box?.reb_off ?? 0,
    dreb: box?.reb_def ?? 0,
    ast: box?.ast ?? 0,
    stl: box?.stl ?? 0,
    blk: box?.blk ?? 0,
    tov: box?.tov ?? 0,
    pf: box?.pf ?? 0,
    fgm: box?.fgm ?? 0,
    fga: box?.fga ?? 0,
    tpm: box?.tpm ?? 0,
    tpa: box?.tpa ?? 0,
    ftm: box?.ftm ?? 0,
    fta: box?.fta ?? 0,
    side: opts.player.side,
    home_score: opts.game.home_score,
    away_score: opts.game.away_score,
    home_label: opts.homeLabel,
    away_label: opts.awayLabel,
    position: pos ?? null,
    jersey_number: opts.player.jersey_number,
    is_mvp: mvpId === opts.player.id && (box?.pts ?? 0) > 0,
  }

  return saveStatClaimLocal({
    token: generateClaimToken(),
    game_id: opts.game.id,
    player_id: opts.player.id,
    player_name: opts.player.guest_name?.trim() || 'Player',
    court_name: opts.game.venue_name?.trim() || opts.game.court_name?.trim() || null,
    game_title: opts.game.title ?? null,
    game_date: opts.game.played_at,
    stats_snapshot: snapshot,
    created_by: opts.createdBy,
  })
}

export interface ResolvedClaim {
  claim: StatClaim
  source: 'local' | 'remote' | 'url_payload'
}

/**
 * Resolves a stat claim token across local Dexie, Supabase RPC (when online),
 * and the offline base64url ?p= fallback payload.
 */
export async function resolveStatClaim(
  token: string,
  encodedPayload: string | null,
): Promise<ResolvedClaim | null> {
  const local = await getStatClaimByTokenLocal(token)

  // Try authoritative remote lookup when Supabase is configured & browser is online
  const sb = getSupabase()
  if (sb && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
    try {
      const { data, error } = await sb.rpc('get_stat_claim_by_token', { p_token: token })
      if (!error && Array.isArray(data) && data.length > 0) {
        const remote = data[0] as StatClaim
        return { claim: remote, source: 'remote' }
      }
    } catch {
      // Offline or migration 0015 not applied yet — fall back cleanly.
    }
  }

  if (local) return { claim: local, source: 'local' }

  const fromUrl = decodeClaimPayload(encodedPayload)
  if (fromUrl && fromUrl.token === token) {
    return { claim: fromUrl, source: 'url_payload' }
  }

  return null
}

function expandSnapshotEvents(
  claim: StatClaim,
  gameId: string,
  gamePlayerId: string,
  recordedBy: string,
): LocalGameEvent[] {
  const s = claim.stats_snapshot
  const fg2m = Math.max(0, s.fgm - s.tpm)
  const fg2Miss = Math.max(0, (s.fga - s.tpa) - fg2m)
  const fg3Miss = Math.max(0, s.tpa - s.tpm)
  const ftMiss = Math.max(0, s.fta - s.ftm)

  const hasRebSplit = s.oreb !== undefined || s.dreb !== undefined
  const oreb = hasRebSplit ? Math.max(0, s.oreb ?? 0) : 0
  const dreb = hasRebSplit ? Math.max(0, s.dreb ?? 0) + Math.max(0, s.reb - oreb - Math.max(0, s.dreb ?? 0)) : s.reb

  const counts: [EventType, number][] = [
    ['fg2_made', fg2m],
    ['fg2_miss', fg2Miss],
    ['fg3_made', s.tpm],
    ['fg3_miss', fg3Miss],
    ['ft_made', s.ftm],
    ['ft_miss', ftMiss],
    ['reb_off', oreb],
    ['reb_def', dreb],
    ['ast', s.ast],
    ['stl', s.stl],
    ['blk', s.blk],
    ['tov', s.tov],
    ['pf', s.pf],
  ]

  const ts = claim.game_date || nowIso()
  const out: LocalGameEvent[] = []
  let idx = 0
  for (const [eventType, n] of counts) {
    for (let i = 0; i < n; i++) {
      idx++
      out.push({
        id: newId(),
        client_id: `claim:${claim.token}:${idx}`,
        game_id: gameId,
        game_player_id: gamePlayerId,
        event_type: eventType,
        occurred_at: ts,
        voided: false,
        recorded_by: recordedBy,
        period: 1,
        created_at: ts,
        updated_at: ts,
        _dirty: 0,
      })
    }
  }
  return out
}

export interface ClaimReceiptResult {
  status: 'claimed' | 'already_claimed'
  claim: StatClaim
  game: Game
  player: GamePlayer
  events: GameEvent[]
}

/**
 * Claims an unclaimed stat receipt into the recipient's local player profile + Dexie game log
 * (and calls the atomic Supabase claim_stat_token RPC when signed in).
 */
export async function claimStatReceipt(opts: {
  claim: StatClaim
  userId: string
  displayName?: string
  handle?: string
  position?: Position | ''
  isSignedIn?: boolean
}): Promise<ClaimReceiptResult> {
  const { claim, userId } = opts
  const existingLocal = await getStatClaimByTokenLocal(claim.token)
  const currentClaim = existingLocal ?? claim

  if (currentClaim.claimed_by_user_id && currentClaim.claimed_by_user_id !== userId) {
    const fallbackGame = buildSyntheticGame(currentClaim, userId)
    const fallbackPlayer = buildSyntheticPlayer(currentClaim, fallbackGame.id, currentClaim.claimed_by_user_id)
    return {
      status: 'already_claimed',
      claim: currentClaim,
      game: fallbackGame,
      player: fallbackPlayer,
      events: expandSnapshotEvents(currentClaim, fallbackGame.id, fallbackPlayer.id, userId),
    }
  }

  // Try remote atomic claim first when signed in so double-claims fail authoritatively.
  if (opts.isSignedIn) {
    const sb = getSupabase()
    if (sb && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      try {
        const { error } = await sb.rpc('claim_stat_token', {
          p_token: currentClaim.token,
          p_claimed_player_id: currentClaim.player_id,
        })
        if (error && /already_claimed/i.test(error.message)) {
          const fallbackGame = buildSyntheticGame(currentClaim, userId)
          const fallbackPlayer = buildSyntheticPlayer(currentClaim, fallbackGame.id, 'other')
          return {
            status: 'already_claimed',
            claim: { ...currentClaim, claimed_by_user_id: currentClaim.claimed_by_user_id ?? 'other' },
            game: fallbackGame,
            player: fallbackPlayer,
            events: expandSnapshotEvents(currentClaim, fallbackGame.id, fallbackPlayer.id, userId),
          }
        }
      } catch {
        // Offline or migration 0015 not applied yet — proceed with local claim.
      }
    }
  }

  // 1. Update or create local player profile
  const ts = nowIso()
  const prevProfile = await db.profiles.get(userId)
  const cleanName = (opts.displayName ?? '').trim() || prevProfile?.display_name || currentClaim.player_name
  const cleanHandle = opts.handle?.trim() ? normalizeHandle(opts.handle) : prevProfile?.handle ?? null
  const cleanPos = opts.position ? opts.position : prevProfile?.position ?? null

  await saveProfileLocal({
    id: userId,
    handle: cleanHandle,
    display_name: cleanName,
    position: cleanPos,
    jersey_number: prevProfile?.jersey_number ?? currentClaim.stats_snapshot.jersey_number ?? null,
    height_cm: prevProfile?.height_cm ?? null,
    bio: prevProfile?.bio ?? null,
    avatar_url: prevProfile?.avatar_url ?? null,
    plan_tier: prevProfile?.plan_tier ?? 'free',
    subscription_status: prevProfile?.subscription_status ?? 'free',
    paystack_customer_code: prevProfile?.paystack_customer_code ?? null,
    paystack_subscription_code: prevProfile?.paystack_subscription_code ?? null,
    subscription_updated_at: prevProfile?.subscription_updated_at ?? null,
    created_at: prevProfile?.created_at ?? ts,
    updated_at: ts,
  })

  // 2. Link existing local game_player OR import the verified game receipt into Dexie
  let game = await db.games.get(currentClaim.game_id)
  let player = await db.game_players.get(currentClaim.player_id)
  let events: GameEvent[] = []

  if (game && player) {
    const linked: LocalGamePlayer = {
      ...player,
      user_id: userId,
      guest_name: cleanName,
      updated_at: ts,
      _dirty: 1,
    }
    await db.game_players.put(linked)
    player = linked
    events = await db.game_events.where('game_id').equals(game.id).toArray()
  } else {
    const importedGame = buildSyntheticGame(currentClaim, userId)
    const importedPlayer = buildSyntheticPlayer(currentClaim, importedGame.id, userId, cleanName)
    const importedEvents = expandSnapshotEvents(currentClaim, importedGame.id, importedPlayer.id, userId)

    await db.transaction('rw', db.games, db.game_players, db.game_events, async () => {
      await db.games.put(importedGame)
      await db.game_players.put(importedPlayer)
      for (const ev of importedEvents) {
        const exists = await db.game_events.where('client_id').equals(ev.client_id).first()
        if (!exists) await db.game_events.add(ev)
      }
    })
    game = importedGame
    player = importedPlayer
    events = importedEvents
  }

  // 3. Mark claim claimed locally
  const updatedClaim = await markStatClaimClaimedLocal(currentClaim, userId, player.id)

  return {
    status: 'claimed',
    claim: updatedClaim,
    game,
    player,
    events,
  }
}

function buildSyntheticGame(claim: StatClaim, userId: string): LocalGame {
  const s = claim.stats_snapshot
  const ts = claim.game_date || nowIso()
  return {
    id: claim.game_id,
    created_by: claim.created_by === 'statman' ? userId : claim.created_by,
    team_id: null,
    title: claim.game_title || 'Claimed Run',
    court_name: claim.court_name,
    venue_name: claim.court_name,
    played_at: ts,
    status: 'completed',
    verification_status: 'self_logged',
    home_score: s.home_score,
    away_score: s.away_score,
    home_label: s.home_label,
    away_label: s.away_label,
    created_at: ts,
    updated_at: ts,
    _dirty: 0,
  }
}

function buildSyntheticPlayer(
  claim: StatClaim,
  gameId: string,
  userId: string,
  displayName?: string,
): LocalGamePlayer {
  const s = claim.stats_snapshot
  const ts = claim.game_date || nowIso()
  return {
    id: claim.player_id,
    game_id: gameId,
    user_id: userId,
    guest_name: displayName || claim.player_name,
    side: s.side,
    jersey_number: s.jersey_number,
    on_court: true,
    avatar_url: null,
    created_at: ts,
    updated_at: ts,
    _dirty: 0,
  }
}
