'use client'

import { useT } from '@/lib/i18n/provider'
import type { DailyTargets } from '@/lib/metrics/daily-targets'
import { cn } from '@/lib/utils'

/** Where suggested targets come from, why there is no deficit, and that they are estimates. */
export function TargetNotes({
  targets,
  exercise = false,
  className,
}: {
  targets: Pick<DailyTargets, 'goal' | 'basis' | 'maintenance' | 'calories'>
  /** Say that workouts are already counted. */
  exercise?: boolean
  className?: string
}) {
  const text = useT().goals
  const { basis } = targets
  return (
    <div className={cn('space-y-1 text-sm text-muted-foreground', className)}>
      {(basis === 'under18' || basis === 'lowWeight') && (
        <p className="font-medium text-foreground">{text.noDeficit[basis]}</p>
      )}
      <p className="font-medium text-foreground">{text.how(targets)}</p>
      {exercise && <p>{text.exercise}</p>}
      <p>{text.estimate}</p>
    </div>
  )
}
