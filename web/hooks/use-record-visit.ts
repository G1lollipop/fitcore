'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/** Entries in the history for one visit: two for what may be open over Record, one for Record. */
const DEPTH = 3

/** Which of them is the current one, from 1; 0 outside a visit. */
const step = (): number => window.history.state?.recordVisit ?? 0

/**
 * Adds the entries that are missing. Only while a tap is handled: browsers skip entries that a
 * page added by itself, and Back would then leave the app.
 */
function fill() {
  for (let next = step() + 1; next <= DEPTH; next++) {
    // Next.js keeps its own state there. A meal opened in Record needs an entry of its own too
    // (`useBackAsks`).
    window.history.pushState(
      { ...window.history.state, recordVisit: next, mealPage: undefined },
      ''
    )
  }
}

/** What Back closes first. The coach is no dialog on phones; it takes the page's place. */
const OPEN =
  ':is([role=dialog], [role=alertdialog], [role=menu])[data-state=open], [data-coach-open]'

/** As Escape does: closes only what is on top. */
export function pressEscape() {
  document.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  )
}

/**
 * Record opened from Today's line, and the way back: the browser's Back closes what is on top
 * of Record, and then shows Today again instead of leaving the app.
 */
export function useRecordVisit(setActiveNav: (id: string) => void) {
  /** Counts the visits: Record shows today at the start of each. 0 before the first. */
  const [visits, setVisits] = useState(0)
  const visiting = useRef(false)
  /** On the way out of the visit's entries, which takes the browser a moment. */
  const leaving = useRef(false)

  const leave = useCallback(() => {
    visiting.current = false
    if (!step()) return
    leaving.current = true
    window.history.go(-step())
  }, [])

  const openRecord = useCallback(() => {
    visiting.current = true
    // Otherwise they follow once the last visit's entries are gone.
    if (!leaving.current) fill()
    setVisits((n) => n + 1)
    setActiveNav('nutrition')
  }, [setActiveNav])

  /** The tabs. Leaving by one of them takes the entries away again. */
  const changeNav = useCallback(
    (id: string) => {
      setActiveNav(id)
      if (id === 'dashboard' && !leaving.current) leave()
      else if (id === 'dashboard') visiting.current = false
    },
    [setActiveNav, leave]
  )

  useEffect(() => {
    const onBack = () => {
      if (leaving.current || !visiting.current) {
        // A meal page, or a reload, can leave some behind.
        if (step()) return leave()
        leaving.current = false
        if (visiting.current) fill()
        return
      }
      // A meal that is not saved asks for itself.
      if (document.querySelector('[data-asks-back]')) return
      if (document.querySelector(OPEN)) {
        pressEscape()
        if (!step()) fill()
        return
      }
      setActiveNav('dashboard')
      leave()
    }
    const onTap = () => {
      if (visiting.current && !leaving.current && step()) fill()
    }
    window.addEventListener('popstate', onBack)
    document.addEventListener('click', onTap, true)
    return () => {
      window.removeEventListener('popstate', onBack)
      document.removeEventListener('click', onTap, true)
    }
  }, [setActiveNav, leave])

  return { visits, openRecord, changeNav }
}
