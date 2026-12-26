// web/components/history/day-timeline.tsx
'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { useT } from '@/lib/i18n/provider'
import { useHistoryActions } from '@/lib/queries/history'
import type { DayChange } from '@/lib/queries/log-changes'
import { cn } from '@/lib/utils'
import { EntryRow, mergeEntries, type DayEntry } from '@/components/dashboard/entry-row'
import { StoredMealPage } from '@/components/dashboard/stored-meal-page'
import { DietLogEditDialog } from '@/components/log-form/diet-log-edit-dialog'
import { WorkoutLogEditDialog } from '@/components/log-form/workout-log-edit-dialog'
import type { EntryDays } from '@/components/log-form/when-fields'
import type { DayLog } from '@/hooks/use-day-log'
import { useDeleteEntry } from '@/hooks/use-delete-entry'
import { WorkoutEditSheet } from '@/components/training/workout-edit-sheet'
import { DayLogBar } from './day-log-bar'
import { WorkoutDetailSheet } from './workout-detail-sheet'
import type { NutritionDayData } from '@/app/actions/history'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'

interface DayTimelineProps {
  /** The day shown, as the `YYYY-MM-DD` the logs are stored under. */
  dateStr: string
  /** Logging a sentence to this day. Not for today, which has its own log bar. */
  dayLog?: DayLog
  userId?: string
  dietData?: NutritionDayData
  workoutLogs?: WorkoutLogItem[]
  onChange?: (change: DayChange) => void
  /** Entries whose values are an unchecked AI estimate. */
  markedIds?: ReadonlySet<string>
  /** An entry was opened and saved. */
  onChecked?: (id: string) => void
  /** A tap on an entry. True: it was opened elsewhere. */
  onOpen?: (entry: DayEntry) => boolean
  className?: string
}

const NONE: ReadonlySet<string> = new Set()

