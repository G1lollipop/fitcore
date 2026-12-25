'use client'

import type { ReactNode } from 'react'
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
  /** The main button. */
  action?: ReactNode
  lines?: ExerciseLine[]
  /** Says what `lines` are when they are not for today. */
  linesTitle?: string
  /** They are only a preview. */
  quiet?: boolean
  /** Not on phones. */
  footnote?: string | null
  className?: string
}

/**
 * Training on Today, in every state: a name, a short line and the main button, which
 * always stay, and the exercises under them: a row each on wide screens, all the names in
 * a few lines of text on phones. It never depends on what else is on the page, so the same
 * workout looks the same however much is logged.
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

  return (
    <section
      aria-label={t.dashboard.todayPlan.section}
      className={cn('relative flex flex-col', className)}
    >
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
                {t.dashboard.todayPlan.viewWeek}
              </button>
            )}
          </div>
        </div>
        {action && <div className="relative z-10 shrink-0">{action}</div>}
      </div>

      {lines.length > 0 && (
        <ul
          className={cn(
            'mt-1 md:mt-3',
            // Only very long names or very many go past this; the line above has the number.
            'max-md:line-clamp-5 max-md:text-[15px] max-md:leading-5 max-md:wrap-anywhere short-phone:line-clamp-3',
            quiet && 'text-muted-foreground'
          )}
        >
          {linesTitle && <li className="text-sm font-semibold max-md:leading-5 md:pt-1.5 md:pb-1">{linesTitle}</li>}
          {lines.map((line, i) => (
            <li
              key={line.key}
              className={cn(
                'max-md:inline md:flex md:items-baseline md:gap-3 md:py-2 md:text-[17px] md:leading-snug',
                i < lines.length - 1 && "max-md:after:content-[',_']"
              )}
            >
              <span
                className={cn('min-w-0 flex-1 wrap-anywhere', line.done && 'text-muted-foreground')}
              >
                {line.done && (
                  <Check
                    role="img"
                    aria-label={t.dashboard.todayPlan.done}
                    className="mr-0.5 inline size-4 align-[-0.15em] md:hidden"
                  />
                )}
                {line.name}
                {line.before && (
                  <span className="block text-sm text-muted-foreground max-md:hidden">{line.before}</span>
                )}
              </span>
              <span className="shrink-0 text-muted-foreground max-md:hidden">{line.sets}</span>
              <span
                className={cn(
                  'min-w-15 shrink-0 text-right whitespace-nowrap max-md:hidden',
                  !quiet && !line.done && 'font-bold'
                )}
              >
                {line.weight}
              </span>
            </li>
          ))}
          {footnote && <li className="py-1.5 text-sm text-muted-foreground max-md:hidden">{footnote}</li>}
        </ul>
      )}
    </section>
  )
}
