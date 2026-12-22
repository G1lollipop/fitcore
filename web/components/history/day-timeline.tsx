// web/components/history/day-timeline.tsx
'use client'

import { useMemo, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { useT } from '@/lib/i18n/provider'
import { useHistoryActions } from '@/lib/queries/history'
import type { DayChange } from '@/lib/queries/log-changes'
import { cn } from '@/lib/utils'
import { EntryRow, mergeEntries, type DayEntry } from '@/components/dashboard/entry-row'
import { DietLogEditDialog } from '@/components/log-form/diet-log-edit-dialog'
import { WorkoutLogEditDialog } from '@/components/log-form/workout-log-edit-dialog'
import { useDeleteEntry } from '@/hooks/use-delete-entry'
import { WorkoutDetailSheet } from './workout-detail-sheet'
import type { NutritionDayData } from '@/app/actions/history'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'

interface DayTimelineProps {
  /** The day shown, as the `YYYY-MM-DD` the logs are stored under. */
  dateStr: string
  userId?: string
  dietData?: NutritionDayData
  workoutLogs?: WorkoutLogItem[]
  onChange?: (change: DayChange) => void
  /** Entries whose values are an unchecked AI estimate. */
  markedIds?: ReadonlySet<string>
  /** An entry was opened and saved. */
  onChecked?: (id: string) => void
  className?: string
}

const NONE: ReadonlySet<string> = new Set()

/** Everything logged on one day, newest first, with ways to add, edit and delete. */
export function DayTimeline({
  dateStr,
  userId,
  dietData,
  workoutLogs,
  onChange,
  markedIds = NONE,
  onChecked,
  className,
}: DayTimelineProps) {
  const t = useT()
  const history = useHistoryActions()
  const { deleteEntry, confirmDialog } = useDeleteEntry(userId)
  const [editing, setEditing] = useState<DayEntry | null>(null)
  // A workout opens on its sets first; editing is one tap further.
  const [viewing, setViewing] = useState<WorkoutLogItem | null>(null)
  const [adding, setAdding] = useState<'diet' | 'workout' | null>(null)

  // The parent decides what to read again. `patched`: this day's caches already
  // hold the result.
  const handleChanged = (kind: DayChange['kind'], patched: boolean, food?: DietLogItem) => {
    if (onChange) onChange({ date: dateStr, kind, patched, food })
    else history.invalidateDate(dateStr)
  }

  const entries = useMemo(
    () => mergeEntries(dietData?.dietLogs ?? [], workoutLogs ?? []),
    [dietData, workoutLogs]
  )

  const handleEdited = (saved?: DietLogItem | WorkoutLogItem) => {
    if (!editing) return
    onChecked?.(editing.log.id)
    handleChanged(editing.kind, false, saved && 'food_name' in saved ? saved : undefined)
  }

  // Manual entry for the day being viewed — the only way to back-date an
  // entry or to log a workout by hand (Quick Log always logs to today).
  const addButton = (kind: 'diet' | 'workout', label: string) => (
    <button
      type="button"
      onClick={() => setAdding(kind)}
      className="flex h-11 items-center gap-1 text-sm font-bold text-foreground underline-offset-4 hover:underline"
    >
      <Plus size={15} aria-hidden />
      {label}
    </button>
  )

  const closeEditor = () => setEditing(null)

  const dialogs = (
    <>
      <WorkoutDetailSheet
        log={viewing}
        onClose={() => setViewing(null)}
        onEdit={(log) => {
          setViewing(null)
          setEditing({ kind: 'workout', log })
        }}
      />
      <DietLogEditDialog log={editing?.kind === 'food' ? editing.log : null} onClose={() => setEditing(null)} onSuccess={handleEdited} onUnconfirmed={() => handleChanged('food', false)} onDelete={(log) => deleteEntry({ kind: 'food', log }, dateStr, closeEditor)} />
      <WorkoutLogEditDialog log={editing?.kind === 'workout' ? editing.log : null} onClose={() => setEditing(null)} onSuccess={handleEdited} onUnconfirmed={() => handleChanged('workout', false)} onDelete={(log) => deleteEntry({ kind: 'workout', log }, dateStr, closeEditor)} />
      <DietLogEditDialog
        mode="create"
        open={adding === 'diet'}
        dateStr={dateStr}
        onClose={() => setAdding(null)}
        onSuccess={(created) => {
          if (created) history.addPendingFood(dateStr, created)
          handleChanged('food', !!created)
        }}
        onUnconfirmed={() => handleChanged('food', false)}
      />
      <WorkoutLogEditDialog
        mode="create"
        open={adding === 'workout'}
        dateStr={dateStr}
        onClose={() => setAdding(null)}
        onSuccess={(created) => {
          if (created) history.addPendingWorkout(dateStr, created)
          handleChanged('workout', !!created)
        }}
        onUnconfirmed={() => handleChanged('workout', false)}
      />
      {confirmDialog}
    </>
  )

  return (
    <section className={cn('flex min-h-0 flex-col max-md:flex-1', className)}>
      {userId && (
        <div className="flex shrink-0 items-center gap-5">
          {addButton('diet', t.history.addFood)}
          {addButton('workout', t.history.addWorkout)}
        </div>
      )}

      {/* On phones the list takes the space that is left and scrolls inside it.
          `relative` keeps the rows' screen-reader text inside the scroller too. */}
      <ul className="relative max-md:-mx-2 max-md:min-h-0 max-md:px-2 max-md:flex-1 max-md:overflow-y-auto max-md:overscroll-contain">
        {entries.length === 0 && (
          <li className="border-t border-border py-3 text-[15px] text-muted-foreground">{t.history.empty}</li>
        )}
        {entries.map((entry) => {
          const { id, pending } = entry.log
          const name = entry.kind === 'food' ? entry.log.food_name : entry.log.workout_name
          return (
            <li key={id} className="flex items-center gap-1 border-t border-border">
              <div className="min-w-0 flex-1">
                <EntryRow
                  entry={entry}
                  marked={markedIds.has(id)}
                  detailed
                  actionLabel={entry.kind === 'workout' ? t.trainingHistory.openAria(name) : undefined}
                  onEdit={() => (entry.kind === 'workout' ? setViewing(entry.log) : setEditing(entry))}
                  className="border-t-0"
                />
              </div>
              {/* A Quick Log entry still being parsed has no row to delete yet. */}
              {userId && !pending && (
                <button
                  type="button"
                  onClick={() => deleteEntry(entry, dateStr)}
                  aria-label={t.nutrition.deleteAria(name)}
                  className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-destructive"
                >
                  <Trash2 size={16} aria-hidden />
                </button>
              )}
            </li>
          )
        })}
      </ul>

      {dialogs}
    </section>
  )
}
