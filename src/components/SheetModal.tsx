import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

let openModalCount = 0
let savedBodyOverflow: string | null = null

export interface SheetModalProps {
  open: boolean
  onClose: () => void
  ariaLabel: string
  /** Optional hook run on Escape before onClose; return true to suppress onClose. */
  onEscape?: () => boolean | void
  /** Root container data-testid (optional). */
  rootTestId?: string
  /** Backdrop data-testid (optional). */
  backdropTestId?: string
  /** Dialog panel data-testid (optional). */
  testId?: string
  dataStep?: number
  /** Accessible label for backdrop click-to-close button. */
  backdropLabel?: string
  /** Positioning wrapper classes for centering or bottom-anchoring. */
  containerClassName?: string
  /** Panel classes (sheet-panel animation is always applied). */
  panelClassName?: string
  /** z-index utility class on the fixed overlay root (default: z-50). */
  zIndexClass?: string
  /** Render via createPortal(document.body). */
  portal?: boolean
  children: ReactNode
}

/**
 * Shared accessible bottom-sheet / modal primitive:
 * - Standardizes .sheet-backdrop + .sheet-panel animations (reduced-motion safe)
 * - Escape key dismissal (via ref so inline callbacks never re-trigger effects)
 * - Reference-counted body scroll lock with guaranteed cleanup
 * - Focus trap (Tab / Shift+Tab) + focus restoration to trigger element on close
 */
export function SheetModal({
  open,
  onClose,
  ariaLabel,
  onEscape,
  rootTestId,
  backdropTestId,
  testId,
  dataStep,
  backdropLabel = 'Close dialog',
  containerClassName = 'flex items-end justify-center sm:items-center',
  panelClassName = 'w-full max-w-md rounded-t-3xl border border-line bg-bg shadow-2xl sm:rounded-3xl',
  zIndexClass = 'z-50',
  portal = false,
  children,
}: SheetModalProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  const onCloseRef = useRef(onClose)
  const onEscapeRef = useRef(onEscape)
  onCloseRef.current = onClose
  onEscapeRef.current = onEscape

  useEffect(() => {
    if (!open) return

    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null

    if (openModalCount === 0) {
      savedBodyOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
    }
    openModalCount += 1

    const panel = panelRef.current
    if (panel && !panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true })
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (onEscapeRef.current?.()) return
        onCloseRef.current()
        return
      }
      if (e.key === 'Tab' && panelRef.current) {
        const focusables = Array.from(
          panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ).filter((el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true' && window.getComputedStyle(el).display !== 'none')
        if (focusables.length === 0) {
          e.preventDefault()
          panelRef.current.focus()
          return
        }
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (e.shiftKey) {
          if (document.activeElement === first || !panelRef.current.contains(document.activeElement)) {
            e.preventDefault()
            last.focus()
          }
        } else if (document.activeElement === last || !panelRef.current.contains(document.activeElement)) {
          e.preventDefault()
          first.focus()
        }
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      openModalCount = Math.max(0, openModalCount - 1)
      if (openModalCount === 0 && savedBodyOverflow !== null) {
        document.body.style.overflow = savedBodyOverflow
        savedBodyOverflow = null
      }
      if (trigger && trigger.isConnected) {
        trigger.focus({ preventScroll: true })
      }
    }
  }, [open])

  if (!open) return null

  const content = (
    <div
      className={`fixed inset-0 ${zIndexClass} ${containerClassName}`}
      data-testid={rootTestId}
    >
      <div
        role="presentation"
        aria-label={backdropLabel}
        data-testid={backdropTestId}
        className="sheet-backdrop fixed inset-0 bg-black/55"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        data-testid={testId}
        data-step={dataStep}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`sheet-panel relative z-10 outline-none ${panelClassName}`}
      >
        {children}
      </div>
    </div>
  )

  return portal ? createPortal(content, document.body) : content
}
