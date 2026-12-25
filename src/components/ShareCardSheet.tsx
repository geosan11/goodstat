import { useEffect, useMemo, useRef, useState } from 'react'
import { SheetModal } from './SheetModal'
import { CustomSelect } from './CustomSelect'
import {
  buildGameRecapInput,
  buildPlayerCardInput,
  buildShareCaption,
  buildWhatsAppShareUrl,
  canvasToPngBlob,
  canvasToPngFile,
  renderGameRecapShareCard,
  renderPlayerShareCard,
  shareOrDownloadCard,
  triggerBlobDownload,
  type ShareCardTheme,
  type ShareCardVariant,
} from '../lib/shareCards'
import {
  buildClaimUrl,
  buildClaimWhatsAppMessage,
  createGameStatClaim,
} from '../lib/statClaims'
import { positionPill } from '../lib/gamePosition'
import type { Game, GameEvent, GamePlayer, Profile } from '../lib/types'

export interface ShareCardSheetProps {
  open: boolean
  onClose: () => void
  game: Game
  players: GamePlayer[]
  events: GameEvent[]
  homeLabel: string
  awayLabel: string
  profiles?: Profile[]
  initialVariant?: ShareCardVariant
  initialPlayerId?: string | null
  currentUserId?: string | null
  /** Optional custom claim CTA line printed on the Player Card footer. */
  claimCta?: string | null
}

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32) || 'card'
}

