import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ThemeToggle } from '../components/ThemeToggle'
import { maxRadiusFrom, resolveOrigin, wipeTheme, WIPE_CLASS } from './themeTransition'

type VT = { ready: Promise<void>; finished: Promise<void> }

function installViewTransition() {
  const calls: Array<() => void> = []
  let resolveFinished: () => void = () => {}
  const start = vi.fn((cb: () => void): VT => {
    calls.push(cb)
    cb()
    return {
      ready: Promise.resolve(),
      finished: new Promise<void>((res) => { resolveFinished = res }),
    }
  })
  ;(document as unknown as { startViewTransition?: unknown }).startViewTransition = start
  const animate = vi.fn(() => ({ finished: Promise.resolve() }))
  ;(document.documentElement as unknown as { animate: unknown }).animate = animate
  return { start, animate, finish: () => resolveFinished(), calls }
}

function mockReducedMotion(reduce: boolean) {
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: reduce && q.includes('prefers-reduced-motion'),
    media: q,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

const originalMatchMedia = window.matchMedia

beforeEach(() => {
  localStorage.clear()
  document.documentElement.removeAttribute('data-theme')
  document.documentElement.classList.remove(WIPE_CLASS)
  mockReducedMotion(false)
})

afterEach(() => {
  delete (document as unknown as { startViewTransition?: unknown }).startViewTransition
  delete (document.documentElement as unknown as { animate?: unknown }).animate
  window.matchMedia = originalMatchMedia
  vi.restoreAllMocks()
})

describe('ink-wipe theme transition', () => {
  it('uses startViewTransition and animates a clipPath circle on ::view-transition-new(root)', async () => {
    const vt = installViewTransition()
    render(<ThemeToggle />)
    const btn = screen.getByRole('button', { name: /theme/i })
    vi.spyOn(btn, 'getBoundingClientRect').mockReturnValue({ left: 300, top: 10, width: 44, height: 44, right: 344, bottom: 54, x: 300, y: 10, toJSON() {} } as DOMRect)

    fireEvent.click(btn, { clientX: 320, clientY: 30 })

    expect(vt.start).toHaveBeenCalledTimes(1)
    // system -> dark applied synchronously inside the transition callback
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(localStorage.getItem('goodstat-theme')).toBe('dark')
    expect(document.documentElement.classList.contains(WIPE_CLASS)).toBe(true)

    await waitFor(() => expect(vt.animate).toHaveBeenCalledTimes(1))
    const [keyframes, options] = vt.animate.mock.calls[0] as unknown as [{ clipPath: string[] }, KeyframeAnimationOptions & { pseudoElement?: string }]
    // jsdom clicks carry no pointer coordinates, so the wipe starts at the button centre (322, 32)
    const radius = Math.hypot(Math.max(322, window.innerWidth - 322), Math.max(32, window.innerHeight - 32))
    expect(keyframes.clipPath).toEqual(['circle(0px at 322px 32px)', `circle(${radius}px at 322px 32px)`])
    expect(options.pseudoElement).toBe('::view-transition-new(root)')
    expect(options.duration).toBe(520)
    expect(btn).toHaveAttribute('data-appearance', 'dark')

    vt.finish()
    await waitFor(() => expect(document.documentElement.classList.contains(WIPE_CLASS)).toBe(false))
  })

  it('falls back to an instant switch when startViewTransition is unavailable', () => {
    render(<ThemeToggle />)
    const btn = screen.getByRole('button', { name: /theme/i })
    fireEvent.click(btn)
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(document.documentElement.classList.contains(WIPE_CLASS)).toBe(false)
    fireEvent.click(btn)
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
  })

  it('skips the animation and switches immediately when prefers-reduced-motion: reduce', () => {
    const vt = installViewTransition()
    mockReducedMotion(true)
    render(<ThemeToggle />)
    fireEvent.click(screen.getByRole('button', { name: /theme/i }))
    expect(vt.start).not.toHaveBeenCalled()
    expect(vt.animate).not.toHaveBeenCalled()
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')
    expect(document.documentElement.classList.contains(WIPE_CLASS)).toBe(false)
  })

  it('starts the wipe at the tap point when the click carries pointer coordinates', async () => {
    const vt = installViewTransition()
    wipeTheme(() => document.documentElement.setAttribute('data-theme', 'dark'), { clientX: 40, clientY: 700, detail: 1 })
    await waitFor(() => expect(vt.animate).toHaveBeenCalledTimes(1))
    const [keyframes] = vt.animate.mock.calls[0] as unknown as [{ clipPath: string[] }]
    const radius = Math.hypot(Math.max(40, window.innerWidth - 40), Math.max(700, window.innerHeight - 700))
    expect(keyframes.clipPath[0]).toBe('circle(0px at 40px 700px)')
    expect(keyframes.clipPath[1]).toBe(`circle(${radius}px at 40px 700px)`)
  })

  it('still switches theme if startViewTransition throws', () => {
    ;(document as unknown as { startViewTransition?: unknown }).startViewTransition = vi.fn(() => { throw new Error('busy') })
    const apply = vi.fn(() => document.documentElement.setAttribute('data-theme', 'dark'))
    expect(wipeTheme(apply)).toBeNull()
    expect(apply).toHaveBeenCalledTimes(1)
    expect(document.documentElement.classList.contains(WIPE_CLASS)).toBe(false)
  })

  it('resolves the origin from the tap, the button centre for keyboard clicks, and top-right otherwise', () => {
    const el = document.createElement('button')
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({ left: 100, top: 20, width: 40, height: 40 } as DOMRect)
    expect(resolveOrigin({ clientX: 150, clientY: 60, currentTarget: el, detail: 1 })).toEqual({ x: 150, y: 60 })
    expect(resolveOrigin({ clientX: 0, clientY: 0, currentTarget: el, detail: 0 })).toEqual({ x: 120, y: 40 })
    expect(resolveOrigin(el)).toEqual({ x: 120, y: 40 })
    expect(resolveOrigin(null)).toEqual({ x: window.innerWidth, y: 0 })
    expect(maxRadiusFrom(0, 0, 300, 400)).toBe(500)
  })
})

function mockScheme(opts: { dark: boolean; reduce?: boolean }) {
  window.matchMedia = vi.fn().mockImplementation((q: string) => ({
    matches: q.includes('prefers-reduced-motion') ? Boolean(opts.reduce) : q.includes('prefers-color-scheme: dark') ? opts.dark : false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}

describe('theme toggle single click', () => {
  const cases: Array<{ scheme: 'light' | 'dark'; stored: string | null; first: 'light' | 'dark' }> = [
    { scheme: 'light', stored: null, first: 'dark' },
    { scheme: 'light', stored: 'light', first: 'dark' },
    { scheme: 'light', stored: 'dark', first: 'light' },
    { scheme: 'dark', stored: null, first: 'light' },
    { scheme: 'dark', stored: 'dark', first: 'light' },
    { scheme: 'dark', stored: 'light', first: 'dark' },
  ]
  for (const c of cases) {
    it(`flips the visible theme on the first click (system ${c.scheme}, stored ${c.stored ?? 'none'})`, () => {
      mockScheme({ dark: c.scheme === 'dark' })
      if (c.stored) {
        localStorage.setItem('goodstat-theme', c.stored)
        document.documentElement.setAttribute('data-theme', c.stored)
      }
      render(<ThemeToggle />)
      const btn = screen.getByRole('button', { name: /theme/i })
      const start: 'light' | 'dark' = c.stored === 'light' || c.stored === 'dark' ? c.stored : c.scheme
      expect(btn).toHaveAttribute('data-appearance', start)

      fireEvent.click(btn)
      expect(document.documentElement.getAttribute('data-theme')).toBe(c.first)
      expect(localStorage.getItem('goodstat-theme')).toBe(c.first)
      expect(btn).toHaveAttribute('data-appearance', c.first)

      fireEvent.click(btn)
      expect(document.documentElement.getAttribute('data-theme')).toBe(start)
      expect(localStorage.getItem('goodstat-theme')).toBe(start)
      expect(btn).toHaveAttribute('data-appearance', start)
    })
  }

  it('commits the DOM theme inside the view-transition callback on the first click from system dark', () => {
    mockScheme({ dark: true })
    const vt = installViewTransition()
    render(<ThemeToggle />)
    fireEvent.click(screen.getByRole('button', { name: /theme/i }))
    expect(vt.start).toHaveBeenCalledTimes(1)
    expect(document.documentElement.getAttribute('data-theme')).toBe('light')
    expect(localStorage.getItem('goodstat-theme')).toBe('light')
  })
})
