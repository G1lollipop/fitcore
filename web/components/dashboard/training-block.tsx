'use client'

import type { CSSProperties, ReactNode } from 'react'
import { Check } from 'lucide-react'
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
  /** One short line. */
  summary: ReactNode
  /** Opens the whole week. */
  onWeek?: () => void
  /** Only "Change plan" opens the week, not a tap anywhere on the block. */
  weekLinkOnly?: boolean
  /** Opens the whole workout, where a phone shows only a part. Default: `onWeek`. */
  onMore?: () => void
  /** The exercise that has to be in sight. */
  current?: number
  /** The main button. */
  action?: ReactNode
  lines?: ExerciseLine[]
  /** Says what `lines` are when they are not for today. */
  linesTitle?: string
  /** They are only a preview. */
  quiet?: boolean
  /** Not on phones. */
  footnote?: string | null
  /** Rows that something under the block needs. */
  below?: number
  className?: string
}

/** How many rows can fit, as `.exercise-rows` in `app/globals.css` asks for them. */
const FITS = [2, 3, 4, 5, 6, 7, 8, 9]

/**
 * What a phone shows of `count` rows, for each height: all of them, or as many as leave a
 * line for "+4 more", with the row `current` in sight.
 */
function rowsThatFit(count: number, current: number, taken: number) {
  return FITS.map((fits) => {
    const room = fits - taken
    if (count <= room) return { fits, from: 0, to: count, more: 0 }
    const from = Math.min(current, count - room + 1)
    return { fits, from, to: from + room - 1, more: count - room + 1 }
  })
}

/**
 * Training on Today, in every state: a name, a short line and the main button, which
 * always stay, and the exercises under them, a row each. Phones show as many as their
 * height has room for, and how many more there are. It never depends on what else is on
 * the page, so the same workout looks the same however much is logged.
 */
export function TrainingBlock({
  title,
  status,
  summary,
  onWeek,
  weekLinkOnly = false,
  onMore = onWeek,
  current = 0,
  action,
  lines = [],
  linesTitle,
  quiet = false,
  footnote,
  below = 0,
  className,
}: TrainingBlockProps) {
  const t = useT()
  const text = t.dashboard.todayPlan
  const titled = linesTitle ? 1 : 0
  const shown = rowsThatFit(lines.length, current, titled)
  const fitsWhere = (test: (one: (typeof shown)[number]) => boolean) =>
    shown
      .filter(test)
      .map(({ fits }) => fits)
      .join(' ')
  const cutShort = [...new Set(shown.map(({ more }) => more))].filter((more) => more > 0)
  const anyWeight = lines.some((line) => line.weight)

  return (
    <section aria-label={text.section} className={cn('relative flex flex-col', className)}>
      <div className="flex min-h-13 shrink-0 items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="font-display truncate text-xl leading-tight font-bold md:text-2xl">
            {title}
          </h2>
          {status && <p className="truncate text-sm font-semibold md:text-[15px]">{status}</p>}
          <div className="mt-0.5 flex gap-x-1.5 text-sm text-muted-foreground md:text-[15px]">
            <p className="min-w-0 truncate">{summary}</p>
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
                {text.viewWeek}
              </button>
            )}
          </div>
        </div>
        {action && <div className="relative z-10 shrink-0">{action}</div>}
      </div>

      {lines.length > 0 && (
        <div
          className="exercise-rows mt-1 shrink-0 md:mt-3"
          style={
            {
              '--rows': Math.min(lines.length + titled, FITS.at(-1)!),
              // Another line of words above or below takes the place of a row.
              '--taken': (status ? 1 : 0) + below,
            } as CSSProperties
          }
        >
          <ul className={cn(quiet && 'text-muted-foreground')}>
            {linesTitle && (
              <li className="truncate text-sm font-semibold max-md:flex max-md:h-(--row-h) max-md:items-center md:pt-1.5 md:pb-1">
                {linesTitle}
              </li>
            )}
            {lines.map((line, i) => (
              <li
                key={line.key}
                data-fits={fitsWhere(({ from, to }) => i >= from && i < to)}
                className="flex gap-3 text-[17px] leading-snug max-md:h-(--row-h) max-md:items-center short-phone:text-base md:items-baseline md:py-2"
              >
                <span
                  className={cn(
                    'min-w-0 flex-1 max-md:truncate md:wrap-anywhere',
                    line.done && 'text-muted-foreground'
                  )}
                >
                  {line.done && (
                    <Check
                      role="img"
                      aria-label={text.done}
                      className="mr-1 inline size-4 align-[-0.15em] md:hidden"
                    />
                  )}
                  {line.name}
                  {line.before && (
                    <span className="block text-sm text-muted-foreground max-md:hidden">
                      {line.before}
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-muted-foreground max-md:text-[15px]">
                  {line.sets}
                </span>
                <span
                  className={cn(
                    'min-w-15 shrink-0 text-right whitespace-nowrap max-md:min-w-12',
                    // No empty column beside a workout without weights.
                    !anyWeight && 'max-md:hidden',
                    !quiet && !line.done && 'font-bold'
                  )}
                >
                  {line.weight}
                </span>
              </li>
            ))}
            {cutShort.map((more) => (
              <li
                key={`more-${more}`}
                data-fits={fitsWhere((one) => one.more === more)}
                className="flex h-(--row-h) items-center text-[15px] text-muted-foreground md:hidden"
              >
                {onMore ? (
                  <button
                    type="button"
                    onClick={onMore}
                    aria-label={text.allExercises(lines.length)}
                    // 44px tall, in the height of a row.
                    className="relative w-full text-left after:absolute after:inset-x-0 after:top-1/2 after:h-11 after:-translate-y-1/2"
                  >
                    {text.moreExercises(more)}
                  </button>
                ) : (
                  text.moreExercises(more)
                )}
              </li>
            ))}
            {footnote && (
              <li className="py-1.5 text-sm text-muted-foreground max-md:hidden">{footnote}</li>
            )}
          </ul>
        </div>
      )}
    </section>
  )
}
