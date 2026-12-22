'use client'

import { useSyncExternalStore } from 'react'
import { getTodayDate } from '@/lib/utils/date'

/**
 * The day the pages are showing. It turns when midnight passes in the app time
 * zone while the page is visible, or when the page is shown again later. All
 * readers share it, so Today and Record turn together.
 */
let day: string | null = null
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined

/**
 * An open form holds the day back until it is closed: the page under it would
 * be read again, which drops what is typed, or saves it to another day.
 */
const formOpen = () => document.querySelector('[role="dialog"] :is(input, textarea)') !== null

function check() {
  if (document.visibilityState === 'hidden') return
  const now = getTodayDate()
  if (now === day || formOpen()) return
  day = now
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) {
    day = getTodayDate()
    timer = setInterval(check, 2000)
    // Timers pause in a background tab; catch up as soon as it is shown again.
    document.addEventListener('visibilitychange', check)
    window.addEventListener('focus', check)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    day = null
    clearInterval(timer)
    document.removeEventListener('visibilitychange', check)
    window.removeEventListener('focus', check)
  }
}

const read = () => day ?? getTodayDate()

/** Today in the app time zone (`YYYY-MM-DD`), kept current while the app stays open. */
export function useAppDay(): string {
  return useSyncExternalStore(subscribe, read, read)
}
