'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Record opened from Today's line, and the way back: the browser's Back then shows Today
 * again instead of leaving the app. That needs an entry of its own in the history.
 */
export function useRecordVisit(setActiveNav: (id: string) => void) {
  /** Counts the visits: Record shows today at the start of each. 0 before the first. */
  const [visits, setVisits] = useState(0)
  const visiting = useRef(false)

  const push = () =>
    // A meal opened in Record needs an entry of its own too (`useBackAsks`).
    window.history.pushState(
      { ...window.history.state, recordVisit: true, mealPage: undefined },
      ''
    )

  const openRecord = useCallback(() => {
    visiting.current = true
    push()
    setVisits((n) => n + 1)
    setActiveNav('nutrition')
  }, [setActiveNav])

  /** The tabs. Leaving by one of them takes the history entry away again. */
  const changeNav = useCallback(
    (id: string) => {
      setActiveNav(id)
      if (id !== 'dashboard') return
      visiting.current = false
      if (window.history.state?.recordVisit) window.history.back()
    },
    [setActiveNav]
  )

  useEffect(() => {
    const onBack = () => {
      const windows = [...document.querySelectorAll('[role=dialog][data-state=open]')]
      // It asks for itself.
      if (windows.some((one) => one.matches('[data-meal-page]'))) return
      if (visiting.current && windows.length > 0) {
        // Back closes what is open over Record first, as Escape does.
        push()
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        return
      }
      // The entry a meal page left behind: nothing would seem to happen.
      if (window.history.state?.recordVisit) return window.history.back()
      if (!visiting.current) return
      visiting.current = false
      setActiveNav('dashboard')
    }
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [setActiveNav])

  return { visits, openRecord, changeNav }
}
