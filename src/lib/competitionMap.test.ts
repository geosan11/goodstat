import { describe, expect, it, vi } from 'vitest'
import {
  buildGoogleMapsDirectionsUrl,
  calculateLeaveByTime,
  estimateTravelMinutes,
  fetchOsrmRoute,
  filterVisibleCheckins,
  formatEtaDuration,
  haversineDistanceKm,
  isNearCourt,
  shouldRefreshCheckin,
} from './competitionMap'
import type { CompetitionCheckin } from './types'

const ROWE_PARK = { lat: 6.5095, lng: 3.3711 }
const VICTORIA_ISLAND = { lat: 6.4281, lng: 3.4219 }

function mkCheckin(partial: Partial<CompetitionCheckin> & { id: string; team_side: 'home' | 'away'; player_name: string }): CompetitionCheckin {
  return {
    game_id: 'g1',
    player_id: null,
    user_id: partial.id + '-user',
    lat: 6.52,
    lng: 3.38,
    eta_minutes: 25,
    distance_km: 5,
    status: 'en_route',
    sharing_consented: true,
    created_at: '2026-12-25T07:00:00.000Z',
    updated_at: '2026-12-25T07:00:00.000Z',
    ...partial,
  }
}

describe('competitionMap pure logic', () => {
  it('applies Lagos/Nigeria traffic multipliers (Light +25%, Typical +50%, Heavy +80%)', () => {
    // 10 km at 30 km/h = 20 min base
    expect(estimateTravelMinutes(10, 'light')).toBe(25)
    expect(estimateTravelMinutes(10, 'typical')).toBe(30)
    expect(estimateTravelMinutes(10, 'heavy')).toBe(36)
    expect(estimateTravelMinutes(0.02, 'heavy')).toBe(0)
  })

  it('uses OSRM route duration with traffic buffer and falls back to Haversine offline', async () => {
    const mockOk = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ code: 'Ok', routes: [{ duration: 1200, distance: 10500 }] }), // 20 min raw
    }) as unknown as typeof fetch

    const osrm = await fetchOsrmRoute(VICTORIA_ISLAND.lat, VICTORIA_ISLAND.lng, ROWE_PARK.lat, ROWE_PARK.lng, 'heavy', mockOk)
    expect(osrm.source).toBe('osrm')
    expect(osrm.etaMinutes).toBe(36) // 20 * 1.8
    expect(osrm.distanceKm).toBe(10.5)

    const mockFail = vi.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch
    const fallback = await fetchOsrmRoute(VICTORIA_ISLAND.lat, VICTORIA_ISLAND.lng, ROWE_PARK.lat, ROWE_PARK.lng, 'typical', mockFail)
    expect(fallback.source).toBe('fallback')
    expect(fallback.distanceKm).toBeGreaterThan(8)
    expect(fallback.etaMinutes).toBeGreaterThan(20)
  })

  it('calculates leave-by countdown accurately', () => {
    const tipOff = '2026-12-25T08:00:00.000Z'
    // 35 min ETA + 20 min early buffer => leave by 07:05:00Z
    const nowEarly = Date.parse('2026-12-25T06:43:00.000Z') // 22 min before 07:05
    const r1 = calculateLeaveByTime(tipOff, 35, 20, nowEarly)
    expect(r1.leaveByIso).toBe('2026-12-25T07:05:00.000Z')
    expect(r1.minutesUntilLeave).toBe(22)
    expect(r1.status).toBe('on_track')
    expect(r1.statusLabel).toBe('Leave in 22 min')

    const nowLeave = Date.parse('2026-12-25T07:03:00.000Z')
    expect(calculateLeaveByTime(tipOff, 35, 20, nowLeave).statusLabel).toBe('Leave now')

    const nowLate = Date.parse('2026-12-25T07:15:00.000Z')
    const rLate = calculateLeaveByTime(tipOff, 35, 20, nowLate)
    expect(rLate.status).toBe('late')
    expect(rLate.statusLabel).toBe('Running 10 min late')

    const rArrived = calculateLeaveByTime(tipOff, 0, 20, nowLate, true)
    expect(rArrived.status).toBe('arrived')
    expect(rArrived.statusLabel).toBe('Arrived at court')
  })

  it('detects near-court arrival within 200m radius', () => {
    expect(isNearCourt(ROWE_PARK.lat, ROWE_PARK.lng, ROWE_PARK.lat + 0.0005, ROWE_PARK.lng)).toBe(true)
    expect(isNearCourt(VICTORIA_ISLAND.lat, VICTORIA_ISLAND.lng, ROWE_PARK.lat, ROWE_PARK.lng)).toBe(false)
    expect(haversineDistanceKm(ROWE_PARK.lat, ROWE_PARK.lng, ROWE_PARK.lat, ROWE_PARK.lng)).toBe(0)
  })

  it('formats ETA durations and Google Maps handoff URLs cleanly', () => {
    expect(formatEtaDuration(20)).toBe('20 min')
    expect(formatEtaDuration(60)).toBe('1 hr')
    expect(formatEtaDuration(65)).toBe('1 hr 05 min')
    expect(formatEtaDuration(0, 'arrived')).toBe('Arrived')
    expect(buildGoogleMapsDirectionsUrl(6.5095, 3.3711)).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=6.5095%2C3.3711&travelmode=driving',
    )
  })

  it('throttles redundant refreshes (<500m and <3min) to save battery & API calls', () => {
    const prev = { lat: 6.52, lng: 3.38, updated_at: '2026-12-25T07:00:00.000Z' }
    const oneMinLater = Date.parse('2026-12-25T07:01:00.000Z')
    const fourMinLater = Date.parse('2026-12-25T07:04:00.000Z')
    expect(shouldRefreshCheckin(prev, 6.5201, 3.3801, oneMinLater)).toBe(false)
    expect(shouldRefreshCheckin(prev, 6.53, 3.38, oneMinLater)).toBe(true) // >1km moved
    expect(shouldRefreshCheckin(prev, 6.5201, 3.3801, fourMinLater)).toBe(true) // >=3min
  })

  it('enforces strict role-scoped privacy: organizer sees all, team sees own side only, opposite team hidden', () => {
    const checkins = [
      mkCheckin({ id: 'c1', team_side: 'home', player_name: 'Tunde' }),
      mkCheckin({ id: 'c2', team_side: 'home', player_name: 'Chidi', status: 'arrived', eta_minutes: 0 }),
      mkCheckin({ id: 'c3', team_side: 'away', player_name: 'Emeka', eta_minutes: 35 }),
      mkCheckin({ id: 'c4', team_side: 'away', player_name: 'Kola', eta_minutes: 65 }),
    ]

    // Organizer sees all 4
    const org = filterVisibleCheckins(checkins, { userId: 'org', isOrganizer: true, teamSide: null })
    expect(org.map((c) => c.player_name)).toEqual(['Tunde', 'Chidi', 'Emeka', 'Kola'])

    // Home teammate / coach sees ONLY home
    const home = filterVisibleCheckins(checkins, { userId: 'c1-user', isOrganizer: false, teamSide: 'home' })
    expect(home.map((c) => c.player_name)).toEqual(['Tunde', 'Chidi'])

    // Away teammate / coach sees ONLY away (0 home players!)
    const away = filterVisibleCheckins(checkins, { userId: 'c3-user', isOrganizer: false, teamSide: 'away' })
    expect(away.map((c) => c.player_name)).toEqual(['Emeka', 'Kola'])

    // Anonymous sees nothing
    expect(filterVisibleCheckins(checkins, { userId: null, isOrganizer: false, teamSide: null })).toEqual([])
  })
})
