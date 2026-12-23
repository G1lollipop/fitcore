// web/components/training/set-logger.tsx
'use client'

import { Minus, Plus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/provider'
import { useGymUnit } from '@/components/units/units-context'
import {
  LIFTED,
  liftedIn,
  measured,
  metricOf,
  plannedLoad,
  textOf,
  typeInto,
  type GymUnit,
  type Measure,
} from '@/lib/units'
import type { SetValues } from '@/lib/metrics/training-history'
import type { CompletedSet } from '@/lib/training/session-state'

interface SetLoggerProps {
  /** Ties the form to the "Log set" button, which sits outside it in the footer. */
  formId: string
  targetSets: number
  targetWeight?: number | null
  targetRepsMin?: number | null
  targetRepsMax?: number | null
  /** The first set of the last workout with this exercise. May arrive late. */
  lastTime?: SetValues | null
  completedSets: CompletedSet[]
  /** Numbers of the finished sets that beat everything before them. */
  bestSets?: ReadonlySet<number>
  /** Offer one more set after the planned ones are done. */
  adding: boolean
  onAdd: () => void
  onLogSet: (setNumber: number, weightKg: number | null, reps: number | null) => void
  onRemoveSet: (setNumber: number) => void
}

/** "8–12", "5", or null when the plan sets no reps. */
export function repsLabel(min?: number | null, max?: number | null): string | null {
  if (min == null && max == null) return null
  if (min == null || max == null || min === max) return String(min ?? max)
  return `${min}–${max}`
}

function Stepper({
  label,
  unit,
  step,
  inputMode,
  value,
  onChange,
}: {
  label: string
  unit: string
  step: number
  inputMode: 'decimal' | 'numeric'
  value: string
  onChange: (value: string) => void
}) {
  // Rounded to whole grams, so repeated 2.5 kg steps never show 22.500000000000004.
  const shift = (by: number) =>
    onChange(String(Math.max(0, Math.round((Number(value || 0) + by) * 1000) / 1000)))
  const button =
    'flex size-14 shrink-0 items-center justify-center rounded-lg bg-secondary text-foreground transition-colors hover:bg-accent'

  return (
    <div className="flex items-center justify-between">
      <button
        type="button"
        onClick={() => shift(-step)}
        aria-label={`${label}: ${step} less`}
        className={button}
      >
        <Minus size={20} strokeWidth={3} aria-hidden />
      </button>
      <label className="flex min-w-0 cursor-text items-baseline justify-center gap-1">
        <input
          type="number"
          inputMode={inputMode}
          min={0}
          // Without it the browser rejects half-kilo weights such as 22.5.
          step={inputMode === 'decimal' ? 'any' : 1}
          aria-label={label}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={(e) => e.target.select()}
          placeholder={unit}
          style={{ width: `${Math.max(value.length || 3, 1)}ch` }}
          className={cn(
            'font-display h-15 min-w-0 border-b-2 border-transparent bg-transparent text-center leading-none font-bold text-foreground outline-none placeholder:font-bold placeholder:text-muted-foreground focus:border-foreground',
            '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
            // `!`: a phone's 16px minimum for fields is a rule of its own.
            value.length > 4 || !value
              ? 'text-[2.6rem]! max-[359px]:text-[2rem]!'
              : // Four characters and the unit do not fit a narrow phone at full size.
                cn(
                  'text-[3.9rem]! max-[359px]:text-[2.9rem]!',
                  value.length > 3 && 'max-[389px]:text-[3.2rem]! max-[359px]:text-[2.5rem]!'
                )
          )}
        />
        {value && (
          <span className="text-lg font-semibold text-muted-foreground max-[389px]:text-base">
            {unit}
          </span>
        )}
      </label>
      <button
        type="button"
        onClick={() => shift(step)}
        aria-label={`${label}: ${step} more`}
        className={button}
      >
        <Plus size={20} strokeWidth={3} aria-hidden />
      </button>
    </div>
  )
}

function SetForm({
  formId,
  setNumber,
  targetSets,
  aim,
  initialWeight,
  initialReps,
  onConfirm,
}: {
  formId: string
  setNumber: number
  targetSets: number
  aim: string | null
  initialWeight?: number | null
  initialReps?: number | null
  onConfirm: (weightKg: number | null, reps: number | null) => void
}) {
  // The suggested values can still change while last time's sets are being read.
  // From the first touch the form is the user's, and nothing replaces it.
  const gym = useGymUnit()
  const [own, setOwn] = useState<{ weight: Measure<GymUnit>; reps: string } | null>(null)
  const values = own ?? {
    weight: measured<GymUnit>(initialWeight),
    reps: initialReps?.toString() ?? '',
  }
  const { weight, reps } = values

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const w = metricOf(LIFTED, weight)
    const r = reps ? Number(reps) : null
    if (w === null && r === null) return
    onConfirm(w, r)
  }

  return (
    <form
      id={formId}
      onSubmit={handleSubmit}
      onFocus={(e) => {
        if (e.target instanceof HTMLInputElement) setOwn(values)
      }}
      data-set-number={setNumber}
      className="on-panel mt-3 rounded-[1.75rem] bg-panel p-4 low-window:mt-1 low-window:py-2"
    >
      <p className="text-sm text-muted-foreground">
        {setNumber > targetSets ? `Set ${setNumber}, extra` : `Set ${setNumber} of ${targetSets}`}
        {aim && `, aim for ${aim}`}
      </p>
      <div className="mt-2 space-y-3 low-window:mt-0 low-window:space-y-1">
        <Stepper
          label={`Set ${setNumber} weight in ${gym}`}
          unit={gym}
          // The smallest plate most gyms have, on both sides of the bar.
          step={gym === 'lb' ? 5 : 2.5}
          inputMode="decimal"
          value={textOf(LIFTED, weight, gym)}
          onChange={(next) => setOwn({ ...values, weight: typeInto(LIFTED, weight, next, gym) })}
        />
        <Stepper
          label={`Set ${setNumber} reps`}
          unit="reps"
          step={1}
          inputMode="numeric"
          value={reps}
          onChange={(next) => setOwn({ ...values, reps: next })}
        />
      </div>
    </form>
  )
}

