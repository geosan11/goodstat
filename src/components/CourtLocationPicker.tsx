import { useState } from 'react'
import type { TrafficLevel } from '../lib/types'
import {
  ARRIVAL_BUFFER_PRESETS,
  DEFAULT_ARRIVAL_BUFFER_MINS,
  DEFAULT_TRAFFIC_LEVEL,
  TRAFFIC_LABELS,
  searchCourtPlace,
  type PlaceSearchResult,
} from '../lib/competitionMap'
import { CourtMapView } from './CourtMapView'

export interface CompetitionLocationDraft {
  is_competition: boolean
  venue_name: string
  venue_address: string
  venue_lat: number | null
  venue_lng: number | null
  scheduled_start_at: string | null
  arrival_buffer_mins: number
  traffic_level: TrafficLevel
}

export function isoToLocalDatetimeInput(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
    'T' + pad(d.getHours()) + ':' + pad(d.getMinutes())
  )
}

export function localDatetimeInputToIso(value: string): string | null {
  if (!value.trim()) return null
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return null
  return new Date(ms).toISOString()
}

export function emptyCompetitionDraft(initialCourtName = ''): CompetitionLocationDraft {
  return {
    is_competition: false,
    venue_name: initialCourtName,
    venue_address: '',
    venue_lat: null,
    venue_lng: null,
    scheduled_start_at: null,
    arrival_buffer_mins: DEFAULT_ARRIVAL_BUFFER_MINS,
    traffic_level: DEFAULT_TRAFFIC_LEVEL,
  }
}

const smallPill = (active: boolean) =>
  'min-h-9 rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-colors ' +
  (active ? 'border-[#6E0D25] bg-[#6E0D25] text-white' : 'border-line bg-surface text-fg')

