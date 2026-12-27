'use client'

import { ChevronDown, ChevronUp, GripVertical, Plus, Trash2 } from 'lucide-react'
import { useId, type ReactNode } from 'react'
import { Input } from '@/components/ui/input'
import { TRAINING_LIMITS } from '@/lib/training/limits'
import { useT } from '@/lib/i18n/provider'
import type { ExerciseRow, RowProblems } from '@/lib/plans/editor-rows'
import type { ExerciseField } from '@/lib/plans/plan-limits'
import { PLAN_REQUEST_MAX_LENGTH } from '@/lib/plans/adjust-plan'
import { useGymUnit } from '@/components/units/units-context'
import { liftedIn, PLANNED, textOf, typeInto } from '@/lib/units'
import { cn } from '@/lib/utils'
import type { useDragReorder } from './use-plan-rows'

interface ExerciseFieldsProps {
  dayIdx: number
  exercises: ExerciseRow[]
  /** The create form saves no weights, so it does not ask for them. */
  showWeight?: boolean
  drag: ReturnType<typeof useDragReorder<string>>
  problems?: RowProblems
  onPatch: (dayIdx: number, exIdx: number, patch: Partial<ExerciseRow>) => void
  onAdd: (dayIdx: number) => void
  onRemove: (dayIdx: number, exIdx: number) => void
  onMove: (dayIdx: number, from: number, to: number) => void
}

/**
 * The exercises of one day: the name gets a full line, the numbers
 * the line under it. Rows are reordered by dragging, or on touch screens, where
 * browsers send no drag events, with Move up / Move down in the same column.
 */
