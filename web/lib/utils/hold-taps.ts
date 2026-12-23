/** As long as `animate-arrive` in app/globals.css. */
const HOLD_MS = 500
let timer: ReturnType<typeof setTimeout> | undefined

/**
 * A page has just closed: the second tap of a double tap must not land on what was under
 * it, such as the tab bar. For half a second nothing can be tapped. Keys still work.
 */
export function holdTaps() {
  const { classList } = document.documentElement
  classList.add('pointer-events-none')
  clearTimeout(timer)
  timer = setTimeout(() => classList.remove('pointer-events-none'), HOLD_MS)
}
