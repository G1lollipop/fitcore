'use client'

import { Trash2 } from 'lucide-react'
import { useMemo } from 'react'
import type { DietLogItem } from '@/app/actions/types'
import { useEntryEditor } from '@/hooks/use-entry-editor'
import { EntryRow } from '@/components/dashboard/entry-row'
import type { EntryDays } from '@/components/log-form/when-fields'
import { EmptyState } from '@/components/ui/empty-state'
import { useDeleteEntry } from '@/hooks/use-delete-entry'
import { useT } from '@/lib/i18n/provider'
import { sumMacros } from '@/lib/metrics/macros'
import { useLogChanges } from '@/lib/queries/log-changes'
import { cn } from '@/lib/utils'
import { MEAL_ORDER, groupByMealSlot } from '@/lib/utils/meal-slot'

interface MealTimelineProps {
  logs: DietLogItem[]
  /** The day the logs are stored under (`YYYY-MM-DD`). */
  dateStr: string
  userId?: string
  /** Entries whose values are an unchecked AI estimate: the editor shows them as one. */
  markedIds?: ReadonlySet<string>
  /** An entry was edited: `saved` is the entry as it is now, `days` where it was and is. */
  onChange?: (saved?: DietLogItem, days?: EntryDays) => void
  className?: string
}

/**
 * The day's food grouped into meals by the hour it was logged, each with its
 * total. Meals without an entry are left out.
 */
export function MealTimeline({
  logs,
  dateStr,
  userId,
  markedIds,
  onChange,
  className,
}: MealTimelineProps) {
  const t = useT()
  const { handleLogged } = useLogChanges()
  // Food is never asked about first, so there is no confirm dialog to render.
  const { deleteEntry } = useDeleteEntry(userId)
  const { open, editor } = useEntryEditor({
    date: dateStr,
    foods: logs,
    markedIds,
    onChecked: (id) => {
      const log = logs.find((log) => log.id === id)
      if (log && markedIds?.has(id)) onChange?.(log)
    },
    // Only food is listed here.
    onSaved: (saved, days) => onChange?.(saved as DietLogItem, days),
    onUnconfirmed: (_, days) => onChange?.(undefined, days),
    onMealChanged: handleLogged,
    onDelete: (entry, then) => deleteEntry(entry, dateStr, then),
  })
  const groups = useMemo(() => groupByMealSlot(logs), [logs])
  const populated = MEAL_ORDER.filter((slot) => groups[slot].length > 0)

  if (populated.length === 0) {
    return (
      <EmptyState
        title={t.nutrition.empty.title}
        description={t.nutrition.empty.description}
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
              <header className="flex items-baseline justify-between gap-3 pb-0.5">
                <h4 className="text-base font-bold text-foreground">{t.nutrition.meals[slot]}</h4>
                <p className="text-[13px] text-muted-foreground">
                  {t.nutrition.macroLine(
                    Math.round(totals.protein),
                    Math.round(totals.carbs),
                    Math.round(totals.fat)
                  )}{' '}
                  · {Math.round(totals.calories).toLocaleString('en-US')} {t.common.kcal}
                </p>
              </header>
              <ul>
                {groups[slot].map((log) => (
                  <MealRow
                    key={log.id}
                    log={log}
                    onEdit={() => open({ kind: 'food', log })}
                    onDelete={userId ? () => deleteEntry({ kind: 'food', log }, dateStr) : undefined}
                  />
                ))}
              </ul>
            </section>
          )
        })}
      </div>
      {editor}
    </>
  )
}

interface MealRowProps {
  log: DietLogItem
  onEdit: (log: DietLogItem) => void
  onDelete?: () => void
}

function MealRow({ log, onEdit, onDelete }: MealRowProps) {
  const t = useT()
  return (
    <li className="flex items-center gap-1">
      <div className="min-w-0 flex-1">
        <EntryRow
          entry={{ kind: 'food', log }}
          detailed
          onEdit={() => onEdit(log)}
          className="mr-0 w-[calc(100%+0.5rem)] pr-1"
        />
      </div>
      {onDelete && !log.pending && (
        <button
          type="button"
          onClick={onDelete}
          aria-label={t.nutrition.deleteAria(log.food_name)}
          className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-destructive"
        >
          <Trash2 size={16} aria-hidden />
        </button>
      )}
    </li>
  )
}