/** The sets of one exercise: finished ones as lines, then the one to log next, on the panel. */
export function SetLogger({
  formId,
  targetSets,
  targetWeight,
  targetRepsMin,
  targetRepsMax,
  lastTime,
  completedSets,
  bestSets,
  adding,
  onAdd,
  onLogSet,
  onRemoveSet,
}: SetLoggerProps) {
  const t = useT()
  const gym = useGymUnit()
  const next = completedSets.length + 1
  // Each logged set pushes the next one down, in a low window under the main button.
  const logged = useRef(completedSets.length)
  useEffect(() => {
    if (completedSets.length > logged.current) {
      document.getElementById(formId)?.scrollIntoView?.({ block: 'nearest' })
    }
    logged.current = completedSets.length
  }, [completedSets.length, formId])
  // What was just lifted is the best guess for the next set, then what was
  // lifted last time, then the plan.
  const last = completedSets.at(-1)
  // Weight and reps belong together: when last time was without a weight and the
  // plan has one, last time's reps say nothing about it.
  const start = lastTime?.weightKg == null && targetWeight != null ? null : lastTime
  const planned = targetWeight == null ? null : plannedLoad(targetWeight, gym)
  const firstWeight = start?.weightKg ?? planned
  const reps = repsLabel(targetRepsMin, targetRepsMax)
  // The plan's own weight is still worth seeing when last time's takes its place.
  const planWeight =
    !last &&
    planned !== null &&
    // The same kilos can read 132.5 lb as lifted and 130 lb as planned.
    firstWeight !== targetWeight &&
    LIFTED.show(firstWeight!, gym) !== LIFTED.show(planned, gym)
      ? t.trainingHistory.planWeight(LIFTED.show(planned, gym), gym)
      : null

  return (
    <div>
      {completedSets.length > 0 && (
        <ol>
          {completedSets.map((set) => (
            <li key={set.setNumber} className="flex min-h-11 items-center gap-3">
              <span className="w-4 shrink-0 text-sm text-muted-foreground">{set.setNumber}</span>
              <span className="min-w-0 flex-1 text-base font-bold text-foreground">
                {set.weightKg != null && `${liftedIn(set.weightKg, gym)}${gym}`}
                {set.weightKg != null && set.reps != null && ' × '}
                {set.reps != null && `${set.reps} ${set.reps === 1 ? 'rep' : 'reps'}`}
              </span>
              {bestSets?.has(set.setNumber) ? (
                <span className="shrink-0 text-sm font-bold text-foreground">
                  {t.trainingHistory.bestYet}
                </span>
              ) : (
                <span className="shrink-0 text-sm text-muted-foreground">done</span>
              )}
              <button
                type="button"
                onClick={() => onRemoveSet(set.setNumber)}
                aria-label={`Remove set ${set.setNumber}`}
                className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-destructive"
              >
                <X size={16} aria-hidden />
              </button>
            </li>
          ))}
        </ol>
      )}

      {next <= targetSets || adding ? (
        <SetForm
          // A new set starts from a fresh form.
          key={next}
          formId={formId}
          setNumber={next}
          targetSets={targetSets}
          aim={[reps, planWeight].filter(Boolean).join(' ') || null}
          initialWeight={last ? last.weightKg : firstWeight}
          initialReps={(last ?? start)?.reps ?? targetRepsMin}
          onConfirm={(weightKg, reps) => onLogSet(next, weightKg, reps)}
        />
      ) : (
        <button
          type="button"
          onClick={onAdd}
          className="flex h-11 items-center gap-2 text-sm font-bold text-foreground underline-offset-4 hover:underline"
        >
          <Plus size={16} aria-hidden />
          Add a set
        </button>
      )}
    </div>
  )
}