export function CourtLocationPicker({
  value,
  onChange,
}: {
  value: CompetitionLocationDraft
  onChange: (next: CompetitionLocationDraft) => void
}) {
  const [searchText, setSearchText] = useState('')
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState<PlaceSearchResult[]>([])
  const [gpsMsg, setGpsMsg] = useState<string | null>(null)

  async function handleSearch() {
    if (searchText.trim().length < 2) return
    setSearching(true)
    setGpsMsg(null)
    try {
      const found = await searchCourtPlace(searchText)
      setResults(found)
      if (found.length === 0) setGpsMsg('No court matches found — tap the map directly to drop a pin.')
    } finally {
      setSearching(false)
    }
  }

  function handleUseGps() {
    setGpsMsg(null)
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsMsg('GPS not available on this device — tap the map to pin the court.')
      return
    }
    setGpsMsg('Getting GPS…')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        onChange({
          ...value,
          venue_lat: Number(pos.coords.latitude.toFixed(6)),
          venue_lng: Number(pos.coords.longitude.toFixed(6)),
        })
        setGpsMsg('Court pinned to current GPS.')
      },
      () => {
        setGpsMsg('Could not read GPS. Tap the map to drop the court pin.')
      },
      { enableHighAccuracy: true, timeout: 8000 },
    )
  }

  return (
    <div className="space-y-3 rounded-xl border border-line bg-surface p-3" data-testid="court-location-picker">
      <label className="flex cursor-pointer items-start gap-2.5">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 accent-[#6E0D25]"
          checked={value.is_competition}
          onChange={(e) => onChange({ ...value, is_competition: e.target.checked })}
          aria-label="Competition (compulsory location sharing)"
        />
        <span className="min-w-0 text-xs">
          <span className="block font-bold text-fg">Competition mode (compulsory location)</span>
          <span className="block text-[11px] text-muted">
            Players must share ETA with organizer &amp; their own team only. Opposite team stays hidden.
          </span>
        </span>
      </label>

      <div className="grid grid-cols-1 gap-2.5">
        <label className="block text-[11px] font-bold text-muted">
          Tip-off date &amp; time
          <input
            type="datetime-local"
            className="input mt-1 min-h-10 text-xs font-normal"
            aria-label="Tip-off time"
            value={isoToLocalDatetimeInput(value.scheduled_start_at)}
            onChange={(e) => onChange({ ...value, scheduled_start_at: localDatetimeInputToIso(e.target.value) })}
          />
        </label>

        <div className="space-y-1">
          <span className="block text-[11px] font-bold text-muted">Arrive early buffer</span>
          <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Early arrival buffer">
            {ARRIVAL_BUFFER_PRESETS.map((mins) => (
              <button
                key={mins}
                type="button"
                role="radio"
                aria-checked={value.arrival_buffer_mins === mins}
                onClick={() => onChange({ ...value, arrival_buffer_mins: mins })}
                className={smallPill(value.arrival_buffer_mins === mins)}
              >
                {mins} min early
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1">
          <span className="block text-[11px] font-bold text-muted">Traffic buffer (Lagos / Nigeria)</span>
          <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Traffic buffer">
            {(['light', 'typical', 'heavy'] as TrafficLevel[]).map((lvl) => (
              <button
                key={lvl}
                type="button"
                role="radio"
                aria-checked={value.traffic_level === lvl}
                onClick={() => onChange({ ...value, traffic_level: lvl })}
                className={smallPill(value.traffic_level === lvl)}
              >
                {TRAFFIC_LABELS[lvl].split(' ')[0]}
                <span className="block text-[10px] font-normal opacity-80">
                  {lvl === 'light' ? '+25%' : lvl === 'typical' ? '+50%' : '+80%'}
                </span>
              </button>
            ))}
          </div>
        </div>

        <label className="block text-[11px] font-bold text-muted">
          Court / Venue name
          <input
            type="text"
            className="input mt-1 min-h-10 text-xs font-normal"
            placeholder="e.g. Rowe Park, Yaba"
            aria-label="Court venue name"
            value={value.venue_name}
            onChange={(e) => onChange({ ...value, venue_name: e.target.value })}
          />
        </label>

        <div className="space-y-1.5">
          <span className="block text-[11px] font-bold text-muted">Pin court on OpenStreetMap ($0)</span>
          <div className="flex gap-1.5">
            <input
              type="text"
              className="input mt-0 min-h-9 min-w-0 flex-1 text-xs font-normal"
              placeholder="Search area (e.g. Rowe Park Lagos)"
              aria-label="Search court area"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void handleSearch()
                }
              }}
            />
            <button
              type="button"
              disabled={searching}
              onClick={() => void handleSearch()}
              className="btn-ghost min-h-9 shrink-0 px-2.5 text-xs font-bold"
            >
              {searching ? '…' : 'Find'}
            </button>
            <button
              type="button"
              onClick={handleUseGps}
              className="btn-ghost min-h-9 shrink-0 px-2.5 text-xs font-bold"
              title="Use current GPS"
            >
              GPS
            </button>
          </div>

          {results.length > 0 && (
            <ul className="space-y-1" aria-label="Court search matches">
              {results.map((r, idx) => (
                <li key={idx}>
                  <button
                    type="button"
                    onClick={() => {
                      onChange({
                        ...value,
                        venue_name: value.venue_name.trim() || r.name,
                        venue_address: r.address,
                        venue_lat: r.lat,
                        venue_lng: r.lng,
                      })
                      setResults([])
                      setGpsMsg(null)
                    }}
                    className="w-full rounded-lg border border-line bg-bg px-2.5 py-1.5 text-left text-[11px] hover:border-[#6E0D25]"
                  >
                    <span className="block truncate font-bold text-fg">{r.name}</span>
                    <span className="block truncate text-muted">{r.address}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {gpsMsg && <p className="text-[11px] text-muted">{gpsMsg}</p>}

          <CourtMapView
            courtLat={value.venue_lat}
            courtLng={value.venue_lng}
            courtName={value.venue_name}
            heightClass="h-44"
            onPickLocation={(lat, lng) => onChange({ ...value, venue_lat: lat, venue_lng: lng })}
          />

          <p className="text-[11px] text-muted" data-testid="picked-coords">
            {value.venue_lat != null && value.venue_lng != null
              ? 'Pinned: ' + value.venue_lat.toFixed(4) + ', ' + value.venue_lng.toFixed(4)
              : 'No pin yet — search an area, tap GPS, or tap the map.'}
          </p>
        </div>
      </div>
    </div>
  )
}
