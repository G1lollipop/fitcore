'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Loader2, PencilLine, RotateCcw } from 'lucide-react'
import { DemoSignUp } from '@/components/demo/sign-up'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'

/** An entry that failed, and the ways on. */
export interface FailedEntry {
  text: string
  requestId: string
  /** Surely not saved, so adding it by hand cannot store it twice. */
  byHand: boolean
  /** A guest has no AI actions left, so signing up is the way on. */
  demoOver: boolean
}

export type Feedback =
  | { kind: 'success'; text: string }
  /** Neutral: nothing went wrong and nothing was saved (e.g. "Nothing to log"). */
  | { kind: 'info'; text: string }
  | { kind: 'error'; text: string; retry?: FailedEntry }

/** What became of the last entry, for as long as it is of use. */
export function useFeedback() {
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const stopTimer = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  useEffect(() => stopTimer, [])

  /** `after`: what to go back to once this has been read. */
  const show = useCallback((next: Feedback, after: Feedback | null = null) => {
    setFeedback(next)
    stopTimer()
    // Keep an actionable retry visible until the user retries or submits
    // something else; an ambiguous server response can arrive after 5 seconds.
    if (next.kind === 'error' && next.retry) return
    timer.current = setTimeout(() => setFeedback(after), 5000)
  }, [])
  const clear = useCallback(() => {
    setFeedback(null)
    stopTimer()
  }, [])
  return { feedback, show, clear }
}

const BUTTON =
  'inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-bold text-foreground hover:bg-secondary'

interface LogBarMessageProps {
  feedback: Feedback | null
  /** An entry is being read. */
  busy: boolean
  onRetry: (failed: FailedEntry) => void
  onByHand: (failed: FailedEntry) => void
}

/** The line under the log bar: what became of the last entry, or that it is being read. */
export function LogBarMessage({ feedback, busy, onRetry, onByHand }: LogBarMessageProps) {
  const t = useT()
  if (!feedback) {
    return busy ? (
      <p
        role="status"
        // Phones show it in the bar itself.
        className="flex items-center gap-1.5 px-1 text-[13px] font-medium text-muted-foreground max-md:sr-only"
      >
        <Loader2 size={13} className="animate-spin" />
        {t.logForm.quick.homeSubmitting}
      </p>
    ) : null
  }
  const failed = feedback.kind === 'error' ? feedback.retry : undefined
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1 px-1 text-[13px] font-medium">
      <p
        role={feedback.kind === 'error' ? 'alert' : 'status'}
        className={cn(
          'flex min-w-0 items-center gap-1 leading-snug',
          feedback.kind === 'error'
            ? 'text-destructive'
            : feedback.kind === 'info'
              ? 'text-muted-foreground'
              : 'text-foreground'
        )}
      >
        {feedback.kind === 'success' ? <Check size={14} className="shrink-0" /> : null}
        <span className="line-clamp-2 wrap-anywhere">{feedback.text}</span>
      </p>
      {failed && (
        <span className="-ml-2 flex">
          {failed.demoOver ? (
            <DemoSignUp className={BUTTON} />
          ) : (
            <button type="button" onClick={() => onRetry(failed)} className={BUTTON}>
              <RotateCcw size={14} aria-hidden />
              {t.logForm.quick.retry}
            </button>
          )}
          {/* Needs no AI, so it is a way on when that failed or is used up. */}
          {failed.byHand && (
            <button type="button" onClick={() => onByHand(failed)} className={BUTTON}>
              <PencilLine size={14} aria-hidden />
              {t.logForm.quick.manual}
            </button>
          )}
        </span>
      )}
    </div>
  )
}
