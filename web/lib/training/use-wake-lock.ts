'use client'

import { useEffect } from 'react'

/**
 * Keep the screen on while the component is mounted, where the browser can. The
 * browser drops the lock whenever the page is hidden, so it is asked for again
 * on return.
 */
export function useWakeLock(): void {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return
    let lock: WakeLockSentinel | null = null
    let asking = false
    let done = false

    const acquire = async () => {
      if (asking || document.visibilityState !== 'visible' || (lock && !lock.released)) return
      asking = true
      try {
        const granted = await navigator.wakeLock.request('screen')
        if (done) void granted.release().catch(() => {})
        else lock = granted
      } catch {
        // Refused, for example to save battery. The screen then dims as usual.
      } finally {
        asking = false
      }
    }

    void acquire()
    document.addEventListener('visibilitychange', acquire)
    return () => {
      done = true
      document.removeEventListener('visibilitychange', acquire)
      void lock?.release().catch(() => {})
    }
  }, [])
}
