import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  LAGOS_COURTS, findLagosCourtByName, hasVerifiedPin, searchLagosCourts, type LagosCourt,
} from '../data/lagosCourts'

/** A court chosen for a game or event: either one of the pre-seeded Lagos courts or a custom name. */
export interface CourtChoice {
  name: string
  slug: string | null
  area: string | null
  address: string | null
  lat: number | null
  lng: number | null
  custom: boolean
}

export function choiceFromLagosCourt(c: LagosCourt): CourtChoice {
  return { name: c.name, slug: c.slug, area: c.area, address: c.address, lat: c.lat, lng: c.lng, custom: false }
}

export function customCourtChoice(name: string): CourtChoice {
  const trimmed = name.trim().replace(/\s+/g, ' ').slice(0, 80)
  const known = findLagosCourtByName(trimmed)
  if (known) return choiceFromLagosCourt(known)
  return { name: trimmed, slug: null, area: null, address: null, lat: null, lng: null, custom: true }
}

/**
 * Scroll-up bottom sheet listing every pre-seeded Lagos basketball court, with a
 * sticky live search and a "+ Add a court not listed" fallback.
 */
export function CourtPickerSheet({
  open, selectedName, onSelect, onClose, title = 'Select basketball court',
}: {
  open: boolean
  selectedName?: string | null
  onSelect: (choice: CourtChoice) => void
  onClose: () => void
  title?: string
}) {
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [customName, setCustomName] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    setAdding(false)
    setCustomName('')
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [open, onClose])

  const results = useMemo(() => searchLagosCourts(query), [query])
  if (!open) return null

  const selectedKey = (selectedName ?? '').trim().toLowerCase()

  function pick(c: LagosCourt) {
    onSelect(choiceFromLagosCourt(c))
    onClose()
  }

  function submitCustom() {
    if (!customName.trim()) return
    onSelect(customCourtChoice(customName))
    onClose()
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 sm:items-center"
      onClick={onClose}
      data-testid="court-picker-backdrop"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="court-picker-sheet"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-line bg-bg shadow-2xl sm:rounded-3xl"
      >
        <div className="shrink-0 px-4 pt-2.5">
          <div className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-line" aria-hidden data-testid="court-picker-handle" />
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-lg font-extrabold tracking-tight">{title}</h2>
              <p className="text-[11px] text-muted">{LAGOS_COURTS.length} Lagos courts · search by name, area or LGA</p>
            </div>
            <button
              type="button"
              aria-label="Close court picker"
              onClick={onClose}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line text-lg font-black"
            >
              ×
            </button>
          </div>
          <div className="relative mt-3 pb-2">
            <span className="pointer-events-none absolute left-3 top-[1.35rem] -translate-y-1/2 text-sm text-muted" aria-hidden>⌕</span>
            <input
              ref={searchRef}
              type="search"
              className="input min-h-11 w-full !pl-8 text-sm"
              placeholder="Search courts, e.g. Rowe, Surulere, Lekki"
              aria-label="Search basketball courts"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoComplete="off"
            />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[calc(1rem+env(safe-area-inset-bottom))]" data-testid="court-picker-list">
          <p className="px-1 pb-1 pt-1 text-[11px] font-bold uppercase tracking-wider text-muted" aria-live="polite">
            {results.length} {results.length === 1 ? 'court' : 'courts'}{query.trim() ? ' found' : ''}
          </p>
          {results.length === 0 ? (
            <p className="px-1 py-4 text-sm text-muted" data-testid="court-picker-empty">
              No listed court matches “{query.trim()}”. Add it below.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {results.map((c) => {
                const active = selectedKey !== '' && c.name.toLowerCase() === selectedKey
                return (
                  <li key={c.slug}>
                    <button
                      type="button"
                      onClick={() => pick(c)}
                      aria-pressed={active}
                      data-testid="court-picker-option"
                      data-slug={c.slug}
                      className={'flex min-h-14 w-full items-center gap-3 rounded-2xl border px-3 py-2 text-left transition-colors '
                        + (active ? 'border-[#6E0D25] bg-brand-soft' : 'border-line bg-surface hover:bg-surface-2')}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold">{c.name}</span>
                        <span className="mt-0.5 block truncate text-[11px] text-muted">{c.area} · {c.address}</span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <span className={'rounded-full px-2 py-0.5 text-[10px] font-bold ' + (c.indoor ? 'bg-[#6E0D25] text-white' : 'border border-line text-muted')}>
                          {c.indoor ? 'Indoor' : 'Outdoor'}
                        </span>
                        {hasVerifiedPin(c) && (
                          <span className="text-[10px] font-semibold text-brand" data-testid="court-verified-pin" title="Verified map location">📍 Verified</span>
                        )}
                      </span>
                      {active && <span className="shrink-0 text-sm font-black text-brand" aria-hidden>✓</span>}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}

          <div className="mt-3 border-t border-line pt-3">
            {!adding ? (
              <button
                type="button"
                onClick={() => { setAdding(true); setCustomName(query.trim()) }}
                data-testid="court-picker-add-unlisted"
                className="flex min-h-12 w-full items-center justify-center rounded-2xl border border-dashed border-[#6E0D25] px-3 text-sm font-bold text-brand"
              >
                + Add a court not listed
              </button>
            ) : (
              <div className="space-y-2" data-testid="court-picker-custom-form">
                <label className="block text-xs font-semibold text-muted">
                  Court name
                  <input
                    className="input mt-1 min-h-11 w-full text-sm font-normal"
                    placeholder="e.g. Estate court, Magodo"
                    aria-label="Custom court name"
                    value={customName}
                    maxLength={80}
                    autoFocus
                    onChange={(e) => setCustomName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submitCustom() } }}
                  />
                </label>
                <div className="flex gap-2">
                  <button type="button" className="btn-ghost min-h-11 shrink-0 px-4 text-sm" onClick={() => setAdding(false)}>Back to list</button>
                  <button
                    type="button"
                    className="btn min-h-11 flex-1 text-sm font-bold"
                    disabled={!customName.trim()}
                    onClick={submitCustom}
                    data-testid="court-picker-custom-confirm"
                  >
                    Use this court
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** Tappable court field that opens the CourtPickerSheet. */
export function CourtPickerField({
  value, onChange, required = false, label, placeholder = 'Select basketball court', invalid = false, testId = 'court-picker-field',
}: {
  value: CourtChoice | null
  onChange: (choice: CourtChoice) => void
  required?: boolean
  label?: string
  placeholder?: string
  invalid?: boolean
  testId?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <div>
      {label && (
        <span className="mb-1.5 block text-xs font-semibold text-muted">
          {label}{required ? ' *' : ''}
        </span>
      )}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-required={required || undefined}
        aria-invalid={invalid || undefined}
        aria-label={value ? 'Court: ' + value.name + '. Tap to change' : placeholder + (required ? ' (required)' : '')}
        data-testid={testId}
        data-selected={value ? 'true' : 'false'}
        className={'flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border bg-surface px-3.5 py-2 text-left transition-colors '
          + (invalid ? 'border-red-500' : value ? 'border-[#6E0D25]' : 'border-line')}
      >
        <span className="min-w-0 flex-1">
          {value ? (
            <>
              <span className="block truncate text-sm font-bold text-fg">{value.name}</span>
              <span className="block truncate text-[11px] text-muted">
                {value.custom ? 'Court not listed' : [value.area, 'Lagos'].filter(Boolean).join(', ')}
              </span>
            </>
          ) : (
            <span className="block truncate text-sm text-muted">
              {placeholder}{required ? ' *' : ''}
            </span>
          )}
        </span>
        <span className="shrink-0 text-xs font-bold text-brand">{value ? 'Change' : 'Choose'} ›</span>
      </button>
      <CourtPickerSheet
        open={open}
        selectedName={value?.name ?? null}
        onSelect={onChange}
        onClose={() => setOpen(false)}
      />
    </div>
  )
}
