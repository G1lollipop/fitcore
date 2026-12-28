'use client'

import { useEffect, useRef } from 'react'
import { pressEscape } from '@/hooks/use-record-visit'

/**
 * The browser's Back asks first, like Close, instead of leaving with a meal that is not
 * saved. It needs an entry in the history to go back from. That one stays when the page
 * closes, and the next page uses it again.
 */
export function useBackAsks(active: boolean, ask: () => void) {
  const latest = useRef(ask)
  useEffect(() => {
    latest.current = ask
  })
  useEffect(() => {
    if (!active) return
    const stay = () => {
      const { state } = window.history
      if (!state?.mealPage) window.history.pushState({ ...state, mealPage: true }, '')
    }
    const onBack = () => {
      stay()
      // The editor over the page closes first. What was opened last is last in the document.
      const top = [...document.querySelectorAll('[role=dialog], [role=alertdialog]')]
        .filter((box) => box.getAttribute('data-state') === 'open')
        .at(-1)
      if (top && !top.hasAttribute('data-meal-page')) pressEscape()
      else latest.current()
    }
    stay()
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [active])
}
