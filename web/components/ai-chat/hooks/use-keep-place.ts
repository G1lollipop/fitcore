import { useEffect, type RefObject } from 'react'

/** Closer to the end than this is at the end. */
const NEAR_END_PX = 24

/**
 * Keeps the same words in sight when the window, or a keyboard, changes the size of the
 * conversation: text that wraps anew has another height, so the same scroll position
 * would show another answer. Whoever was at the end stays there.
 */
export function useKeepPlace(listRef: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const list = listRef.current
    if (!list || typeof ResizeObserver === 'undefined') return
    let place: { message: Element; read: number } | 'end' = 'end'
    let size = `${list.clientWidth}x${list.clientHeight}`

    const remember = () => {
      // A scroll event that a new size caused comes before the observer: not the user's.
      if (size !== `${list.clientWidth}x${list.clientHeight}`) return
      if (list.scrollHeight - list.scrollTop - list.clientHeight < NEAR_END_PX) {
        place = 'end'
        return
      }
      const top = list.getBoundingClientRect().top
      const messages = list.querySelectorAll('[data-messages] > *')
      const message = [...messages].find((one) => one.getBoundingClientRect().bottom > top)
      if (!message) return
      const box = message.getBoundingClientRect()
      // How much of it is above the edge, as a share: its height is what changes.
      place = { message, read: (top - box.top) / box.height }
    }

    const observer = new ResizeObserver(() => {
      const next = `${list.clientWidth}x${list.clientHeight}`
      if (next === size) return
      size = next
      if (place === 'end') {
        list.scrollTo({ top: list.scrollHeight, behavior: 'instant' })
      } else if (place.message.isConnected) {
        const box = place.message.getBoundingClientRect()
        const by = box.top + place.read * box.height - list.getBoundingClientRect().top
        list.scrollBy({ top: by, behavior: 'instant' })
      }
    })
    remember()
    list.addEventListener('scroll', remember, { passive: true })
    observer.observe(list)
    return () => {
      list.removeEventListener('scroll', remember)
      observer.disconnect()
    }
  }, [listRef])
}
