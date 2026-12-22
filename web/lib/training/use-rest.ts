'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { playRestCue, primeRestSound, releaseRestSound } from './rest-cue'
import {
  clampRest,
  loadRestPreferences,
  loadRunningRest,
  restSeconds,
  saveRestPreferences,
  saveRunningRest,
  type RunningRest,
} from './rest-preferences'

/** The rest between sets: its length per exercise, its sound, and the one running now. */
export function useRest(userId: string, sessionId: string) {
  const [preferences, setPreferences] = useState(() => loadRestPreferences(userId))
  const [rest, setRest] = useState<RunningRest | null>(() => loadRunningRest(sessionId))

  useEffect(() => saveRestPreferences(userId, preferences), [userId, preferences])
  useEffect(() => saveRunningRest(sessionId, rest), [sessionId, rest])

  // The tap that opened the screen still counts for a rest that was running.
  useEffect(() => {
    primeRestSound()
    const onReturn = () => document.visibilityState === 'visible' && primeRestSound()
    document.addEventListener('visibilitychange', onReturn)
    return () => {
      document.removeEventListener('visibilitychange', onReturn)
      releaseRestSound()
    }
  }, [])

  const start = (exercise: string) => {
    const seconds = restSeconds(preferences, exercise)
    setRest({ exercise, seconds, endsAt: Date.now() + seconds * 1000 })
  }

  const stop = useCallback(() => setRest(null), [])

  /** Longer or shorter, now and the next time this exercise is done. */
  const shift = (by: number) => {
    if (!rest) return
    const seconds = clampRest(rest.seconds + by)
    setPreferences((p) => ({ ...p, seconds: { ...p.seconds, [rest.exercise]: seconds } }))
    // A rest that is already over goes on from now.
    const endsAt = Math.max(rest.endsAt, by > 0 ? Date.now() : 0) + by * 1000
    setRest(endsAt > Date.now() ? { ...rest, seconds, endsAt } : null)
  }

  const { muted } = preferences
  const toggleMuted = () => setPreferences((p) => ({ ...p, muted: !p.muted }))

  // A skipped bar is still on screen while it fades out, and must stay silent.
  const current = useRef({ rest, muted })
  useEffect(() => {
    current.current = { rest, muted }
  }, [rest, muted])
  const cue = useCallback(() => {
    if (current.current.rest) playRestCue({ muted: current.current.muted })
  }, [])

  return { rest, muted, start, stop, shift, toggleMuted, cue }
}
