'use client'

import { useEffect, useState } from 'react'
import { useT } from '@/lib/i18n/provider'

interface ActiveSessionBannerProps {
  startedAt: Date
  dayName: string
  onResume: () => void
}

function formatElapsed(s: number): string {
  const m = Math.floor(s / 60)
  const sec = s % 60
  return `${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`
}

/** A minimized workout that is still running. Tapping it returns to the set. */
export function ActiveSessionBanner({ startedAt, dayName, onResume }: ActiveSessionBannerProps) {
  const t = useT()
  const [elapsed, setElapsed] = useState(0)

  useEffect(() => {
    const update = () => setElapsed(Math.round((Date.now() - startedAt.getTime()) / 1000))
    update()
    const id = setInterval(update, 1000)
    return () => clearInterval(id)
  }, [startedAt])

  return (
    <button
      type="button"
      onClick={onResume}
      className="flex min-h-14 w-full items-center gap-3 rounded-lg bg-primary px-4 text-left text-primary-foreground transition-opacity hover:opacity-90"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] leading-tight font-bold">
          {t.training.mode.inProgress}
        </span>
        <span className="block truncate text-[13px]">{dayName}</span>
      </span>
      <span className="shrink-0 text-lg font-extrabold">{formatElapsed(elapsed)}</span>
    </button>
  )
}
