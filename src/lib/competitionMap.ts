import type { CheckinStatus, CompetitionCheckin, Side, TrafficLevel } from './types'

export const TRAFFIC_MULTIPLIERS: Record<TrafficLevel, number> = {
  light: 1.25,
  typical: 1.5,
  heavy: 1.8,
}

export const TRAFFIC_LABELS: Record<TrafficLevel, string> = {
  light: 'Light (+25%)',
  typical: 'Typical (+50%)',
  heavy: 'Heavy (+80%)',
}

export const ARRIVAL_BUFFER_PRESETS = [15, 20, 30] as const
export const DEFAULT_ARRIVAL_BUFFER_MINS = 20
export const DEFAULT_TRAFFIC_LEVEL: TrafficLevel = 'typical'

/** Lagos, Nigeria default center for court map picker when GPS is not yet granted. */
export const DEFAULT_COURT_CENTER = { lat: 6.5244, lng: 3.3792 } as const

export const REFRESH_MIN_DISTANCE_METERS = 500
export const REFRESH_MIN_INTERVAL_MS = 3 * 60 * 1000
export const COURT_ARRIVAL_RADIUS_METERS = 200

const EARTH_RADIUS_KM = 6371
const FALLBACK_URBAN_KMH = 30

export function normalizeTrafficLevel(value: unknown): TrafficLevel {
  return value === 'light' || value === 'typical' || value === 'heavy' ? value : DEFAULT_TRAFFIC_LEVEL
}

export function normalizeArrivalBuffer(value: unknown): number {
  const n = Math.round(Number(value))
  if (!Number.isFinite(n) || n < 0) return DEFAULT_ARRIVAL_BUFFER_MINS
  return Math.min(180, n)
}

/** Great-circle Haversine distance in kilometers. */
export function haversineDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2)
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
  return EARTH_RADIUS_KM * c
}

/** True when the player's coordinates are within radiusMeters (default 200m) of the court pin. */
export function isNearCourt(
  lat: number,
  lng: number,
  courtLat: number,
  courtLng: number,
  radiusMeters = COURT_ARRIVAL_RADIUS_METERS,
): boolean {
  return haversineDistanceKm(lat, lng, courtLat, courtLng) * 1000 <= radiusMeters
}

/** Fallback travel time estimate using distance and Lagos/Nigeria traffic multiplier. */
export function estimateTravelMinutes(distanceKm: number, trafficLevel: TrafficLevel = DEFAULT_TRAFFIC_LEVEL): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0.05) return 0
  const baseMinutes = (distanceKm / FALLBACK_URBAN_KMH) * 60
  const mult = TRAFFIC_MULTIPLIERS[normalizeTrafficLevel(trafficLevel)]
  return Math.max(1, Math.ceil(baseMinutes * mult))
}

export interface RouteEstimate {
  etaMinutes: number
  distanceKm: number
  source: 'osrm' | 'fallback'
}

/**
 * Free OpenStreetMap OSRM driving ETA with configurable Lagos/Nigeria traffic buffer.
 * Gracefully falls back to Haversine urban estimate if offline or OSRM fails.
 */
export async function fetchOsrmRoute(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number,
  trafficLevel: TrafficLevel = DEFAULT_TRAFFIC_LEVEL,
  fetchImpl: typeof fetch = fetch,
): Promise<RouteEstimate> {
  const level = normalizeTrafficLevel(trafficLevel)
  const mult = TRAFFIC_MULTIPLIERS[level]
  const fallbackDist = Number(haversineDistanceKm(fromLat, fromLng, toLat, toLng).toFixed(2))

  if (fallbackDist <= 0.05) {
    return { etaMinutes: 0, distanceKm: fallbackDist, source: 'fallback' }
  }

  const url =
    'https://router.project-osrm.org/route/v1/driving/' +
    encodeURIComponent(fromLng + ',' + fromLat + ';' + toLng + ',' + toLat) +
    '?overview=false'

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), 6000) : null

  try {
    const res = await fetchImpl(url, controller ? { signal: controller.signal } : undefined)
    if (!res.ok) throw new Error('OSRM HTTP ' + res.status)
    const data = (await res.json()) as {
      code?: string
      routes?: { duration?: number; distance?: number }[]
    }
    const route = data?.routes?.[0]
    if (route && typeof route.duration === 'number' && Number.isFinite(route.duration) && route.duration >= 0) {
      const distKm = typeof route.distance === 'number' && Number.isFinite(route.distance)
        ? Number((route.distance / 1000).toFixed(2))
        : fallbackDist
      const etaMinutes = Math.max(1, Math.ceil((route.duration / 60) * mult))
      return { etaMinutes, distanceKm: distKm, source: 'osrm' }
    }
  } catch {
    // Graceful fallback below
  } finally {
    if (timer) clearTimeout(timer)
  }

  return {
    etaMinutes: estimateTravelMinutes(fallbackDist, level),
    distanceKm: fallbackDist,
    source: 'fallback',
  }
}

export interface PlaceSearchResult {
  name: string
  address: string
  lat: number
  lng: number
}