export function ShareCardSheet({
  open,
  onClose,
  game,
  players,
  events,
  homeLabel,
  awayLabel,
  profiles,
  initialVariant = 'player',
  initialPlayerId = null,
  currentUserId = null,
  claimCta = null,
}: ShareCardSheetProps) {
  const [variant, setVariant] = useState<ShareCardVariant>(players.length > 0 ? initialVariant : 'recap')
  const [theme, setTheme] = useState<ShareCardTheme>('dark')
  const [selectedPlayerId, setSelectedPlayerId] = useState<string>(initialPlayerId ?? players[0]?.id ?? '')
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [claimBusy, setClaimBusy] = useState(false)
  const [claimReadyUrl, setClaimReadyUrl] = useState<string | null>(null)
  const [claimWaUrl, setClaimWaUrl] = useState<string | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  // Sync defaults when opened with a specific player/variant
  useEffect(() => {
    if (!open) return
    setVariant(players.length > 0 ? initialVariant : 'recap')
    setSelectedPlayerId(initialPlayerId ?? players[0]?.id ?? '')
    setStatusMsg(null)
    setClaimReadyUrl(null)
    setClaimWaUrl(null)
  }, [open, initialVariant, initialPlayerId, players])

  const selectedPlayer = useMemo(
    () => players.find((p) => p.id === selectedPlayerId) ?? players[0] ?? null,
    [players, selectedPlayerId],
  )

  const playerInput = useMemo(() => {
    if (!selectedPlayer) return null
    return buildPlayerCardInput({
      game,
      player: selectedPlayer,
      players,
      events,
      homeLabel,
      awayLabel,
      profiles,
      theme,
      claimCta,
    })
  }, [game, selectedPlayer, players, events, homeLabel, awayLabel, profiles, theme, claimCta])

  const recapInput = useMemo(
    () =>
      buildGameRecapInput({
        game,
        players,
        events,
        homeLabel,
        awayLabel,
        profiles,
        theme,
      }),
    [game, players, events, homeLabel, awayLabel, profiles, theme],
  )

  useEffect(() => {
    if (!open || !canvasRef.current) return
    if (variant === 'player' && playerInput) {
      renderPlayerShareCard(canvasRef.current, playerInput)
    } else {
      renderGameRecapShareCard(canvasRef.current, recapInput)
    }
  }, [open, variant, playerInput, recapInput])

  const caption = useMemo(
    () => buildShareCaption(variant, playerInput, recapInput),
    [variant, playerInput, recapInput],
  )

  const waCaptionUrl = useMemo(() => buildWhatsAppShareUrl(caption), [caption])

  const filename = useMemo(() => {
    if (variant === 'player' && playerInput) {
      return `goodstat-${slugify(playerInput.playerName)}-9x16.png`
    }
    return `goodstat-${slugify(recapInput.courtName)}-recap-9x16.png`
  }, [variant, playerInput, recapInput])

  async function handleSharePrimary() {
    const canvas = canvasRef.current
    if (!canvas) return
    setBusy(true)
    setStatusMsg(null)
    try {
      const file = await canvasToPngFile(canvas, filename)
      const outcome = await shareOrDownloadCard(file, {
        title: variant === 'player' && playerInput ? `${playerInput.playerName} · goodStat` : `${recapInput.courtName} · goodStat`,
        text: caption,
      })
      if (outcome === 'shared') setStatusMsg('Shared 9:16 Story Card!')
      else if (outcome === 'downloaded') setStatusMsg('Saved 1080×1920 PNG — ready for WhatsApp Status & IG Stories.')
    } catch {
      setStatusMsg('Could not export card right now.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDownloadPng() {
    const canvas = canvasRef.current
    if (!canvas) return
    setBusy(true)
    setStatusMsg(null)
    try {
      const blob = await canvasToPngBlob(canvas)
      triggerBlobDownload(blob, filename)
      setStatusMsg('Downloaded 1080×1920 PNG.')
    } catch {
      setStatusMsg('Could not download PNG.')
    } finally {
      setBusy(false)
    }
  }

  async function handleCopyCaption() {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(caption)
        setStatusMsg('Caption copied for WhatsApp / IG!')
        return
      }
    } catch {
      // Fallback below
    }
    setStatusMsg('Use WhatsApp button to share caption.')
  }

  async function handleGenerateClaimLink() {
    if (!selectedPlayer) return
    setClaimBusy(true)
    setStatusMsg(null)
    try {
      const claim = await createGameStatClaim({
        game,
        player: selectedPlayer,
        players,
        events,
        homeLabel,
        awayLabel,
        createdBy: currentUserId || game.created_by,
      })
      const origin = typeof window !== 'undefined' ? window.location.origin : undefined
      const url = buildClaimUrl(claim, origin)
      const waText = buildClaimWhatsAppMessage(claim, url)
      setClaimReadyUrl(url)
      setClaimWaUrl(buildWhatsAppShareUrl(waText))
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(waText)
          setStatusMsg(`Claim link for ${claim.player_name} copied! Ready to paste or send on WhatsApp.`)
        } else {
          setStatusMsg(`Claim link for ${claim.player_name} ready.`)
        }
      } catch {
        setStatusMsg(`Claim link for ${claim.player_name} ready.`)
      }
    } finally {
      setClaimBusy(false)
    }
  }

  const playerOptions = players.map((p) => {
    const pos = positionPill(p.jersey_number)
    const label = (pos ? pos + ' · ' : '') + (p.guest_name ?? 'Player')
    return {
      value: p.id,
      label,
      group: p.side === 'home' ? homeLabel : awayLabel,
    }
  })

  return (
    <SheetModal
      open={open}
      onClose={onClose}
      ariaLabel="Share 9:16 Story Card"
      testId="share-card-sheet"
      rootTestId="share-card-modal"
      containerClassName="flex items-end justify-center sm:items-center sm:p-4"
      panelClassName="flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[28px] border border-line bg-surface shadow-2xl sm:rounded-[28px]"
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
        <div>
          <h2 className="text-base font-black tracking-tight text-fg">Share Story Card</h2>
          <p className="text-[11px] font-medium text-muted">1080×1920 PNG · Works 100% offline</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close share card sheet"
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-line bg-surface-2 text-sm font-black text-fg hover:bg-surface"
        >
          ✕
        </button>
      </div>

      <div className="flex-1 space-y-3.5 overflow-y-auto px-5 py-4">
        {/* Variant + Theme controls */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-full border border-line bg-surface-2 p-1" role="tablist" aria-label="Card variant">
            <button
              type="button"
              role="tab"
              aria-selected={variant === 'player'}
              disabled={players.length === 0}
              onClick={() => { setVariant('player'); setClaimReadyUrl(null); setClaimWaUrl(null) }}
              data-testid="share-variant-player"
              className={
                'min-h-11 rounded-full px-3.5 text-xs font-extrabold transition-colors disabled:opacity-40 ' +
                (variant === 'player' ? 'bg-brand-fill text-white' : 'text-muted hover:text-fg')
              }
            >
              Player Card
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={variant === 'recap'}
              onClick={() => setVariant('recap')}
              data-testid="share-variant-recap"
              className={
                'min-h-11 rounded-full px-3.5 text-xs font-extrabold transition-colors ' +
                (variant === 'recap' ? 'bg-brand-fill text-white' : 'text-muted hover:text-fg')
              }
            >
              Game Recap
            </button>
          </div>

          <div className="inline-flex rounded-full border border-line bg-surface-2 p-1" aria-label="Card theme">
            <button
              type="button"
              onClick={() => setTheme('dark')}
              data-testid="share-theme-dark"
              className={
                'min-h-11 rounded-full px-3 text-xs font-extrabold transition-colors ' +
                (theme === 'dark' ? 'bg-fg text-bg' : 'text-muted hover:text-fg')
              }
            >
              Dark
            </button>
            <button
              type="button"
              onClick={() => setTheme('burgundy')}
              data-testid="share-theme-burgundy"
              className={
                'min-h-11 rounded-full px-3 text-xs font-extrabold transition-colors ' +
                (theme === 'burgundy' ? 'bg-[#6e0d25] text-white' : 'text-muted hover:text-fg')
              }
            >
              Burgundy
            </button>
          </div>
        </div>

        {/* Player switcher */}
        {variant === 'player' && players.length > 1 && (
          <div>
            <label className="block text-[10px] font-black uppercase tracking-wider text-muted">
              Select Player
              <CustomSelect
                variant="compact"
                className="mt-1"
                triggerClassName="min-h-11 text-sm font-bold"
                aria-label="Select player for story card"
                value={selectedPlayer?.id ?? ''}
                onChange={(v) => { setSelectedPlayerId(v); setClaimReadyUrl(null); setClaimWaUrl(null) }}
                options={playerOptions}
              />
            </label>
          </div>
        )}

        {/* Live 9:16 Canvas Preview */}
        <div className="flex justify-center rounded-2xl border border-line bg-surface-2/60 p-3">
          <canvas
            ref={canvasRef}
            data-testid="share-card-canvas"
            aria-label={variant === 'player' ? 'Player 9:16 story card preview' : 'Game recap 9:16 story card preview'}
            className="aspect-[9/16] max-h-[340px] w-auto rounded-xl border border-line shadow-lg"
          />
        </div>

        {statusMsg && (
          <p
            role="status"
            data-testid="share-card-status"
            className="rounded-xl border border-line bg-surface-2 px-3 py-2 text-xs font-semibold text-fg"
          >
            {statusMsg}
          </p>
        )}

        {/* Primary Share CTA */}
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleSharePrimary()}
          data-testid="share-card-primary"
          className="btn-brand w-full text-sm font-black"
        >
          {busy ? 'Rendering PNG…' : 'Share Story Card'}
        </button>

        {/* Secondary actions: Download PNG + WhatsApp Caption */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleDownloadPng()}
            data-testid="share-card-download"
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-surface-2 px-3 text-xs font-extrabold text-fg hover:bg-surface"
          >
            Download PNG
          </button>
          <a
            href={waCaptionUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => void handleCopyCaption()}
            data-testid="share-card-whatsapp"
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-surface-2 px-3 text-xs font-extrabold text-fg hover:bg-surface"
          >
            WhatsApp Caption
          </a>
        </div>

        {/* Bench Statman Claim Link shortcut inside Share Sheet */}
        {variant === 'player' && selectedPlayer && (
          <div className="rounded-2xl border border-line bg-surface-2/70 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-fg">Bench Statman · Claim Your Stats</p>
                <p className="text-[11px] text-muted">Send {selectedPlayer.guest_name ?? 'this player'} their verified stat receipt link.</p>
              </div>
              <button
                type="button"
                disabled={claimBusy}
                onClick={() => void handleGenerateClaimLink()}
                data-testid="share-sheet-claim-btn"
                className="inline-flex min-h-11 shrink-0 items-center rounded-full bg-brand-soft px-3.5 text-xs font-black text-brand hover:opacity-90"
              >
                {claimBusy ? 'Creating…' : claimReadyUrl ? 'Refresh Link' : 'Send Claim Link'}
              </button>
            </div>
            {claimReadyUrl && claimWaUrl && (
              <div className="flex flex-wrap items-center gap-2 pt-1" data-testid="share-sheet-claim-ready">
                <a
                  href={claimWaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-11 flex-1 items-center justify-center rounded-xl bg-[#166534] px-3 text-xs font-black text-white"
                >
                  Open in WhatsApp
                </a>
                <button
                  type="button"
                  onClick={async () => {
                    try { await navigator.clipboard?.writeText(claimReadyUrl) } catch { /* ignore */ }
                    setStatusMsg('Claim URL copied!')
                  }}
                  className="inline-flex min-h-11 items-center justify-center rounded-xl border border-line bg-surface px-3 text-xs font-bold text-fg"
                >
                  Copy URL
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </SheetModal>
  )
}
