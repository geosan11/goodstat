import {
  useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties, type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { createPortal } from 'react-dom'

export type CustomSelectOption = {
  value: string
  label: string
  sublabel?: string
  disabled?: boolean
  /** Optional group heading (replaces native <optgroup label>). */
  group?: string
}

export type CustomSelectProps = {
  value: string
  onChange: (value: string) => void
  options: CustomSelectOption[]
  /** Shown when no option matches the current value. */
  placeholder?: string
  id?: string
  name?: string
  disabled?: boolean
  required?: boolean
  'aria-label'?: string
  'aria-labelledby'?: string
  /** Classes for the wrapper (layout: width, grid spans, margins). */
  className?: string
  /** Extra classes for the trigger button (sizing / typography to match nearby inputs). */
  triggerClassName?: string
  /** full = form field (default); compact = tight inline picker; pill = small rounded chip. */
  variant?: 'full' | 'compact' | 'pill'
  'data-testid'?: string
}

type Pos = { left: number; top: number; width: number; maxHeight: number; up: boolean }

const GAP = 6
const EDGE = 8

/**
 * Accessible custom dropdown that replaces native <select> popups (which render as
 * unstyled OS menus on desktop). The list is portalled to <body> with fixed
 * positioning, so overflow-hidden cards and modals never clip it, and it flips
 * upward when there is not enough room below.
 */
export function CustomSelect({
  value, onChange, options, placeholder, id, name, disabled, required,
  className, triggerClassName, variant = 'full',
  'aria-label': ariaLabel, 'aria-labelledby': ariaLabelledBy, 'data-testid': testId,
}: CustomSelectProps) {
  const autoId = useId()
  const triggerId = id ?? autoId + '-trigger'
  const listId = autoId + '-list'
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [pos, setPos] = useState<Pos | null>(null)
  const typeahead = useRef({ text: '', at: 0 })

  const selectedIndex = options.findIndex((o) => o.value === value)
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined

  const enabledIndexes = useMemo(
    () => options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0),
    [options],
  )

  const place = useCallback(() => {
    const el = triggerRef.current
    if (!el) return
    const r = el.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    const below = vh - r.bottom - GAP - EDGE
    const above = r.top - GAP - EDGE
    const wanted = Math.min(options.length * 44 + 12 + (options.some((o) => o.group) ? 40 : 0), 320)
    const up = below < Math.min(wanted, 200) && above > below
    const maxHeight = Math.max(120, Math.min(320, up ? above : below))
    const minWidth = variant === 'full' ? r.width : Math.max(r.width, 168)
    const width = Math.min(Math.max(minWidth, r.width), vw - EDGE * 2)
    let left = r.left
    if (left + width > vw - EDGE) left = vw - EDGE - width
    if (left < EDGE) left = EDGE
    const top = up ? r.top - GAP : r.bottom + GAP
    setPos({ left, top, width, maxHeight, up })
  }, [options, variant])

  const openMenu = (prefer?: 'first' | 'last') => {
    if (disabled) return
    let idx = selectedIndex >= 0 && !options[selectedIndex]?.disabled ? selectedIndex : (enabledIndexes[0] ?? -1)
    if (prefer === 'first') idx = enabledIndexes[0] ?? -1
    if (prefer === 'last') idx = enabledIndexes[enabledIndexes.length - 1] ?? -1
    setActive(idx)
    place()
    setOpen(true)
  }

  const closeMenu = (refocus = true) => {
    setOpen(false)
    if (refocus) triggerRef.current?.focus()
  }

  const choose = (i: number) => {
    const o = options[i]
    if (!o || o.disabled) return
    if (o.value !== value) onChange(o.value)
    closeMenu()
  }

  useLayoutEffect(() => {
    if (open) place()
  }, [open, place])

  // Close on outside pointer, reposition on scroll / resize.
  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (triggerRef.current?.contains(t) || listRef.current?.contains(t)) return
      setOpen(false)
    }
    const onMove = (e: Event) => {
      if (e.target instanceof Node && listRef.current?.contains(e.target)) return
      place()
    }
    document.addEventListener('pointerdown', onDown, true)
    window.addEventListener('resize', onMove)
    window.addEventListener('scroll', onMove, true)
    return () => {
      document.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('resize', onMove)
      window.removeEventListener('scroll', onMove, true)
    }
  }, [open, place])

  // Keep the highlighted option visible.
  useEffect(() => {
    if (!open || active < 0) return
    const node = listRef.current?.querySelector<HTMLElement>('[data-index="' + active + '"]')
    node?.scrollIntoView?.({ block: 'nearest' })
  }, [open, active])

  const step = (dir: 1 | -1) => {
    if (enabledIndexes.length === 0) return
    const at = enabledIndexes.indexOf(active)
    const next = at < 0
      ? (dir === 1 ? 0 : enabledIndexes.length - 1)
      : Math.min(enabledIndexes.length - 1, Math.max(0, at + dir))
    setActive(enabledIndexes[next])
  }

  const onKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return
    const k = e.key
    if (!open) {
      if (k === 'ArrowDown' || k === 'ArrowUp' || k === 'Enter' || k === ' ') {
        e.preventDefault()
        openMenu(k === 'ArrowUp' ? undefined : undefined)
      } else if (k === 'Home') {
        e.preventDefault(); openMenu('first')
      } else if (k === 'End') {
        e.preventDefault(); openMenu('last')
      }
      return
    }
    if (k === 'ArrowDown') { e.preventDefault(); step(1) }
    else if (k === 'ArrowUp') { e.preventDefault(); step(-1) }
    else if (k === 'Home') { e.preventDefault(); setActive(enabledIndexes[0] ?? -1) }
    else if (k === 'End') { e.preventDefault(); setActive(enabledIndexes[enabledIndexes.length - 1] ?? -1) }
    else if (k === 'Enter' || k === ' ') { e.preventDefault(); if (active >= 0) choose(active); else closeMenu() }
    else if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu() }
    else if (k === 'Tab') { if (active >= 0 && options[active] && options[active].value !== value) onChange(options[active].value); setOpen(false) }
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now()
      const t = typeahead.current
      t.text = (now - t.at > 700 ? '' : t.text) + k.toLowerCase()
      t.at = now
      const hit = enabledIndexes.find((i) => options[i].label.toLowerCase().startsWith(t.text))
      if (hit !== undefined) setActive(hit)
    }
  }

  const triggerBase = variant === 'pill'
    ? 'cs-trigger cs-trigger-pill'
    : 'cs-trigger ' + (variant === 'compact' ? 'cs-trigger-compact' : 'cs-trigger-full')

  const displayLabel = selected ? selected.label : (placeholder ?? '')
  const isPlaceholder = !selected

  const menu = open && pos ? createPortal(
    <div
      ref={listRef}
      id={listId}
      role="listbox"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabel ? undefined : ariaLabelledBy}
      data-testid={testId ? testId + '-listbox' : 'custom-select-listbox'}
      className="cs-menu"
      style={{
        left: pos.left,
        width: pos.width,
        maxHeight: pos.maxHeight,
        ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }),
      } as CSSProperties}
      onMouseDown={(e) => e.preventDefault() /* keep focus on the trigger */}
    >
      {options.map((o, i) => {
        const header = o.group && o.group !== options[i - 1]?.group ? o.group : null
        const isSel = o.value === value
        return (
          <div key={o.value + '-' + i} role="presentation">
            {header && <div className="cs-group" role="presentation">{header}</div>}
            <div
              role="option"
              id={listId + '-opt-' + i}
              data-index={i}
              data-value={o.value}
              aria-selected={isSel}
              aria-disabled={o.disabled || undefined}
              className={'cs-option' + (i === active ? ' cs-option-active' : '') + (isSel ? ' cs-option-selected' : '') + (o.disabled ? ' cs-option-disabled' : '')}
              onMouseEnter={() => { if (!o.disabled) setActive(i) }}
              onClick={() => choose(i)}
            >
              <span className="cs-option-text">
                <span className="cs-option-label">{o.label}</span>
                {o.sublabel && <span className="cs-option-sub">{o.sublabel}</span>}
              </span>
              {isSel && (
                <svg className="cs-check" viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
                  <path d="M4.5 10.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </div>
          </div>
        )
      })}
    </div>,
    document.body,
  ) : null

  return (
    <span className={'cs-wrap ' + (variant === 'pill' ? 'cs-wrap-pill ' : '') + (className ?? '')} data-open={open || undefined}>
      <button
        ref={triggerRef}
        type="button"
        id={triggerId}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && active >= 0 ? listId + '-opt-' + active : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-required={required || undefined}
        disabled={disabled}
        data-value={value}
        data-testid={testId}
        className={triggerBase + (triggerClassName ? ' ' + triggerClassName : '')}
        onClick={() => (open ? closeMenu() : openMenu())}
        onKeyDown={onKeyDown}
      >
        <span className={'cs-value' + (isPlaceholder ? ' cs-value-placeholder' : '')}>{displayLabel}</span>
        <svg className={'cs-chevron' + (open ? ' cs-chevron-open' : '')} viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
          <path d="M5.5 8l4.5 4.5L14.5 8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {name && <input type="hidden" name={name} value={value} />}
      {menu}
    </span>
  )
}
