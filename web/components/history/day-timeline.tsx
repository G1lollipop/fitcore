// web/components/history/day-timeline.tsx
'use client'

import React, { useEffect, useMemo, useState, useTransition } from 'react'
import { Dumbbell, Pencil, Plus, Trash2, UtensilsCrossed } from 'lucide-react'
import { motion, AnimatePresence } from 'framer-motion'
import { useT } from '@/lib/i18n/provider'
import { useHistoryActions } from '@/lib/queries/history'
import { MEAL_ORDER, groupByMealSlot, type MealSlot } from '@/lib/utils/meal-slot'
import { workoutSummary } from '@/lib/utils/workout-summary'
import { EmptyState } from '@/components/ui/empty-state'
import { DietLogEditDialog } from '@/components/log-form/diet-log-edit-dialog'
import { WorkoutLogEditDialog } from '@/components/log-form/workout-log-edit-dialog'
import { deleteDietLog } from '@/app/actions/logFood'
import { deleteWorkoutLog } from '@/app/actions/logWorkout'
import { tError } from '@/lib/i18n'
import { useToast } from '@/hooks/use-toast'
import type { NutritionDayData } from '@/app/actions/history'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'

interface DayTimelineProps {
  /** The day shown, as the `YYYY-MM-DD` the logs are stored under. */
  dateStr: string
  userId?: string
  dietData?: NutritionDayData
  workoutLogs?: WorkoutLogItem[]
  onChange?: () => void
}

type TimelineItem =
  | { kind: 'diet'; data: DietLogItem; slot: MealSlot }
  | { kind: 'workout'; data: WorkoutLogItem }

const SLOT_EMOJI: Record<MealSlot | 'workout', string> = {
  breakfast: '🥣',
  lunch: '🥗',
  snack: '🍪',
  dinner: '🍽️',
  lateNight: '🌙',
  workout: '🏋️',
}

