/** Scroll to and focus the Start a game form on the Games page. */
export function focusStartGame() {
  const el = document.getElementById('start-game')
  if (!el) return false
  el.scrollIntoView({ behavior: 'smooth', block: 'start' })
  const field = el.querySelector<HTMLElement>('select, input:not([type="hidden"])')
  field?.focus({ preventScroll: true })
  return true
}