export function ExerciseFields({
  dayIdx,
  exercises,
  showWeight = false,
  drag,
  problems = {},
  onPatch,
  onAdd,
  onRemove,
  onMove,
}: ExerciseFieldsProps) {
  const t = useT()
  const gym = useGymUnit()
  const text = t.plans.detail
  const id = useId()

  /** What a field with a problem says about itself. */
  const invalid = (exIdx: number, field: ExerciseField) =>
    problems[`${dayIdx}:${exIdx}`]?.includes(field) && {
      'aria-invalid': true,
      'aria-describedby': `${id}-${exIdx}`,
    }
  const say = (field: ExerciseField) =>
    ({
      name: text.problem.name,
      sets: text.problem.sets(TRAINING_LIMITS.sets),
      reps: text.problem.reps(TRAINING_LIMITS.reps),
      weight: text.problem.weight(liftedIn(TRAINING_LIMITS.weightKg, gym), gym),
    })[field]

  const number = (exIdx: number, key: 'sets' | 'repsMin' | 'repsMax' | 'weight', label: string) => (
    <Input
      {...invalid(exIdx, key === 'repsMin' || key === 'repsMax' ? 'reps' : key)}
      value={
        key === 'weight'
          ? textOf(PLANNED, exercises[exIdx]!.weight, gym)
          : exercises[exIdx]![key]
      }
      onChange={(e) => {
        const typed = e.target.value
        onPatch(
          dayIdx,
          exIdx,
          key === 'weight'
            ? { weight: typeInto(PLANNED, exercises[exIdx]!.weight, typed, gym) }
            : { [key]: typed }
        )
      }}
      type="number"
      inputMode={key === 'weight' ? 'decimal' : 'numeric'}
      // Half-kilo weights are normal; without it the field reports them invalid.
      step={key === 'weight' ? 'any' : 1}
      aria-label={label}
      placeholder={key === 'weight' ? '–' : undefined}
      className="px-1 text-center font-bold"
    />
  )

  const move = (exIdx: number, by: 1 | -1) => {
    const Icon = by === 1 ? ChevronDown : ChevronUp
    const { name } = exercises[exIdx]!
    return (
      <button
        type="button"
        onClick={() => onMove(dayIdx, exIdx, exIdx + by)}
        disabled={!exercises[exIdx + by]}
        aria-label={by === 1 ? text.moveDown(name) : text.moveUp(name)}
        className="-ml-4 hidden size-11 shrink-0 items-center justify-center text-muted-foreground disabled:invisible pointer-coarse:flex"
      >
        <Icon size={20} aria-hidden />
      </button>
    )
  }

  return (
    <div>
      {exercises.map((ex, exIdx) => {
        const dragKey = `${dayIdx}:${exIdx}`
        const wrong = problems[dragKey]
        return (
          <div
            key={exIdx}
            {...drag.itemProps(dragKey, dayIdx, exIdx, (from, to) => onMove(dayIdx, from, to))}
            className={cn(
              'rounded-2xl py-3 transition-colors',
              drag.overKey === dragKey && 'bg-accent'
            )}
          >
            <div className="flex items-center">
              <button
                type="button"
                aria-label={text.dragToReorder}
                className="-ml-2 flex h-11 w-9 shrink-0 cursor-grab items-center justify-center text-muted-foreground active:cursor-grabbing pointer-coarse:hidden"
              >
                <GripVertical size={16} aria-hidden />
              </button>
              {move(exIdx, -1)}
              <Input
                value={ex.name}
                onChange={(e) => onPatch(dayIdx, exIdx, { name: e.target.value })}
                maxLength={TRAINING_LIMITS.nameLength}
                aria-label={text.exerciseName}
                {...invalid(exIdx, 'name')}
                placeholder={text.exercisePlaceholder}
                className="flex-1 font-semibold placeholder:font-normal md:text-[15px]"
              />
              <button
                type="button"
                onClick={() => onRemove(dayIdx, exIdx)}
                aria-label={text.deleteExercise(ex.name)}
                className="-mr-2 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-destructive"
              >
                <Trash2 size={16} aria-hidden />
              </button>
            </div>
            <div className="mt-2 flex items-end">
              {move(exIdx, 1)}
              <div
                className={cn(
                  'grid min-w-0 flex-1 gap-3 pr-9 pl-7 max-[359px]:gap-2 max-[359px]:px-0 pointer-coarse:pl-0',
                  showWeight ? 'grid-cols-[1fr_2fr_1.25fr]' : 'grid-cols-[1fr_2fr]'
                )}
              >
                <NumberGroup label={text.setsShort}>{number(exIdx, 'sets', text.setsShort)}</NumberGroup>
                <NumberGroup label={text.repsShort}>
                  {number(exIdx, 'repsMin', text.fewestReps(ex.name))}
                  <span className="shrink-0 text-sm text-muted-foreground">–</span>
                  {number(exIdx, 'repsMax', text.mostReps(ex.name))}
                </NumberGroup>
                {showWeight && (
                  <NumberGroup label={gym}>
                    {number(exIdx, 'weight', gym)}
                  </NumberGroup>
                )}
              </div>
            </div>
            {wrong && (
              <div
                id={`${id}-${exIdx}`}
                role="alert"
                data-row-problem
                className="pt-2 pl-7 text-sm font-medium text-destructive max-[359px]:pl-0 pointer-coarse:pl-7"
              >
                {wrong.map((field) => (
                  <p key={field}>{say(field)}</p>
                ))}
              </div>
            )}
          </div>
        )
      })}
      <button
        type="button"
        onClick={() => onAdd(dayIdx)}
        className="flex h-11 w-full items-center gap-1.5 text-sm font-bold text-foreground underline-offset-4 hover:underline"
      >
        <Plus size={16} aria-hidden />
        {text.addExercise}
      </button>
    </div>
  )
}

function NumberGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <span aria-hidden className="text-[13px] text-muted-foreground">
        {label}
      </span>
      <div className="mt-0.5 flex items-center gap-1.5">{children}</div>
    </div>
  )
}

/** The action bar under a plan sheet's scrolling part, clear of the home indicator. */
export function PlanSheetFooter({ children }: { children: ReactNode }) {
  return (
    <div className="flex shrink-0 gap-2 border-t border-border bg-background px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
      {children}
    </div>
  )
}

export function RestToggle({ checked, onChange }: { checked: boolean; onChange: () => void }) {
  const t = useT()
  return (
    <label className="flex h-11 shrink-0 cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
      <input type="checkbox" checked={checked} onChange={onChange} className="size-5 accent-foreground" />
      {t.plans.detail.restDay}
    </label>
  )
}

export const isRequestTooLong = (text: string) => text.trim().length > PLAN_REQUEST_MAX_LENGTH

/** Beside a plan request field, once there is more in it than the AI is sent. */
export function RequestTooLong({
  id,
  text,
  className,
}: {
  id: string
  text: string
  className?: string
}) {
  const t = useT()
  return (
    <p id={id} aria-live="polite" className={cn('text-[13px] leading-snug text-destructive', className)}>
      {isRequestTooLong(text) &&
        t.planAdjust.tooLong(text.trim().length, PLAN_REQUEST_MAX_LENGTH)}
    </p>
  )
}
