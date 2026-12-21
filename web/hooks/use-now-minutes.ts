'use client'

import { useSyncExternalStore } from 'react'
import { minutesOfDay } from '@/lib/utils/date'

const STEP = 5

/** Rounded, so the value is stable between ticks (and for hydration). */
const read = () => Math.floor(minutesOfDay(new Date()) / STEP) * STEP

function subscribe(onChange: () => void) {
  const id = setInterval(onChange, 60_000)
  // Timers pause in a background tab; catch up as soon as it is shown again.
  document.addEventListener('visibilitychange', onChange)
  return () => {
    clearInterval(id)
    document.removeEventListener('visibilitychange', onChange)
  }
}

/** Minutes past midnight in the app time zone, moving in five-minute steps. */
export function useNowMinutes(): number {
  return useSyncExternalStore(subscribe, read, read)
}