/** Free OpenStreetMap Nominatim place search for picking court locations by name/area. */
export async function searchCourtPlace(
  query: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PlaceSearchResult[]> {
  const q = query.trim()
  if (q.length < 2) return []
  const url =
    'https://nominatim.openstreetmap.org/search?format=json&limit=4&addressdetails=0&q=' +
    encodeURIComponent(q)
  try {
    const res = await fetchImpl(url, { headers: { Accept: 'application/json' } })
    if (!res.ok) return []
    const items = (await res.json()) as { display_name?: string; lat?: string; lon?: string }[]
    if (!Array.isArray(items)) return []
    return items
      .map((it) => {
        const lat = Number(it.lat)
        const lng = Number(it.lon)
        const full = (it.display_name ?? '').trim()
        const name = full.split(',')[0]?.trim() || q
        return { name, address: full, lat, lng }
      })
      .filter((it) => Number.isFinite(it.lat) && Number.isFinite(it.lng))
  } catch {
    return []
  }
}

/** Human-friendly ETA duration: "20 min", "1 hr 05 min", "Arrived". */
export function formatEtaDuration(minutes: number | null | undefined, status?: CheckinStatus): string {
  if (status === 'arrived') return 'Arrived'
  if (minutes == null || !Number.isFinite(minutes)) return 'ETA pending'
  const rounded = Math.max(0, Math.round(minutes))
  if (rounded === 0) return 'Arriving now'
  if (rounded < 60) return rounded + ' min'
  const h = Math.floor(rounded / 60)
  const rem = rounded % 60
  return rem === 0 ? h + ' hr' : h + ' hr ' + String(rem).padStart(2, '0') + ' min'
}

export interface LeaveByResult {
  leaveByIso: string | null
  minutesUntilLeave: number | null
  status: 'arrived' | 'on_track' | 'leave_now' | 'late' | 'unscheduled'
  statusLabel: string
}

/**
 * Calculates when a player must leave home to arrive arrivalBufferMins before tip-off.
 */
export function calculateLeaveByTime(
  scheduledStartAt: string | null | undefined,
  etaMinutes: number | null | undefined,
  arrivalBufferMins = DEFAULT_ARRIVAL_BUFFER_MINS,
  nowMs = Date.now(),
  arrived = false,
): LeaveByResult {
  if (arrived) {
    return {
      leaveByIso: null,
      minutesUntilLeave: 0,
      status: 'arrived',
      statusLabel: 'Arrived at court',
    }
  }
  if (!scheduledStartAt || etaMinutes == null || !Number.isFinite(etaMinutes)) {
    return {
      leaveByIso: null,
      minutesUntilLeave: null,
      status: 'unscheduled',
      statusLabel: 'Check in to calculate leave-by time',
    }
  }
  const tipOffMs = Date.parse(scheduledStartAt)
  if (!Number.isFinite(tipOffMs)) {
    return {
      leaveByIso: null,
      minutesUntilLeave: null,
      status: 'unscheduled',
      statusLabel: 'Set tip-off time to see leave-by',
    }
  }
  const buffer = normalizeArrivalBuffer(arrivalBufferMins)
  const leaveByMs = tipOffMs - (Math.max(0, Math.round(etaMinutes)) + buffer) * 60_000
  const leaveByIso = new Date(leaveByMs).toISOString()
  const minutesUntilLeave = Math.round((leaveByMs - nowMs) / 60_000)

  if (minutesUntilLeave > 5) {
    return {
      leaveByIso,
      minutesUntilLeave,
      status: 'on_track',
      statusLabel: 'Leave in ' + formatEtaDuration(minutesUntilLeave),
    }
  }
  if (minutesUntilLeave >= -2) {
    return {
      leaveByIso,
      minutesUntilLeave,
      status: 'leave_now',
      statusLabel: 'Leave now',
    }
  }
  return {
    leaveByIso,
    minutesUntilLeave,
    status: 'late',
    statusLabel: 'Running ' + formatEtaDuration(Math.abs(minutesUntilLeave)) + ' late',
  }
}

/** 1-tap Google Maps turn-by-turn live-traffic handoff URL (free, no API key). */
export function buildGoogleMapsDirectionsUrl(lat: number, lng: number, _label?: string | null): string {
  void _label
  return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(lat + ',' + lng) + '&travelmode=driving'
}

/** True if enough distance (>=500m) or time (>=3min) has elapsed to warrant an ETA refresh. */
export function shouldRefreshCheckin(
  prev: Pick<CompetitionCheckin, 'lat' | 'lng' | 'updated_at'> | null | undefined,
  nextLat: number,
  nextLng: number,
  nowMs = Date.now(),
): boolean {
  if (!prev || prev.lat == null || prev.lng == null) return true
  const movedMeters = haversineDistanceKm(prev.lat, prev.lng, nextLat, nextLng) * 1000
  if (movedMeters >= REFRESH_MIN_DISTANCE_METERS) return true
  const prevMs = Date.parse(prev.updated_at)
  if (!Number.isFinite(prevMs)) return true
  return nowMs - prevMs >= REFRESH_MIN_INTERVAL_MS
}

export interface CheckinViewer {
  userId: string | null
  isOrganizer: boolean
  /** The viewer's team side ('home' | 'away') as player or coach; null if unassigned. */
  teamSide: Side | null
}

/**
 * Strict role-scoped visibility filter (mirrors Supabase RLS in 0010_competition_location.sql):
 *  - Organizer sees ALL players (home + away).
 *  - Teammate or coach on a side sees ONLY their own team's players.
 *  - Opposite team NEVER sees the other team's coordinates, pins, or ETAs.
 */
export function filterVisibleCheckins(
  checkins: readonly CompetitionCheckin[],
  viewer: CheckinViewer,
): CompetitionCheckin[] {
  if (viewer.isOrganizer) return [...checkins]
  if (viewer.teamSide) {
    return checkins.filter((c) => c.team_side === viewer.teamSide)
  }
  if (viewer.userId) {
    return checkins.filter((c) => c.user_id === viewer.userId)
  }
  return []
}

/** Format an ISO timestamp as a compact local time string like "8:00 AM". */
export function formatShortClockTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}
