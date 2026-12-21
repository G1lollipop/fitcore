// web/components/training/set-logger.tsx
'use client'

import { Check, Plus, X } from 'lucide-react'
import { useState } from 'react'
import type { CompletedSet } from '@/lib/training/session-state'

interface SetLoggerProps {
  exerciseName: string
  targetSets: number
  targetWeight?: number | null
  targetRepsMin?: number | null
  targetRepsMax?: number | null
  completedSets: CompletedSet[]
  onLogSet: (setNumber: number, weightKg: number | null, reps: number | null) => void
  onRemoveSet?: (setNumber: number) => void
}

function SetRowInput({
  setNumber,
  isExtra,
  targetWeight,
  targetRepsMin,
  onRemove,
  onConfirm,
}: {
  setNumber: number
  isExtra: boolean
  targetWeight?: number | null
  targetRepsMin?: number | null
  onRemove?: () => void
  onConfirm: (weightKg: number | null, reps: number | null) => void
}) {
  const [weight, setWeight] = useState(targetWeight?.toString() ?? '')
  const [reps, setReps] = useState(targetRepsMin?.toString() ?? '')

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const w = weight ? Number(weight) : null
    const r = reps ? Number(reps) : null
    if (w === null && r === null) return
    onConfirm(w, r)
  }

  const label = isExtra ? `Set ${setNumber} · extra` : `Set ${setNumber}`

  return (
    <form
      onSubmit={handleSubmit}
      data-set-number={setNumber}
      className="flex items-center gap-2 rounded-xl border border-border/70 bg-card py-1.5 pl-3 pr-1.5"
    >
      <span className="min-w-0 flex-1 text-xs font-medium text-muted-foreground">
        {label}
      </span>
      <input
        type="number"
        inputMode="decimal"
        // Without it the browser rejects half-kilo weights such as 22.5.
        step="any"
        aria-label={`Set ${setNumber} weight in kg`}
        value={weight}
        onChange={(e) => setWeight(e.target.value)}
        placeholder="kg"
        className="h-11 w-16 min-w-0 rounded-lg border border-input bg-card px-1.5 text-center text-base font-medium tabular-nums outline-none transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:h-9 md:text-sm [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <span className="text-xs text-muted-foreground">×</span>
      <input
        type="number"
        inputMode="numeric"
        aria-label={`Set ${setNumber} reps`}
        value={reps}
        onChange={(e) => setReps(e.target.value)}
        placeholder="reps"
        className="h-11 w-16 min-w-0 rounded-lg border border-input bg-card px-1.5 text-center text-base font-medium tabular-nums outline-none transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:h-9 md:text-sm [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      {/* An outlined "Log" button: a solid green check here read as a set
          already done, while finished sets looked fainter than open ones. */}
      <button
        type="submit"
        aria-label={`Log set ${setNumber}`}
        className="flex h-11 min-w-12 shrink-0 items-center justify-center gap-1 rounded-lg border border-primary/50 px-3 text-sm font-semibold text-primary hover:bg-primary/10 transition-colors md:h-9"
      >
        Log
      </button>
      {onRemove && (
        <button
          type="button"
          aria-label="Remove set"
          onClick={(e) => {
            e.stopPropagation()
            onRemove()
          }}
          className="flex h-11 w-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground md:h-9 hover:text-destructive hover:bg-destructive/10 transition-colors"
        >
          <X size={15} />
        </button>
      )}
    </form>
  )
}

function CompletedSetRow({
  set,
  onRemove,
}: {
  set: CompletedSet
  onRemove?: () => void
}) {
  return (
    <div className="flex items-center gap-2 group min-h-14 rounded-xl border border-primary/25 bg-primary/8 py-1.5 pl-3 pr-1.5 md:min-h-12">
      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <Check size={12} strokeWidth={3} aria-label="Done" />
      </span>
      <span className="shrink-0 text-xs font-medium text-muted-foreground">
        Set {set.setNumber}
      </span>
      <span className="flex-1 text-sm font-semibold text-foreground tabular-nums">
        {set.weightKg != null && `${set.weightKg}kg`}
        {set.weightKg != null && set.reps != null && ' × '}
        {set.reps != null && `${set.reps} reps`}
      </span>
      {/* Hidden until hover only for a real mouse; touch screens have no hover. */}
      {onRemove && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onRemove()
          }}
          aria-label="Remove set"
          className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive can-hover:opacity-0 can-hover:group-hover:opacity-100 can-hover:focus-visible:opacity-100 md:size-9"
        >
          <X size={15} />
        </button>
      )}
    </div>
  )
}

export function SetLogger({
  exerciseName: _exerciseName,
  targetSets,
  targetWeight,
  targetRepsMin,
  targetRepsMax: _targetRepsMax,
  completedSets,
  onLogSet,
  onRemoveSet,
}: SetLoggerProps) {
  const [extraSlotIds, setExtraSlotIds] = useState<string[]>([])

  const baseRows = Math.max(targetSets, completedSets.length + 1)

  const handleConfirm =
    (setNumber: number) => (weightKg: number | null, reps: number | null) => {
      onLogSet(setNumber, weightKg, reps)
    }

  const isSlotCompleted = (idx: number) => idx < completedSets.length
  const isExtraSlot = (idx: number) => idx >= targetSets

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        Target: {targetSets} set{targetSets !== 1 ? 's' : ''}
      </p>

      {Array.from({ length: baseRows }, (_, i) => {
        if (isSlotCompleted(i)) {
          return (
            <CompletedSetRow
              key={i}
              set={completedSets[i]}
              onRemove={onRemoveSet ? () => onRemoveSet(completedSets[i].setNumber) : undefined}
            />
          )
        }
        return (
          <SetRowInput
            key={i}
            setNumber={i + 1}
            isExtra={isExtraSlot(i)}
            targetWeight={targetWeight}
            targetRepsMin={targetRepsMin}
            onConfirm={handleConfirm(i + 1)}
          />
        )
      })}

      {extraSlotIds.map((id, idx) => (
        <SetRowInput
          key={id}
          setNumber={baseRows + idx + 1}
          isExtra
          targetWeight={targetWeight}
          targetRepsMin={targetRepsMin}
          onRemove={() => setExtraSlotIds((ids) => ids.filter((x) => x !== id))}
          onConfirm={handleConfirm(baseRows + idx + 1)}
        />
      ))}

      <button
        type="button"
        onClick={() =>
          setExtraSlotIds((ids) => [...ids, 'extra-' + Date.now() + '-' + ids.length])
        }
        className="flex w-full items-center justify-center gap-1.5 min-h-11 rounded-xl border border-dashed border-border text-xs font-medium text-muted-foreground hover:border-primary/40 hover:text-primary transition-colors"
      >
        <Plus size={12} />
        Add Set
      </button>
    </div>
  )
}
