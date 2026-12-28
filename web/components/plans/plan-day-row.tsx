'use client'

import { ChevronDown } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { useGymUnit } from '@/components/units/units-context'
import { useT } from '@/lib/i18n/provider'
import { rowsToStructure, type DayRow, type RowProblems } from '@/lib/plans/editor-rows'
import type { DayChanges } from '@/lib/plans/plan-changes'
import { TRAINING_LIMITS } from '@/lib/training/limits'
import { cn } from '@/lib/utils'
import { numbers, PlanChangeList } from './plan-change-list'
import { ExerciseFields, RestToggle } from './plan-sheet-parts'
import type { useDragReorder, usePlanRows } from './use-plan-rows'

interface PlanDayRowProps {
  day: DayRow
  /** 0 = Monday. */
  dayIdx: number
  open: boolean
  onToggle: () => void
  isToday: boolean
  /** An adjusted plan is being looked over. */
  review: boolean
  /** What the adjustment does to this day. */
  changes?: DayChanges | null
  rows: Omit<ReturnType<typeof usePlanRows>, 'days' | 'setDays'>
  drag: ReturnType<typeof useDragReorder<string>>
  problems: RowProblems
}

/** One day of the week in the plan sheet: a line that opens in place, for exact edits. */
export function PlanDayRow({
  day,
  dayIdx,
  open,
  onToggle,
  isToday,
  review,
  changes,
  rows,
  drag,
  problems,
}: PlanDayRowProps) {
  const t = useT()
  const gym = useGymUnit()
  const weekday = t.training.calendar.weekDaysMonFirst[dayIdx]!
  const names = day.exercises.map((e) => e.name.trim()).filter(Boolean)
  // Today on a phone has only the names; the whole workout is here, one tap away.
  const whole = isToday && !review && !open && !day.rest && names.length > 0
  return (
    <li
      className={cn(
        'relative rounded-3xl',
        isToday && 'on-panel bg-panel',
        // Its fields stand together, apart from the other days.
        open && !isToday && 'bg-secondary'
      )}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-current={isToday ? 'date' : undefined}
        aria-label={t.plans.detail.editDayAria(day.name || weekday)}
        className={cn(
          'flex w-full items-center gap-3 rounded-3xl px-3 text-left transition-colors hover:bg-secondary/60',
          day.rest && !open ? 'min-h-11 py-1' : whole ? 'pt-2.5 pb-1' : 'min-h-16 py-2.5',
          // The list under it opens the day too.
          whole && 'after:absolute after:inset-0'
        )}
      >
        <span
          className={cn('w-12 shrink-0 text-sm', isToday ? 'font-bold' : 'text-muted-foreground')}
        >
          {isToday ? t.nav.dashboard : weekday}
        </span>
        <span className="min-w-0 flex-1">
          {/* Open, the fields below say all of this. */}
          {open ? null : day.rest ? (
            <span className="text-[15px] text-muted-foreground">{t.plans.detail.rest}</span>
          ) : (
            <>
              <span className="font-display block truncate text-lg leading-snug font-bold">
                {day.name.trim() || t.plans.detail.unnamedDay}
              </span>
              {!whole && (
                <span className="block truncate text-sm text-muted-foreground">
                  {names.join(', ') || t.plans.detail.noExercises}
                </span>
              )}
            </>
          )}
        </span>
        <ChevronDown
          size={18}
          aria-hidden
          className={cn(
            'shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-180'
          )}
        />
      </button>

      {whole && (
        <ul className="space-y-1 pr-3 pb-3 pl-[4.5rem] text-sm">
          {rowsToStructure([day], 'null').days[0]?.exercises.map((exercise, i) => (
            <li key={i} className="flex items-baseline gap-3">
              <span className="min-w-0 flex-1 wrap-anywhere">{exercise.name}</span>
              <span className="shrink-0 text-muted-foreground">{numbers(exercise, gym)}</span>
            </li>
          ))}
        </ul>
      )}
      {!open && changes && (
        <div className="px-3 pb-3">
          <PlanChangeList day={weekday} changes={changes} />
        </div>
      )}

      {open && (
        <div className="px-3 pb-2">
          <div className="flex items-center gap-4 pb-3">
            {!day.rest && (
              <Input
                value={day.name}
                onChange={(e) => rows.patchDay(dayIdx, { name: e.target.value })}
                maxLength={TRAINING_LIMITS.nameLength}
                aria-label={t.plans.detail.dayName}
                placeholder={t.plans.detail.dayNamePlaceholder}
                className="flex-1"
              />
            )}
            <RestToggle checked={day.rest} onChange={() => rows.toggleRest(dayIdx)} />
          </div>
          {!day.rest && (
            <ExerciseFields
              dayIdx={dayIdx}
              exercises={day.exercises}
              showWeight
              drag={drag}
              problems={problems}
              onPatch={rows.patchExercise}
              onAdd={rows.addExercise}
              onRemove={rows.removeExercise}
              onMove={rows.moveExercise}
            />
          )}
        </div>
      )}
    </li>
  )
}
