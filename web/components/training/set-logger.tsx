// web/components/training/set-logger.tsx
'use client'

import { Minus, Plus, X } from 'lucide-react'
import { useState } from 'react'
import { cn } from '@/lib/utils'
import type { CompletedSet } from '@/lib/training/session-state'

interface SetLoggerProps {
  /** Ties the form to the "Log set" button, which sits outside it in the footer. */
  formId: string
  targetSets: number
  targetWeight?: number | null
  targetRepsMin?: number | null
  targetRepsMax?: number | null
  completedSets: CompletedSet[]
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
      <button type="button" onClick={() => shift(-step)} aria-label={`${label}: ${step} less`} className={button}>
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
            'font-display h-15 min-w-0 border-b-2 border-transparent bg-transparent text-center leading-none font-black text-foreground outline-none placeholder:font-bold placeholder:text-muted-foreground focus:border-foreground',
            '[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none',
            // `!`: a phone's 16px minimum for fields is a rule of its own.
            value.length > 4 || !value
              ? 'text-[2.6rem]! max-[359px]:text-[2rem]!'
              : 'text-[3.9rem]! max-[359px]:text-[2.9rem]!'
          )}
        />
        {value && <span className="text-lg font-semibold text-muted-foreground">{unit}</span>}
      </label>
      <button type="button" onClick={() => shift(step)} aria-label={`${label}: ${step} more`} className={button}>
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
  const [weight, setWeight] = useState(initialWeight?.toString() ?? '')
  const [reps, setReps] = useState(initialReps?.toString() ?? '')

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const w = weight ? Number(weight) : null
    const r = reps ? Number(reps) : null
    if (w === null && r === null) return
    onConfirm(w, r)
  }

  return (
    <form
      id={formId}
      onSubmit={handleSubmit}
      data-set-number={setNumber}
      className="mt-3 rounded-2xl border-2 border-foreground bg-card p-4"
    >
      <p className="text-sm text-muted-foreground">
        {setNumber > targetSets ? `Set ${setNumber}, extra` : `Set ${setNumber} of ${targetSets}`}
        {aim && `, aim for ${aim}`}
      </p>
      <div className="mt-2 space-y-3">
        <Stepper
          label={`Set ${setNumber} weight in kg`}
          unit="kg"
          step={2.5}
          inputMode="decimal"
          value={weight}
          onChange={setWeight}
        />
        <Stepper
          label={`Set ${setNumber} reps`}
          unit="reps"
          step={1}
          inputMode="numeric"
          value={reps}
          onChange={setReps}
        />
      </div>
    </form>
  )
}

/** The sets of one exercise: finished ones as ruled lines, then the one to log next. */
export function SetLogger({
  formId,
  targetSets,
  targetWeight,
  targetRepsMin,
  targetRepsMax,
  completedSets,
  adding,
  onAdd,
  onLogSet,
  onRemoveSet,
}: SetLoggerProps) {
  const next = completedSets.length + 1
  const last = completedSets.at(-1)

  return (
    <div>
      {completedSets.length > 0 && (
        <ol className="border-b border-border">
          {completedSets.map((set) => (
            <li key={set.setNumber} className="flex min-h-11 items-center gap-3 border-t border-border">
              <span className="w-4 shrink-0 text-sm text-muted-foreground">{set.setNumber}</span>
              <span className="min-w-0 flex-1 text-base font-bold text-foreground">
                {set.weightKg != null && `${set.weightKg}kg`}
                {set.weightKg != null && set.reps != null && ' × '}
                {set.reps != null && `${set.reps} reps`}
              </span>
              <span className="shrink-0 text-sm text-muted-foreground">done</span>
              <button
                type="button"
                onClick={() => onRemoveSet(set.setNumber)}
                aria-label={`Remove set ${set.setNumber}`}
                className="-mr-3 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-destructive"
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
          aim={repsLabel(targetRepsMin, targetRepsMax)}
          // What was just lifted is the best guess for the next set.
          initialWeight={last ? last.weightKg : targetWeight}
          initialReps={last?.reps ?? targetRepsMin}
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
