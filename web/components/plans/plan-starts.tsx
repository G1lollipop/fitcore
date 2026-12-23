'use client'

import { ArrowRight } from 'lucide-react'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'

/**
 * A few goals to start a plan from. A tap only writes the goal into the plan request,
 * where it can be changed: nothing is sent to the AI before Generate.
 */
export function PlanStarts({
  onPick,
  disabled,
  className,
}: {
  onPick: (goal: string) => void
  disabled?: boolean
  className?: string
}) {
  const text = useT().plans.ai
  return (
    <div
      role="group"
      aria-label={text.starts}
      className={cn('mt-3 low-phone:mt-2 low-phone:max-[359px]:mt-1 md:mt-5', className)}
    >
      <p aria-hidden className="text-sm text-muted-foreground low-phone:hidden md:text-[15px]">
        {text.starts}
      </p>
      <div
        // Where the rows would push the page past the screen: one line that scrolls sideways.
        className="mt-1.5 grid gap-1.5 md:mt-2 low-phone:-mx-4 low-phone:mt-0 low-phone:flex low-phone:[scrollbar-width:none] low-phone:[&::-webkit-scrollbar]:hidden low-phone:overflow-x-auto low-phone:px-4"
      >
        {text.startGoals.map((goal) => (
          <button
            key={goal}
            type="button"
            onClick={() => onPick(goal)}
            disabled={disabled}
            className="flex min-h-11 items-center justify-between gap-3 rounded-2xl bg-secondary px-4 py-2 text-left text-[15px] leading-snug font-medium transition-colors low-phone:shrink-0 hover:bg-accent disabled:opacity-50 md:min-h-12"
          >
            {goal}
            <ArrowRight
              size={16}
              aria-hidden
              className="shrink-0 text-muted-foreground low-phone:hidden"
            />
          </button>
        ))}
      </div>
    </div>
  )
}
