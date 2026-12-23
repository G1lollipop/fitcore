'use client'

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'

export interface ExerciseLine {
  key: string
  name: string
  /** "4 × 6–8", or "2 of 4" while training. */
  sets: string
  /** "155 lb", in the user's unit. */
  weight?: string
  /** Every planned set is logged. */
  done?: boolean
  /** What was lifted last time. */
  before?: string
}

interface TrainingBlockProps {
  title: string
  /** Between the name and the summary, for a workout that is going on. */
  status?: string
  /** One short line. `shown` of the exercises fit below it. */
  summary: (shown: number) => ReactNode
  /** Opens the whole week. */
  onWeek?: () => void
  /** Only "Change plan" opens the week, not a tap anywhere on the block. */
  weekLinkOnly?: boolean
  /** The main button. */
  action?: ReactNode
  lines?: ExerciseLine[]
  /** Says what `lines` are when they are not for today. */
  linesTitle?: string
  /** They are only a preview. */
  quiet?: boolean
  /** The first thing to go where room is short. */
  footnote?: string | null
  className?: string
}

/**
 * Training on Today, in every state: a name, a short line and the main button, which
 * always stay, and the exercises under them. On phones the exercises get the height
 * that the day's log leaves, and go one whole row at a time as that fills up.
 */
export function TrainingBlock({
  title,
  status,
  summary,
  onWeek,
  weekLinkOnly = false,
  action,
  lines = [],
  linesTitle,
  quiet = false,
  footnote,
  className,
}: TrainingBlockProps) {
  const t = useT()
  const { listRef, shown } = useRowsThatFit(lines.length)

  return (
    <section
      aria-label={t.dashboard.todayPlan.section}
      className={cn('relative flex min-h-13 flex-col', className)}
    >
      <div className="flex min-h-13 shrink-0 items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-display truncate text-xl leading-tight font-bold md:text-2xl">
            {title}
          </h2>
          {status && <p className="truncate text-sm font-semibold md:text-[15px]">{status}</p>}
          <div className="mt-0.5 flex gap-x-1.5 text-sm text-muted-foreground md:text-[15px]">
            <p className="min-w-0 truncate">{summary(shown)}</p>
            {onWeek && (
              <button
                type="button"
                onClick={onWeek}
                className={cn(
                  'shrink-0 underline decoration-border underline-offset-4 hover:text-foreground',
                  // The whole block is its target; the main button lies above it.
                  weekLinkOnly ? '-my-3 py-3' : 'after:absolute after:inset-0'
                )}
              >
                {t.dashboard.todayPlan.viewWeek}
              </button>
            )}
          </div>
        </div>
        {action && <div className="relative z-10 shrink-0">{action}</div>}
      </div>

      {lines.length > 0 && (
        <ul
          ref={listRef}
          className={cn(
            'mt-1 min-h-0 md:mt-3',
            // A row that does not fit wraps into a second column, which is cut off. The
            // empty first item lets the first row do so too.
            "max-md:flex max-md:flex-col max-md:flex-wrap max-md:overflow-hidden max-md:before:h-0 max-md:before:w-full max-md:before:content-['']",
            quiet && 'text-muted-foreground'
          )}
        >
          {linesTitle && <li className="w-full pt-1.5 pb-1 text-sm font-semibold">{linesTitle}</li>}
          {lines.map((line) => (
            <li
              key={line.key}
              data-exercise
              className="flex w-full items-baseline gap-3 py-2 text-[17px] leading-snug short-phone:gap-2 short-phone:py-1.5 short-phone:text-[15px]"
            >
              <span
                className={cn('min-w-0 flex-1 wrap-anywhere', line.done && 'text-muted-foreground')}
              >
                {line.name}
                {line.before && (
                  <span className="block text-sm text-muted-foreground">{line.before}</span>
                )}
              </span>
              <span className="shrink-0 text-muted-foreground">{line.sets}</span>
              <span
                className={cn(
                  'min-w-15 shrink-0 text-right whitespace-nowrap short-phone:min-w-12',
                  !quiet && !line.done && 'font-bold'
                )}
              >
                {line.weight}
              </span>
            </li>
          ))}
          {footnote && <li className="w-full py-1.5 text-sm text-muted-foreground">{footnote}</li>}
        </ul>
      )}
    </section>
  )
}

/** How many of `count` exercises are in sight. All of them, until it is measured. */
function useRowsThatFit(count: number) {
  const listRef = useRef<HTMLUListElement>(null)
  const [shown, setShown] = useState(count)
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const measure = () => {
      const edge = list.getBoundingClientRect().right
      const rows = [...list.querySelectorAll('[data-exercise]')]
      // Without a layout, as in tests, every row is at 0.
      setShown(rows.filter((row) => row.getBoundingClientRect().left < edge || edge === 0).length)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    return () => observer.disconnect()
  }, [count])
  return { listRef, shown }
}
