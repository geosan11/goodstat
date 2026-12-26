/** Focus and scroll to the "Start a game" card on the Games home page. */
export function focusStartGame() {
  window.dispatchEvent(new Event('goodstat:open-start-game'))
  window.setTimeout(() => {
    const form = document.getElementById('start-game')
    form?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    const input = form?.querySelector<HTMLElement>('input, button')
    input?.focus()
  }, 40)
}