/** Everything logged on one day, from morning to evening, with ways to add, edit and delete. */
export function DayTimeline({
  dateStr,
  dayLog,
  userId,
  dietData,
  workoutLogs,
  onChange,
  markedIds = NONE,
  onChecked,
  onOpen,
  className,
}: DayTimelineProps) {
  const t = useT()
  const history = useHistoryActions()
  const { deleteEntry, confirmDialog } = useDeleteEntry(userId)
  const [editing, setEditing] = useState<DayEntry | null>(null)
  const [byHand, setByHand] = useState(false)
  // So does a photographed meal on its foods.
  const [openMeal, setOpenMeal] = useState<string | null>(null)
  // A workout opens on its sets first; editing is one tap further.
  const [viewing, setViewing] = useState<WorkoutLogItem | null>(null)
  const [correcting, setCorrecting] = useState<WorkoutLogItem | null>(null)
  const [adding, setAdding] = useState<'diet' | 'workout' | null>(null)

  // The parent decides what to read again. `patched`: this day's caches already
  // hold the result.
  const handleChanged = (
    kind: DayChange['kind'],
    patched: boolean,
    edited?: DietLogItem | WorkoutLogItem,
    days?: EntryDays
  ) => {
    if (onChange) onChange({ date: dateStr, kind, patched, edited, movedTo: days?.to, tried: days?.tried })
    else history.invalidateDate(dateStr)
  }

  const entries = useMemo(
    () => mergeEntries(dietData?.dietLogs ?? [], workoutLogs ?? []),
    [dietData, workoutLogs]
  )

  // What a sentence became has its place by time, which may be out of sight.
  const listRef = useRef<HTMLUListElement>(null)
  const feedback = dayLog?.feedback
  const loggedId = feedback?.ids[0]
  useEffect(() => {
    if (!loggedId) return
    listRef.current
      ?.querySelector(`[data-entry="${loggedId}"]`)
      ?.scrollIntoView?.({ block: 'nearest' })
  }, [loggedId])

  const handleEdited = (saved?: DietLogItem | WorkoutLogItem, days?: EntryDays) => {
    if (!editing) return
    onChecked?.(editing.log.id)
    handleChanged(editing.kind, false, saved, days)
  }

  // By hand, for the day being viewed.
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

  const open = (entry: DayEntry) => {
    if (onOpen?.(entry)) return
    if (entry.kind === 'workout') return setViewing(entry.log)
    if (entry.log.meal) return setOpenMeal(entry.log.id)
    setByHand(false)
    setEditing(entry)
  }

  const dialogs = (
    <>
      <WorkoutDetailSheet
        log={viewing}
        onClose={() => setViewing(null)}
        onEdit={(log) => {
          setViewing(null)
          setEditing({ kind: 'workout', log })
        }}
        onEditSets={(log) => {
          setViewing(null)
          setCorrecting(log)
        }}
      />
      <WorkoutEditSheet
        log={correcting}
        onClose={() => setCorrecting(null)}
        onSaved={(log) => handleChanged('workout', false, log)}
        onUnconfirmed={() => handleChanged('workout', false)}
        onEditDetails={(log) => setEditing({ kind: 'workout', log })}
      />
      {openMeal && (
        <StoredMealPage
          key={openMeal}
          log={dietData?.dietLogs.find((log) => log.id === openMeal)}
          date={dateStr}
          marked={markedIds.has(openMeal)}
          onClose={() => setOpenMeal(null)}
          onChecked={() => onChecked?.(openMeal)}
          onEdit={(log, startByHand) => {
            setByHand(startByHand)
            setEditing({ kind: 'food', log })
          }}
          onChanged={(patched) => handleChanged('food', !!patched)}
        />
      )}
      <DietLogEditDialog startByHand={byHand} quiet={!!openMeal} log={editing?.kind === 'food' ? editing.log : null} marked={!!editing && markedIds.has(editing.log.id)} dateStr={dateStr} onClose={() => setEditing(null)} onSuccess={handleEdited} onUnconfirmed={(days) => handleChanged('food', false, undefined, days)} onDelete={(log) => deleteEntry({ kind: 'food', log }, dateStr, closeEditor)} />
      <WorkoutLogEditDialog log={editing?.kind === 'workout' ? editing.log : null} dateStr={dateStr} onClose={() => setEditing(null)} onSuccess={handleEdited} onUnconfirmed={(days) => handleChanged('workout', false, undefined, days)} onDelete={(log) => deleteEntry({ kind: 'workout', log }, dateStr, closeEditor)} />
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
    <section className={cn('flex flex-col', className)}>
      {userId && dayLog ? (
        <DayLogBar
          dayLog={dayLog}
          date={dateStr}
          entries={entries}
          onUndone={(all) => handleChanged('both', all)}
        >
          {addButton('diet', t.history.addFood)}
          {addButton('workout', t.history.addWorkout)}
        </DayLogBar>
      ) : userId ? (
        <div className="flex shrink-0 items-center gap-5">
          {addButton('diet', t.history.addFood)}
          {addButton('workout', t.history.addWorkout)}
        </div>
      ) : null}

      <ul ref={listRef}>
        {entries.length === 0 && (
          <li className="py-3 text-[17px] text-muted-foreground">{t.history.empty}</li>
        )}
        {entries.map((entry) => {
          const { id, pending } = entry.log
          const name = entry.kind === 'food' ? entry.log.food_name : entry.log.workout_name
          return (
            <li
              key={id}
              data-entry={id}
              // Scrolled to after logging: clear of the top bar, the day's row and the tab bar.
              className="flex scroll-mt-[calc(var(--topbar-h)+env(safe-area-inset-top)+4rem)] scroll-mb-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+0.5rem)] items-center gap-2"
            >
              <div className="min-w-0 flex-1">
                <EntryRow
                  entry={entry}
                  marked={markedIds.has(id)}
                  detailed
                  timeBelow
                  actionLabel={entry.kind === 'workout' ? t.trainingHistory.openAria(name) : undefined}
                  onEdit={() => open(entry)}
                  // Up to the delete button, not under it.
                  className="mr-0 w-[calc(100%+0.5rem)] pr-1"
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