export function DayTimeline({ dateStr, userId, dietData, workoutLogs, onChange }: DayTimelineProps) {
  const t = useT()
  const { toast } = useToast()
  const [isPending, startTransition] = useTransition()
  const history = useHistoryActions()
  const [editingDiet, setEditingDiet] = useState<DietLogItem | null>(null)
  const [editingWorkout, setEditingWorkout] = useState<WorkoutLogItem | null>(null)
  const [adding, setAdding] = useState<'diet' | 'workout' | null>(null)
  // Delete takes two taps: the first arms the button (it turns red and says
  // "Delete?"), the second deletes. The edit and delete buttons sit side by
  // side on a phone, and a deleted entry cannot be brought back.
  const [armedDelete, setArmedDelete] = useState<string | null>(null)
  useEffect(() => {
    if (!armedDelete) return
    const timer = setTimeout(() => setArmedDelete(null), 3000)
    return () => clearTimeout(timer)
  }, [armedDelete])

  // Any change to this day: refetch the Record ranges (and the dashboard).
  // The parent's `onChange` already does both; invalidating here as well would
  // queue every refetch twice, and server actions run one at a time.
  const handleChanged = () => {
    if (onChange) onChange()
    else history.invalidateDate(dateStr)
  }

  const timelineItems = useMemo((): TimelineItem[] => {
    const items: TimelineItem[] = []

    const grouped = groupByMealSlot(dietData?.dietLogs ?? [])
    for (const slot of MEAL_ORDER) {
      for (const log of grouped[slot]) {
        items.push({ kind: 'diet', data: log, slot })
      }
    }

    // Meals first, grouped by slot; workouts after them under their own
    // heading, in the order they were logged. Interleaving them by time put
    // workouts under whichever meal heading came before them.
    const workouts = [...(workoutLogs ?? [])].sort(
      (a, b) => new Date(a.logged_at).getTime() - new Date(b.logged_at).getTime()
    )
    for (const log of workouts) {
      items.push({ kind: 'workout', data: log })
    }

    return items
  }, [dietData, workoutLogs])

  const handleDeleteDiet = (log: DietLogItem) => {
    if (!userId || isPending) return
    startTransition(async () => {
      const result = await deleteDietLog(log.id)
      if (!result.success) {
        toast({ variant: 'destructive', title: 'Delete failed', description: tError(t, result.error) })
        return
      }
      history.removeFood(dateStr, log.id)
      handleChanged()
    })
  }

  const handleDeleteWorkout = (log: WorkoutLogItem) => {
    if (!userId || isPending) return
    startTransition(async () => {
      const result = await deleteWorkoutLog(log.id)
      if (!result.success) {
        toast({ variant: 'destructive', title: 'Delete failed', description: tError(t, result.error) })
        return
      }
      history.removeWorkout(dateStr, log.id)
      handleChanged()
    })
  }

  // Manual entry for the day being viewed — the only way to back-date an
  // entry or to log a workout by hand (Quick Log always logs to today).
  const addBar = userId ? (
    <div className="mb-2 flex items-center justify-end gap-2">
      <button
        type="button"
        onClick={() => setAdding('diet')}
        className="inline-flex h-10 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-secondary md:h-8"
      >
        <Plus size={13} />
        Food
      </button>
      <button
        type="button"
        onClick={() => setAdding('workout')}
        className="inline-flex h-10 items-center gap-1.5 rounded-full border border-border bg-card px-3.5 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-secondary md:h-8"
      >
        <Plus size={13} />
        Workout
      </button>
    </div>
  ) : null

  const dialogs = (
    <>
      <DietLogEditDialog log={editingDiet} onClose={() => setEditingDiet(null)} onSuccess={handleChanged} />
      <WorkoutLogEditDialog log={editingWorkout} onClose={() => setEditingWorkout(null)} onSuccess={handleChanged} />
      <DietLogEditDialog
        mode="create"
        open={adding === 'diet'}
        dateStr={dateStr}
        onClose={() => setAdding(null)}
        onSuccess={(created) => {
          if (created) history.addPendingFood(dateStr, created)
          handleChanged()
        }}
      />
      <WorkoutLogEditDialog
        mode="create"
        open={adding === 'workout'}
        dateStr={dateStr}
        onClose={() => setAdding(null)}
        onSuccess={(created) => {
          if (created) history.addPendingWorkout(dateStr, created)
          handleChanged()
        }}
      />
    </>
  )

  if (timelineItems.length === 0) {
    return (
      <>
        {addBar}
        <EmptyState
          icon={UtensilsCrossed}
          title="No meals or workouts yet"
          description="Tap + to start logging"
          size="inset"
        />
        {dialogs}
      </>
    )
  }

  let lastSlot: MealSlot | 'workout' | '' = ''

  return (
    <>
      {addBar}
      <div className="space-y-1">
        <AnimatePresence initial={false}>
          {timelineItems.map((item) => {
            const slot = item.kind === 'diet' ? item.slot : 'workout'
            const isNewSlot = slot !== lastSlot
            if (isNewSlot) lastSlot = slot

            return (
              <React.Fragment key={item.kind === 'diet' ? `d-${item.data.id}` : `w-${item.data.id}`}>
                {isNewSlot && (
                  <div className="flex items-center gap-2 pb-1 pt-2 first:pt-0">
                    <span className="text-xs font-semibold text-muted-foreground">
                      {slot === 'workout'
                        ? `${SLOT_EMOJI.workout} ${t.nutrition.workoutsHeading}`
                        : `${SLOT_EMOJI[slot]} ${t.nutrition.meals[slot]}`}
                    </span>
                  </div>
                )}
                <motion.div
                  layout
                  initial={{ opacity: 0, x: 8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                  className="group flex min-h-14 items-center gap-2.5 rounded-xl border border-border/70 bg-card py-1.5 pl-2.5 pr-1.5"
                >
                  {item.kind === 'diet' ? (
                    <>
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                        <UtensilsCrossed size={15} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-foreground">{item.data.food_name}</p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {item.data.pending ? t.logForm.quick.homeSubmitting : `${item.data.calories} kcal`}
                          {!item.data.pending && item.data.protein != null ? ` · P${item.data.protein}` : ''}
                          {!item.data.pending && item.data.carbs != null ? ` · C${item.data.carbs}` : ''}
                          {!item.data.pending && item.data.fat != null ? ` · F${item.data.fat}` : ''}
                        </p>
                      </div>
                    </>
                  ) : (
                    <>
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-chart-3/15 text-chart-3">
                        <Dumbbell size={15} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-foreground">{item.data.workout_name}</p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {workoutSummary(item.data)}
                        </p>
                      </div>
                    </>
                  )}
                  {/* A Quick Log entry still being parsed has no row to edit yet. */}
                  {userId && !(item.kind === 'diet' && item.data.pending) && (
                    // Hidden until hover only for a real mouse: touch screens of any
                    // width (tablets included) have no hover.
                    <div className="flex shrink-0 transition-opacity can-hover:opacity-0 can-hover:group-hover:opacity-100 can-hover:group-focus-within:opacity-100">
                      <button
                        type="button"
                        onClick={() => item.kind === 'diet' ? setEditingDiet(item.data) : setEditingWorkout(item.data)}
                        className="flex size-10 items-center justify-center rounded-lg text-muted-foreground hover:bg-primary/10 hover:text-primary"
                        aria-label="Edit"
                      >
                        <Pencil size={15} />
                      </button>
                      {(() => {
                        const key = `${item.kind}-${item.data.id}`
                        const armed = armedDelete === key
                        return (
                          <button
                            type="button"
                            onClick={() => {
                              if (!armed) {
                                setArmedDelete(key)
                                return
                              }
                              setArmedDelete(null)
                              if (item.kind === 'diet') handleDeleteDiet(item.data)
                              else handleDeleteWorkout(item.data)
                            }}
                            className={
                              armed
                                ? 'flex h-10 items-center justify-center gap-1 rounded-lg bg-destructive px-2.5 text-xs font-medium text-white'
                                : 'flex size-10 items-center justify-center rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive'
                            }
                            aria-label={armed ? 'Tap again to delete' : 'Delete'}
                          >
                            <Trash2 size={15} />
                            {armed && 'Delete?'}
                          </button>
                        )
                      })()}
                    </div>
                  )}
                </motion.div>
              </React.Fragment>
            )
          })}
        </AnimatePresence>
      </div>

      {dialogs}
    </>
  )
}
