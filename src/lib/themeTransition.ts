import { flushSync } from 'react-dom'

export type Theme = 'light' | 'dark' | 'system'

export const THEME_KEY = 'goodstat-theme'
export const WIPE_CLASS = 'theme-wiping'
export const WIPE_DURATION = 520
export const WIPE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'

export function readStoredTheme(): Theme {
  try {
    const v = localStorage.getItem(THEME_KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  } catch {
    return 'system'
  }
}

/** Apply the theme to <html data-theme> exactly as the app always has. */
export function applyTheme(theme: Theme) {
  const root = document.documentElement
  if (theme === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', theme)
  try { localStorage.setItem(THEME_KEY, theme) } catch { /* storage unavailable */ }
}

export type WipeOrigin =
  | { clientX: number; clientY: number; currentTarget?: EventTarget | null; detail?: number }
  | Element
  | { x: number; y: number }
  | null
  | undefined

function centerOf(el: Element) {
  const r = el.getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
}

/** Resolve the wipe origin: tap point, else the toggle's centre, else the top-right corner. */
export function resolveOrigin(origin: WipeOrigin): { x: number; y: number } {
  const fallback = { x: typeof window !== 'undefined' ? window.innerWidth : 0, y: 0 }
  if (!origin) return fallback
  if (typeof Element !== 'undefined' && origin instanceof Element) return centerOf(origin)
  if ('clientX' in origin && typeof origin.clientX === 'number') {
    const target = origin.currentTarget
    const el = typeof Element !== 'undefined' && target instanceof Element ? target : null
    // Keyboard activation (Enter/Space) fires a click with clientX/clientY = 0.
    const keyboard = (origin.clientX === 0 && origin.clientY === 0) || origin.detail === 0
    if (el && keyboard) return centerOf(el)
    if (origin.clientX === 0 && origin.clientY === 0 && !el) return fallback
    return { x: origin.clientX, y: origin.clientY }
  }
  if ('x' in origin && typeof origin.x === 'number' && typeof origin.y === 'number') return { x: origin.x, y: origin.y }
  return fallback
}

export function maxRadiusFrom(x: number, y: number, w = window.innerWidth, h = window.innerHeight) {
  return Math.hypot(Math.max(x, w - x), Math.max(y, h - y))
}

function prefersReducedMotion() {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

type ViewTransitionLike = { ready: Promise<void>; finished: Promise<void>; skipTransition?: () => void }
type StartViewTransition = (cb: () => void) => ViewTransitionLike

let wipeSeq = 0

/**
 * Switch theme with an ink-wipe reveal spreading from the toggle button.
 * Falls back to an instant switch when the View Transitions API is missing,
 * the user prefers reduced motion, or anything throws.
 */
export function wipeTheme(apply: () => void, origin?: WipeOrigin): ViewTransitionLike | null {
  const root = document.documentElement
  const start = (document as unknown as { startViewTransition?: StartViewTransition }).startViewTransition
  if (typeof start !== 'function' || prefersReducedMotion()) {
    apply()
    return null
  }
  const { x, y } = resolveOrigin(origin)
  const radius = maxRadiusFrom(x, y)
  const seq = ++wipeSeq
  root.classList.add(WIPE_CLASS)
  const cleanup = () => {
    // Only the newest wipe removes the class, so rapid double-taps never strip it mid-wipe.
    if (seq === wipeSeq) root.classList.remove(WIPE_CLASS)
  }
  let transition: ViewTransitionLike
  try {
    transition = start.call(document, () => {
      // flushSync makes React commit the new theme before the "new" snapshot is taken.
      flushSync(() => { apply() })
    })
  } catch {
    cleanup()
    apply()
    return null
  }
  Promise.resolve(transition.ready)
    .then(() => {
      if (seq !== wipeSeq) return
      try {
        root.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
          { duration: WIPE_DURATION, easing: WIPE_EASING, pseudoElement: '::view-transition-new(root)' } as KeyframeAnimationOptions,
        )
      } catch { /* animation unsupported: the theme still switched */ }
    })
    .catch(() => { /* transition skipped (e.g. rapid re-tap) */ })
  Promise.resolve(transition.finished).catch(() => {}).finally(cleanup)
  return transition
}
