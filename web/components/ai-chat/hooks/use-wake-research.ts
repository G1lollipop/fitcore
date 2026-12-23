'use client'

import { useEffect } from 'react'

/** Once per this time and tab: the service stays awake for about 15 minutes. */
const WAKE_INTERVAL_MS = 5 * 60_000

let lastWakeAt = -Infinity

function wake() {
  const now = Date.now()
  if (now - lastWakeAt < WAKE_INTERVAL_MS) return
  lastWakeAt = now
  // Nothing waits for it, and nothing is shown when it fails: the coach itself
  // says so when research was not available.
  fetch('/api/ai/wake-research', { method: 'POST' }).catch(() => {})
}

/**
 * Wakes the research service, which sleeps when idle and needs up to a minute
 * to start: once the page has nothing else to do, and when the coach is opened.
 */
export function useWakeResearch(isOpen: boolean) {
  useEffect(() => {
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(wake, { timeout: 5_000 })
      return () => cancelIdleCallback(id)
    }
    // Safari has no requestIdleCallback.
    const id = setTimeout(wake, 2_000)
    return () => clearTimeout(id)
  }, [])

  useEffect(() => {
    if (isOpen) wake()
  }, [isOpen])
}
