import { useEffect, useRef } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { CompetitionCheckin } from '../lib/types'
import { DEFAULT_COURT_CENTER, formatEtaDuration } from '../lib/competitionMap'

export interface CourtMapViewProps {
  courtLat: number | null
  courtLng: number | null
  courtName?: string | null
  checkins?: readonly CompetitionCheckin[]
  /** When provided, clicking/tapping the map drops or moves the court pin. */
  onPickLocation?: (lat: number, lng: number) => void
  heightClass?: string
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function makeCourtIcon(): L.DivIcon {
  return L.divIcon({
    className: 'gs-map-pin-wrapper',
    html: '<div class="gs-court-pin" title="Court"><span>🏀</span></div>',
    iconSize: [34, 34],
    iconAnchor: [17, 34],
    popupAnchor: [0, -30],
  })
}

function makePlayerIcon(c: CompetitionCheckin): L.DivIcon {
  const initials = c.player_name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() ?? '')
    .join('') || 'P'
  const statusClass =
    c.status === 'arrived'
      ? 'gs-player-pin--arrived'
      : c.status === 'en_route'
        ? 'gs-player-pin--enroute'
        : 'gs-player-pin--idle'
  const eta = c.status === 'arrived' ? 'Here' : c.eta_minutes != null ? c.eta_minutes + 'm' : ''
  return L.divIcon({
    className: 'gs-map-pin-wrapper',
    html:
      '<div class="gs-player-pin ' + statusClass + '">' +
      '<span class="gs-player-pin__init">' + escapeHtml(initials) + '</span>' +
      (eta ? '<span class="gs-player-pin__eta">' + escapeHtml(eta) + '</span>' : '') +
      '</div>',
    iconSize: [36, 36],
    iconAnchor: [18, 18],
    popupAnchor: [0, -18],
  })
}

export function CourtMapView({
  courtLat,
  courtLng,
  courtName,
  checkins = [],
  onPickLocation,
  heightClass = 'h-52',
}: CourtMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<L.Map | null>(null)
  const layerRef = useRef<L.LayerGroup | null>(null)
  const pickCbRef = useRef(onPickLocation)
  useEffect(() => { pickCbRef.current = onPickLocation }, [onPickLocation])

  useEffect(() => {
    const el = containerRef.current
    if (!el || mapRef.current) return
    // Guard against non-layout test environments (jsdom)
    if (typeof window === 'undefined' || navigator.userAgent.includes('jsdom')) return

    try {
      const centerLat = courtLat ?? DEFAULT_COURT_CENTER.lat
      const centerLng = courtLng ?? DEFAULT_COURT_CENTER.lng
      const map = L.map(el, {
        center: [centerLat, centerLng],
        zoom: 13,
        zoomControl: true,
        attributionControl: true,
      })

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap',
        maxZoom: 19,
      }).addTo(map)

      const layer = L.layerGroup().addTo(map)
      map.on('click', (e: L.LeafletMouseEvent) => {
        pickCbRef.current?.(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)))
      })

      mapRef.current = map
      layerRef.current = layer

      return () => {
        map.remove()
        mapRef.current = null
        layerRef.current = null
      }
    } catch {
      return undefined
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const map = mapRef.current
    const layer = layerRef.current
    if (!map || !layer) return

    layer.clearLayers()
    const points: [number, number][] = []

    if (courtLat != null && courtLng != null) {
      points.push([courtLat, courtLng])
      const label = escapeHtml(courtName?.trim() || 'Competition Court')
      L.marker([courtLat, courtLng], { icon: makeCourtIcon() })
        .bindPopup('<strong>' + label + '</strong><br/>Court location')
        .addTo(layer)
    }

    for (const c of checkins) {
      if (c.lat == null || c.lng == null) continue
      points.push([c.lat, c.lng])
      const etaLabel = formatEtaDuration(c.eta_minutes, c.status)
      const sideLabel = c.team_side === 'home' ? 'Home' : 'Away'
      L.marker([c.lat, c.lng], { icon: makePlayerIcon(c) })
        .bindPopup(
          '<strong>' + escapeHtml(c.player_name) + '</strong> (' + sideLabel + ')<br/>' +
          escapeHtml(c.status === 'arrived' ? 'Arrived at court' : etaLabel + ' away'),
        )
        .addTo(layer)
    }

    if (points.length === 1) {
      map.setView(points[0], 14, { animate: false })
    } else if (points.length > 1) {
      map.fitBounds(L.latLngBounds(points), { padding: [28, 28], maxZoom: 15, animate: false })
    }
  }, [courtLat, courtLng, courtName, checkins])

  return (
    <div
      className={'gs-leaflet-shell relative w-full overflow-hidden rounded-xl border border-line bg-surface ' + heightClass}
      data-testid="court-map-view"
      aria-label={onPickLocation ? 'Tap map to pin court location' : 'Competition court and player ETA map'}
    >
      <div ref={containerRef} className="h-full w-full" />
      {onPickLocation && (
        <span className="pointer-events-none absolute bottom-2 left-2 z-[400] rounded-full bg-bg/90 px-2.5 py-1 text-[10px] font-bold text-fg shadow-sm">
          Tap map to move pin
        </span>
      )}
    </div>
  )
}
