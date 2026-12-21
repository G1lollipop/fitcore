// web/components/training/rest-timer.tsx
'use client'

import { useEffect, useRef, useState } from 'react'

interface RestTimerProps {
  duration?: number // seconds, default 90
  onSkip: () => void
  onComplete: () => void
}

const STEP = 15

const button =
  'h-11 rounded-lg border border-foreground px-3.5 text-sm font-bold text-foreground transition-colors hover:bg-secondary max-[359px]:px-2.5'

/** Rest between sets. Counts to a point in time, so a locked phone does not stretch it. */
export function RestTimer({ duration = 90, onSkip, onComplete }: RestTimerProps) {
  const [endsAt, setEndsAt] = useState(() => Date.now() + duration * 1000)
  const [remaining, setRemaining] = useState(duration)
  const completedRef = useRef(false)

  useEffect(() => {
    const id = setInterval(() => {
      setRemaining(Math.max(0, Math.round((endsAt - Date.now()) / 1000)))
    }, 1000)
    return () => clearInterval(id)
  }, [endsAt])

  useEffect(() => {
    if (remaining > 0 || completedRef.current) return
    completedRef.current = true
    onComplete()
  }, [remaining, onComplete])

  const shift = (seconds: number) => {
    setEndsAt((t) => t + seconds * 1000)
    setRemaining((r) => Math.max(0, r + seconds))
  }

  return (
    <div role="group" aria-label="Rest timer" className="flex items-center gap-2">
      <p className="mr-auto flex items-baseline gap-2">
        <span className="font-display text-[2.1rem] leading-none font-extrabold text-foreground">
          {Math.floor(remaining / 60)}:{(remaining % 60).toString().padStart(2, '0')}
        </span>
        <span className="text-sm text-muted-foreground">rest</span>
      </p>
      <button type="button" onClick={() => shift(-STEP)} aria-label="15 seconds less" className={button}>
        −15
      </button>
      <button type="button" onClick={() => shift(STEP)} aria-label="15 seconds more" className={button}>
        +15
      </button>
      <button type="button" onClick={onSkip} className={button}>
        Skip
      </button>
    </div>
  )
}
