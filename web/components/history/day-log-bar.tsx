'use client'

import { useRef, useState, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { Check, Loader2, Plus, RotateCcw, X } from 'lucide-react'
import { DemoSignUp } from '@/components/demo/sign-up'
import type { DayEntry } from '@/components/dashboard/entry-row'
import { Input } from '@/components/ui/input'
import type { DayLog } from '@/hooks/use-day-log'
import { useToast } from '@/hooks/use-toast'
import { useUndoLog } from '@/hooks/use-undo-log'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import { clockLabel } from '@/lib/metrics/day-line'
import { cn } from '@/lib/utils'
import { formatDayLabel } from '@/lib/utils/date'

interface DayLogBarProps {
  dayLog: DayLog
  /** The earlier day it logs to. */
  date: string
  /** Everything on that day now, for Undo. */
  entries: DayEntry[]
  /** `all`: everything is gone, and the caches match. */
  onUndone: (all: boolean) => void
  /** Adding by hand, beside the time. */
  children: ReactNode
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))

/**
 * Quick Log for the earlier day Record shows, with the time the entries get. On phones it
 * is one button until it is needed, so that the day's entries come first.
 */
export function DayLogBar({ dayLog, date, entries, onUndone, children }: DayLogBarProps) {
  const t = useT()
  const text = t.entryTime
  const { toast } = useToast()
  const undoLog = useUndoLog()
  const [undoing, setUndoing] = useState(false)
  const { feedback, problem } = dayLog
  const inputRef = useRef<HTMLInputElement>(null)
  const [openedOn, setOpenedOn] = useState<string | null>(null)
  const day = formatDayLabel(date, t.common.locale)
  const at = clockLabel(minutesOf(dayLog.time))
  const retry = problem ? t.logForm.quick.retry : text.retryAt(at)
  const hasText = dayLog.text.trim() !== ''
  // Read back from the day: one that was deleted or moved since is not undone here.
  const undoable = entries.filter(({ log }) => feedback?.ids.includes(log.id))

  // Anything typed, on its way, failed or just logged keeps it open.
  const open =
    openedOn === date ||
    entries.length === 0 ||
    hasText ||
    dayLog.busy ||
    dayLog.failed.length > 0 ||
    problem !== null ||
    !!feedback

  const undo = async () => {
    setUndoing(true)
    const all = await undoLog(undoable, date)
    setUndoing(false)
    onUndone(all)
    if (all) dayLog.clearFeedback()
    else {
      toast({
        variant: 'destructive',
        title: t.dashboard.result.undoFailed,
        description: t.nutrition.tryLater,
      })
    }
  }

  const lineButton =
    'inline-flex h-10 shrink-0 items-center gap-1 rounded-lg px-2 font-bold text-foreground hover:bg-secondary disabled:opacity-50'

  return (
    <div className="shrink-0">
      {!open && (
        <button
          type="button"
          onClick={() => {
            // At once: a phone shows its keyboard only for a focus inside the tap.
            flushSync(() => setOpenedOn(date))
            inputRef.current?.focus()
          }}
          className="flex h-11 items-center gap-1 text-sm font-bold text-foreground underline-offset-4 hover:underline md:hidden"
        >
          <Plus size={15} aria-hidden />
          {text.addTo(day)}
        </button>
      )}
      {/* In use it stays open, also when the text is cleared. */}
      <div onFocus={() => setOpenedOn(date)} className={cn('pb-1', !open && 'max-md:hidden')}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            dayLog.submit()
          }}
          className="flex h-14 items-center gap-1 rounded-xl border-[1.5px] md:h-12 border-input bg-card pr-1 pl-3 transition-shadow focus-within:ring-[3px] focus-within:ring-ring/60"
        >
          <input
            ref={inputRef}
            type="text"
            value={dayLog.text}
            onChange={(e) => dayLog.setText(e.target.value)}
            placeholder={text.logTo(day)}
            aria-label={text.logTo(day)}
            enterKeyHint="send"
            className="h-full min-w-0 flex-1 bg-transparent text-base text-ellipsis text-foreground outline-none placeholder:text-muted-foreground"
          />
          <button
            type="submit"
            disabled={!hasText || problem !== null}
            className="h-11 shrink-0 rounded-lg bg-primary px-4 md:h-9 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/85 disabled:bg-secondary disabled:text-muted-foreground"
          >
            {t.logForm.quick.submit}
          </button>
        </form>

        <div className="mt-1 flex items-center gap-4">
          <label className="mr-auto flex h-11 items-center gap-2 text-sm text-muted-foreground">
            {text.at}
            <Input
              type="time"
              value={dayLog.time}
              onChange={(e) => dayLog.setTime(e.target.value)}
              aria-label={text.timeOf(day)}
              aria-invalid={problem !== null}
              className="h-9 w-auto px-2 font-bold text-foreground md:h-9"
            />
          </label>
          {children}
        </div>

        {/* Each until it is dealt with. */}
        {dayLog.failed.length > 0 && (
          <ul>
            {dayLog.failed.map((failure) => (
              <li
                key={failure.requestId}
                className="flex min-h-10 min-w-0 items-start gap-1 pl-1 text-[13px] font-medium text-destructive"
              >
                {/* The sentence is cut short, never the reason. */}
                <span role="alert" className="min-w-0 flex-1 self-center wrap-anywhere">
                  {failure.sentence !== dayLog.text.trim() && (
                    <>
                      “
                      <span className="inline-block max-w-16 truncate align-bottom sm:max-w-60">
                        {failure.sentence}
                      </span>
                      ”:{' '}
                    </>
                  )}
                  {failure.reason}
                </span>
                {failure.demoOver ? (
                  <DemoSignUp className={lineButton} />
                ) : (
                  <button
                    type="button"
                    onClick={() => dayLog.retry(failure)}
                    disabled={problem !== null}
                    aria-label={text.retryAria(retry, failure.sentence)}
                    className={lineButton}
                  >
                    <RotateCcw size={13} aria-hidden className="max-sm:hidden" />
                    {retry}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => dayLog.dismiss(failure)}
                  aria-label={text.dismissAria(failure.sentence)}
                  className={cn(lineButton, 'w-10 justify-center px-0')}
                >
                  <X size={15} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}

        {problem ? (
          <p role="alert" className="px-1 py-1 text-[13px] font-medium text-destructive">
            {tError(t, problem)}
          </p>
        ) : feedback ? (
          <p
            role="status"
            className="flex min-h-8 min-w-0 items-center gap-1 px-1 text-[13px] font-medium text-foreground"
          >
            {feedback.ids.length > 0 && <Check size={14} aria-hidden className="shrink-0" />}
            <span className="line-clamp-2 min-w-0 wrap-anywhere">{feedback.text}</span>
            {undoable.length > 0 && (
              <button
                type="button"
                onClick={() => void undo()}
                disabled={undoing}
                aria-label={text.undoAria}
                className={lineButton}
              >
                {undoing ? t.dashboard.result.undoing : t.dashboard.result.undo}
              </button>
            )}
          </p>
        ) : dayLog.busy ? (
          <p
            role="status"
            className="flex min-h-8 items-center gap-1.5 px-1 text-[13px] font-medium text-muted-foreground"
          >
            <Loader2 size={13} aria-hidden className="animate-spin" />
            {text.logging(day)}
          </p>
        ) : hasText ? (
          <p role="status" className="px-1 py-1 text-[13px] text-muted-foreground">
            {text.goesTo(day, at)}
          </p>
        ) : null}
      </div>
    </div>
  )
}
