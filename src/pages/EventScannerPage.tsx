import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { useAuth } from '../auth/AuthProvider'
import { BackButton } from '../components/BackButton'
import { db, getLocalUserId, redeemEventTicketLocal } from '../db/dexie'
import { matchesOrganizerInvite } from '../lib/events'
import { claimAndRefreshStaff, pendingCount, syncEventPassesNow } from '../lib/sync'
import {
  formatLagosTimestamp,
  matchesEventStaff,
  TICKET_TIER_LABELS,
  type OfflineValidationResult,
} from '../lib/tickets'
import type { ScanMode } from '../lib/types'

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>
}

export function EventScannerPage() {
  const { eventId } = useParams<{ eventId: string }>()
  const { user } = useAuth()
  const [localUid, setLocalUid] = useState<string | null>(null)
  const [mode, setMode] = useState<ScanMode>('gate')
  const [manualCode, setManualCode] = useState('')
  const [flash, setFlash] = useState<OfflineValidationResult | null>(null)
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraNote, setCameraNote] = useState<string | null>(null)
  const [syncBusy, setSyncBusy] = useState(false)
  const [syncMsg, setSyncMsg] = useState<string | null>(null)
  const [offlinePending, setOfflinePending] = useState(0)
  const [cameraSupported, setCameraSupported] = useState<boolean | null>(null)
  const [torchOn, setTorchOn] = useState(false)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 })

  useEffect(() => {
    void getLocalUserId(user?.id ?? null).then(setLocalUid)
  }, [user?.id])

  useEffect(() => {
    if (!eventId || !user?.id) return
    claimAndRefreshStaff(eventId, user.id).catch(console.error)
    void pendingCount().then(setOfflinePending)
  }, [eventId, user?.id])

  useEffect(() => {
    setCameraSupported('BarcodeDetector' in window)
  }, [])

  const uid = user?.id ?? localUid

  const profile = useLiveQuery(() => (uid ? db.profiles.get(uid) : undefined), [uid])
  const event = useLiveQuery(() => (eventId ? db.events.get(eventId) : undefined), [eventId])
  const organizers = useLiveQuery(
    () => (eventId ? db.event_organizers.where('event_id').equals(eventId).toArray() : []),
    [eventId],
    [],
  )
  const staffRows = useLiveQuery(
    () => (eventId ? db.event_staff.where('event_id').equals(eventId).toArray() : []),
    [eventId],
    [],
  )
  const tickets = useLiveQuery(
    () => (eventId ? db.tickets.where('event_id').equals(eventId).toArray() : []),
    [eventId],
    [],
  )
  const recentLogs = useLiveQuery(
    async () => {
      if (!eventId) return []
      const rows = await db.scan_logs.where('event_id').equals(eventId).toArray()
      return rows.sort((a, b) => b.scanned_at.localeCompare(a.scanned_at)).slice(0, 8)
    },
    [eventId],
    [],
  )

  const identity = useMemo(
    () => ({ userId: uid, email: user?.email ?? null, handle: profile?.handle ?? null }),
    [uid, user?.email, profile?.handle],
  )

  const canScan = useMemo(() => {
    if (!event) return false
    if (organizers.some((o) => !o.deleted_at && o.invite_status === 'accepted' && matchesOrganizerInvite(o, identity))) {
      return true
    }
    if (staffRows.some((s) => matchesEventStaff(s, identity))) return true
    return false
  }, [event, organizers, staffRows, identity])

  const cachedPaidCount = useMemo(
    () => tickets.filter((t) => !t.deleted_at && t.payment_status === 'paid').length,
    [tickets],
  )

  const handleValidate = useCallback(async (rawCode: string) => {
    if (!eventId || !rawCode.trim()) return
    const res = await redeemEventTicketLocal({
      eventId,
      code: rawCode.trim(),
      mode,
      scannerUserId: uid,
    })
    setFlash(res)
    void pendingCount().then(setOfflinePending)
  }, [eventId, mode, uid])

  async function handleManualSubmit(e: FormEvent) {
    e.preventDefault()
    const code = manualCode.trim()
    if (!code) return
    await handleValidate(code)
    setManualCode('')
  }

  async function undoLastScan(ticketId: string) {
    await db.tickets.update(ticketId, {
      gate_checked_in: false,
      gate_checked_in_at: null,
      snack_redeemed: false,
      snack_redeemed_at: null,
    })
    const logs = await db.scan_logs
      .where('ticket_id').equals(ticketId)
      .sortBy('created_at')
    if (logs[0]) {
      await db.scan_logs.update(logs[0].id, { voided: true })
    }
    setFlash(null)
    void pendingCount().then(setOfflinePending)
  }

  async function handleSyncPasses() {
    if (!eventId) return
    setSyncBusy(true)
    setSyncMsg(null)
    try {
      const res = await syncEventPassesNow(eventId, user?.id ?? null)
      setSyncMsg(res.message)
    } finally {
      setSyncBusy(false)
    }
  }

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setCameraActive(false)
  }, [])

  async function startCamera() {
    setCameraNote(null)
    const DetectorCtor = (window as unknown as { BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike }).BarcodeDetector
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraNote('Camera unavailable on this device — use Manual Code Input below.')
      return
    }
    if (!DetectorCtor) {
      setCameraNote('Native QR camera scanning is not supported in this browser — use Manual Code Input below.')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
      streamRef.current = stream
      setCameraActive(true)
      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          void videoRef.current.play()
        }
      }, 40)
    } catch {
      setCameraNote('Camera permission denied — use Manual Code Input below.')
    }
  }

  useEffect(() => {
    if (!cameraActive) return
    const DetectorCtor = (window as unknown as { BarcodeDetector?: new (opts?: { formats?: string[] }) => BarcodeDetectorLike }).BarcodeDetector
    if (!DetectorCtor) return
    const detector = new DetectorCtor({ formats: ['qr_code'] })
    let cancelled = false

    const tick = async () => {
      if (cancelled || !videoRef.current || flash !== null) return
      try {
        if (videoRef.current.readyState >= 2) {
          const hits = await detector.detect(videoRef.current)
          const value = hits[0]?.rawValue?.trim()
          if (value) {
            const now = Date.now()
            if (lastScanRef.current.code !== value || now - lastScanRef.current.at > 2500) {
              lastScanRef.current = { code: value, at: now }
              await handleValidate(value)
              if (navigator.vibrate) navigator.vibrate(50)
            }
          }
        }
      } catch {
        /* ignore single-frame decode errors */
      }
      if (!cancelled) window.setTimeout(tick, 350)
    }

    const timer = window.setTimeout(tick, 400)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [cameraActive, handleValidate, flash])

  useEffect(() => () => stopCamera(), [stopCamera])

  useEffect(() => {
    if (!flash || flash.outcome !== 'valid') return
    const t = window.setTimeout(() => setFlash(null), 2500)
    return () => window.clearTimeout(t)
  }, [flash])

  if (!event || event.deleted_at) {
    return (
      <section className="page-scroll-pad space-y-4">
        <BackButton to="/events" />
        <div className="card py-8 text-center">
          <p className="type-section text-fg">Event not found</p>
        </div>
      </section>
    )
  }

  if (!canScan) {
    return (
      <section className="page-scroll-pad space-y-4" data-testid="scanner-access-denied">
        <BackButton to={'/events/' + event.id} />
        <div className="card py-8 text-center space-y-2">
          <p className="type-section text-fg">Staff Access Required</p>
          <p className="text-xs text-muted">
            Only the event organizer and assigned gate/table staff can open the offline QR scanner.
          </p>
        </div>
      </section>
    )
  }

  return (
    <section className="page-scroll-pad space-y-4" data-testid="event-scanner-page">
      <div className="flex items-center justify-between gap-2">
        <BackButton to={'/events/' + event.id} />
        <button
          type="button"
          data-testid="sync-passes-btn"
          disabled={syncBusy}
          onClick={handleSyncPasses}
          className="btn-secondary min-h-11 px-3.5 text-xs"
        >
          {syncBusy ? 'Syncing…' : 'Sync / Refresh Passes'}
        </button>
      </div>

      <div className="card space-y-2">
        <span className="overline">Offline Staff Scanner · {event.event_code}</span>
        <h1 className="type-title text-fg">{event.title}</h1>
        <p className="text-xs text-muted">
          {cachedPaidCount} paid passes cached locally for offline validation.
        </p>
        {syncMsg && <p className="text-xs font-semibold text-fg">{syncMsg}</p>}
        {/* Offline queue indicator */}
        {offlinePending > 0 && (
          <div className="flex items-center gap-2 mt-1">
            <span className="text-[10px] font-bold text-warn">{offlinePending} scans waiting to sync</span>
            <button
              type="button"
              onClick={handleSyncPasses}
              disabled={syncBusy}
              className="text-[10px] font-bold underline text-brand"
            >
              Sync now
            </button>
          </div>
        )}
      </div>

      {/* Mode Toggle: Gate Check-In | Snack Pickup */}
      <div
        role="tablist"
        aria-label="Scanner mode"
        className="grid grid-cols-2 gap-1.5 rounded-2xl border border-line bg-surface-2 p-1"
      >
        <button
          type="button"
          role="tab"
          data-testid="scan-mode-gate"
          aria-selected={mode === 'gate'}
          onClick={() => setMode('gate')}
          className={
            'min-h-11 rounded-xl px-3 text-xs font-extrabold transition-colors ' +
            (mode === 'gate' ? 'bg-brand-fill text-white shadow-sm' : 'text-muted hover:text-fg')
          }
        >
          Gate Check-In
        </button>
        <button
          type="button"
          role="tab"
          data-testid="scan-mode-snack"
          aria-selected={mode === 'snack'}
          onClick={() => setMode('snack')}
          className={
            'min-h-11 rounded-xl px-3 text-xs font-extrabold transition-colors ' +
            (mode === 'snack' ? 'bg-brand-fill text-white shadow-sm' : 'text-muted hover:text-fg')
          }
        >
          Snack Pickup
        </button>
      </div>

      {/* Camera Scanner (native BarcodeDetector when available) */}
      <div className="card space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="type-section text-fg">Camera Scan</h2>
          <button
            type="button"
            onClick={cameraActive ? stopCamera : startCamera}
            className="btn-strong min-h-11 px-4 text-xs"
          >
            {cameraActive ? 'Stop Camera' : 'Start Camera'}
          </button>
        </div>
        {cameraActive && (
          <div className="relative aspect-video w-full rounded-2xl bg-black object-cover">
            <video
              ref={videoRef}
              playsInline
              muted
              className="w-full h-full object-cover"
            />
            <button
              type="button"
              onClick={async () => {
                const track = streamRef.current?.getVideoTracks()[0]
                if (!track) return
                try {
                  await track.applyConstraints({ advanced: [{ torch: !torchOn }] } as any)
                  setTorchOn(!torchOn)
                } catch { /* torch not supported */ }
              }}
              className="absolute top-2 right-2 bg-black/60 text-white px-2 py-1 rounded-full text-[10px]"
            >
              {torchOn ? 'Torch On' : 'Torch Off'}
            </button>
          </div>
        )}
        {cameraNote && <p className="text-xs text-muted">{cameraNote}</p>}
        {cameraSupported === false && (
          <p className="text-xs text-muted">Native QR camera scanning is not supported on this device. Use Manual Code Input.</p>
        )}
      </div>

      {/* Manual Code Fallback Input */}
      <form onSubmit={handleManualSubmit} data-testid="manual-scan-form" className="card space-y-3">
        <h2 className="type-section text-fg">Manual Code Input</h2>
        <p className="text-xs text-muted">
          Enter or paste pass code (<code className="font-mono">GS|&lt;eventId&gt;|&lt;ticketId&gt;|&lt;type&gt;|&lt;hmac&gt;</code>)
        </p>
        <div className="flex gap-2">
          <input
            data-testid="manual-scan-input"
            className="input min-h-11 flex-1 font-mono text-xs"
            placeholder="GS|eventId|ticketId|SPECTATOR_VIP|hmac"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            required
          />
          <button
            type="submit"
            data-testid="manual-scan-submit"
            className="btn-primary min-h-11 px-4 text-xs"
          >
            Verify
          </button>
        </div>
      </form>

      {/* Recent Local Scans */}
      {recentLogs.length > 0 && (
        <div className="card space-y-2">
          <h2 className="type-section text-fg">Recent Scans</h2>
          <div className="divide-y divide-line">
            {recentLogs.map((log) => (
              <div key={log.id} className="flex items-center justify-between gap-2 py-2 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-bold text-fg">
                    {log.attendee_name ?? 'Unknown Pass'}
                    {log.ticket_type ? ' · ' + TICKET_TIER_LABELS[log.ticket_type] : ''}
                  </p>
                  <p className="text-[11px] text-muted">
                    {log.mode === 'gate' ? 'Gate' : 'Snack'} · {formatLagosTimestamp(log.scanned_at)}
                  </p>
                </div>
                <span
                  className={
                    'shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-extrabold uppercase ' +
                    (log.result === 'valid' ? 'bg-ok/15 text-ok' : 'bg-danger/15 text-danger')
                  }
                >
                  {log.result.replace('_', ' ')}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Full-Screen Validation Flash Overlay */}
      {flash && (
        <div
          data-testid="scan-result-flash"
          data-outcome={flash.outcome}
          role="alertdialog"
          aria-modal="true"
          onClick={() => setFlash(null)}
          className={
            'fixed inset-0 z-50 flex flex-col items-center justify-center p-6 text-center text-white ' +
            (flash.outcome === 'valid' ? 'bg-emerald-600' : 'bg-[#E63D3A]')
          }
        >
          <p className="text-xs font-extrabold uppercase tracking-widest opacity-90">
            {mode === 'gate' ? 'Gate Check-In' : 'Snack Pickup'}
          </p>
          <h2 className="mt-2 text-3xl font-black tracking-tight">
            {flash.outcome === 'valid'
              ? 'VALID PASS ✓'
              : flash.outcome === 'already_redeemed_synced'
                ? 'ALREADY REDEEMED (SYNCED)'
                : flash.outcome === 'already_used'
                  ? 'ALREADY USED'
                  : flash.outcome === 'hmac_mismatch'
                    ? 'INVALID PASS'
                    : flash.message.toUpperCase()}
          </h2>

          {flash.ticket && (
            <div className="mt-4 space-y-1.5">
              <p className="text-xl font-extrabold">{flash.ticket.attendee_name}</p>
              <span className="inline-block rounded-full bg-black/25 px-3 py-1 text-xs font-extrabold uppercase tracking-wider">
                {TICKET_TIER_LABELS[flash.ticket.ticket_type]}
              </span>
            </div>
          )}

          {(flash.outcome === 'already_used' || flash.outcome === 'already_redeemed_synced') && (
            <p className="mt-3 text-sm font-bold" data-testid="already-used-time">
              {flash.outcome === 'already_redeemed_synced' ? 'Already redeemed (synced) · ' : 'Redeemed at '}
              {formatLagosTimestamp(flash.usedAt)}
            </p>
          )}

          {(flash.outcome === 'invalid' || flash.outcome === 'hmac_mismatch') && (
            <p className="mt-2 text-base font-bold">Invalid Pass</p>
          )}

          {flash.outcome === 'valid' && flash.ticket && (
            <button
              type="button"
              onClick={() => void undoLastScan(flash.ticket!.id)}
              className="mt-3 min-h-10 rounded-full border border-white/30 bg-white/10 px-3 text-xs font-bold text-white"
            >
              Undo scan
            </button>
          )}
          <button
            type="button"
            onClick={() => setFlash(null)}
            className="mt-8 min-h-11 rounded-full bg-white px-6 text-sm font-extrabold text-[#131313]"
          >
            Tap to Scan Next
          </button>
        </div>
      )}
    </section>
  )
}
