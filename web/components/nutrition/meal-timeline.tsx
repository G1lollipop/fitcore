'use client'

import { Trash2 } from 'lucide-react'
import { useMemo, useState, useTransition } from 'react'
import { deleteDietLog } from '@/app/actions/logFood'
import type { DietLogItem } from '@/app/actions/types'
import { EntryRow } from '@/components/dashboard/entry-row'
import { DietLogEditDialog } from '@/components/log-form/diet-log-edit-dialog'
import { EmptyState } from '@/components/ui/empty-state'
import { useToast } from '@/hooks/use-toast'
import { ActionError } from '@/lib/errors'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import { sumMacros } from '@/lib/metrics/macros'
import { cn } from '@/lib/utils'
import { MEAL_ORDER, groupByMealSlot } from '@/lib/utils/meal-slot'
import { settle } from '@/lib/utils/settle'

interface MealTimelineProps {
  logs: DietLogItem[]
  userId?: string
  /** An entry was deleted, or edited: then `saved` is the entry as it is now. */
  onChange?: (saved?: DietLogItem) => void
  className?: string
}

/**
 * The day's food grouped into meals by the hour it was logged, each with its
 * total. Meals without an entry are left out.
 */
export function MealTimeline({ logs, userId, onChange, className }: MealTimelineProps) {
  const t = useT()
  const [editing, setEditing] = useState<DietLogItem | null>(null)
  const groups = useMemo(() => groupByMealSlot(logs), [logs])
  const populated = MEAL_ORDER.filter((slot) => groups[slot].length > 0)

  if (populated.length === 0) {
    return (
      <EmptyState
        title={t.nutrition.empty.title}
        description={t.nutrition.empty.description}
        size="inset"
        className={className}
      />
    )
  }

  return (
    <>
      <div className={cn('space-y-6', className)}>
        {populated.map((slot) => {
          const totals = sumMacros(groups[slot])
          return (
            <section key={slot}>
              <header className="flex items-baseline justify-between gap-3 pb-1.5">
                <h4 className="text-base font-extrabold text-foreground">{t.nutrition.meals[slot]}</h4>
                <p className="text-[13px] text-muted-foreground">
                  {t.nutrition.macroLine(
                    Math.round(totals.protein),
                    Math.round(totals.carbs),
                    Math.round(totals.fat)
                  )}{' '}
                  · {Math.round(totals.calories).toLocaleString('en-US')} {t.common.kcal}
                </p>
              </header>
              <ul className="border-b border-border">
                {groups[slot].map((log) => (
                  <MealRow key={log.id} log={log} userId={userId} onChange={onChange} onEdit={setEditing} />
                ))}
              </ul>
            </section>
          )
        })}
      </div>
      <DietLogEditDialog log={editing} onClose={() => setEditing(null)} onSuccess={onChange} onUnconfirmed={onChange} />
    </>
  )
}

interface MealRowProps {
  log: DietLogItem
  userId?: string
  onChange?: () => void
  onEdit: (log: DietLogItem) => void
}

function MealRow({ log, userId, onChange, onEdit }: MealRowProps) {
  const { toast } = useToast()
  const t = useT()
  const [isPending, startTransition] = useTransition()

  const handleDelete = () => {
    if (!userId || isPending) return
    startTransition(async () => {
      const result = await settle(deleteDietLog(log.id))
      // Already gone (an earlier try whose answer was lost) is what was asked for.
      if (!result.success && result.error !== ActionError.RECORD_NOT_FOUND) {
        toast({
          variant: 'destructive',
          title: t.nutrition.deleteFailed,
          description: result.error ? tError(t, result.error) : t.nutrition.tryLater,
        })
        return
      }
      toast({ title: t.nutrition.deleted, description: log.food_name })
      onChange?.()
    })
  }

  return (
    <li className={cn('flex items-center gap-1 border-t border-border', isPending && 'opacity-40')}>
      <div className="min-w-0 flex-1">
        <EntryRow
          entry={{ kind: 'food', log }}
          detailed
          onEdit={() => onEdit(log)}
          className="border-t-0"
        />
      </div>
      {userId && !log.pending && (
        <button
          type="button"
          onClick={handleDelete}
          disabled={isPending}
          aria-label={t.nutrition.deleteAria(log.food_name)}
          className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-destructive"
        >
          <Trash2 size={16} aria-hidden />
        </button>
      )}
    </li>
  )
}
