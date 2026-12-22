// web/components/training/rest-timer.tsx
'use client'

import { useEffect, useRef, useState } from 'react'
import { Volume2, VolumeX } from 'lucide-react'
import { useT } from '@/lib/i18n/provider'
import { REST_STEP } from '@/lib/training/rest-preferences'
import { cn } from '@/lib/utils'

interface RestTimerProps {
  endsAt: number
  /** What to do when it is over: "Bench Press, set 2 of 4". */
  next: string
  muted: boolean
  onToggleMuted: () => void
  /** Seconds to add or take off. */
  onShift: (by: number) => void
  /** Skipped, or over and seen. */
  onClose: () => void
  /** The rest just ended while the page was open. Called once. */
  onOver: () => void
}

/** Later than this (the page was asleep), a sound would only confuse. */
const LATE_MS = 2000

const secondsLeft = (endsAt: number) => Math.max(0, Math.ceil((endsAt - Date.now()) / 1000))

/** Rest between sets. Once it is over it stays, turned to solid ink, until the next step. */
export function RestTimer({
  endsAt,
  next,
  muted,
  onToggleMuted,
  onShift,
  onClose,
  onOver,
}: RestTimerProps) {
  const t = useT()
  const [remaining, setRemaining] = useState(() => secondsLeft(endsAt))
  const onOverRef = useRef(onOver)
  useEffect(() => {
    onOverRef.current = onOver
  }, [onOver])

  useEffect(() => {
    const tick = () => {
      const left = secondsLeft(endsAt)
      setRemaining(left)
      if (left > 0) return
      stop()
      if (Date.now() - endsAt <= LATE_MS) onOverRef.current()
    }
    // More often than once a second, so the end is not up to a second late.
    const id = setInterval(tick, 200)
    // Timers sleep with the page: catch up as soon as it is back.
    document.addEventListener('visibilitychange', tick)
    const stop = () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
    }
    // Already over (the bar was hidden and shown again): nothing to announce.
    if (secondsLeft(endsAt) === 0) stop()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the end was moved
    setRemaining(secondsLeft(endsAt))
    return stop
  }, [endsAt])

  const over = remaining === 0
  const button = cn(
    'h-11 rounded-lg border px-3.5 text-sm font-bold transition-colors max-[359px]:px-2.5',
    over ? 'border-background hover:bg-background/15' : 'border-foreground hover:bg-secondary'
  )

  return (
    <div
      role="group"
      aria-label={t.restTimer.label}
      className={cn('text-foreground', over && '-mx-3 rounded-xl bg-foreground px-3 pb-3 text-background')}
    >
      <div className="flex items-center gap-2">
        <p
          className={cn(
            'min-w-0 flex-1 truncate text-sm',
            over ? 'font-semibold' : 'text-muted-foreground'
          )}
        >
          {t.restTimer.next(next)}
        </p>
        <button
          type="button"
          onClick={onToggleMuted}
          aria-pressed={!muted}
          aria-label={t.restTimer.sound}
          title={muted ? t.restTimer.soundOff : t.restTimer.soundOn}
          className={cn(
            '-mr-3 flex size-11 shrink-0 items-center justify-center rounded-lg',
            !over && 'text-muted-foreground hover:text-foreground'
          )}
        >
          {muted ? <VolumeX size={18} aria-hidden /> : <Volume2 size={18} aria-hidden />}
        </button>
      </div>
      <div className="flex items-center gap-2">
        <p className="mr-auto flex items-baseline gap-2">
          <span className="font-display text-[2.1rem] leading-none font-extrabold max-[359px]:text-[1.7rem]">
            {over
              ? t.restTimer.over
              : `${Math.floor(remaining / 60)}:${(remaining % 60).toString().padStart(2, '0')}`}
          </span>
          {!over && <span className="text-sm text-muted-foreground">{t.restTimer.rest}</span>}
        </p>
        {!over && (
          <button type="button" onClick={() => onShift(-REST_STEP)} aria-label={t.restTimer.less} className={button}>
            −{REST_STEP}
          </button>
        )}
        <button type="button" onClick={() => onShift(REST_STEP)} aria-label={t.restTimer.more} className={button}>
          +{REST_STEP}
        </button>
        <button type="button" onClick={onClose} className={button}>
          {over ? t.restTimer.done : t.restTimer.skip}
        </button>
      </div>
      <p role="status" className="sr-only">
        {over && t.restTimer.overStatus(next)}
      </p>
    </div>
  )
}
