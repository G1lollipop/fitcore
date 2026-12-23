'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Loader2, Plus, X } from 'lucide-react'
import { editWorkoutSets, getWorkoutToEdit, type WorkoutToEdit } from '@/app/actions/editWorkoutSets'
import type { WorkoutLogItem } from '@/app/actions/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LoadFailed } from '@/components/ui/load-failed'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { useGymUnit } from '@/components/units/units-context'
import { useToast } from '@/hooks/use-toast'
import { ActionError } from '@/lib/errors'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import { exerciseKey, plainExerciseName } from '@/lib/metrics/training-history'
import { useSetsChanged } from '@/lib/queries/training-history'
import { isUnread } from '@/lib/queries/read-state'
import { LIFTED, measured, metricOf, textOf, typeInto, type GymUnit, type Measure } from '@/lib/units'
import { settle } from '@/lib/utils/settle'

interface WorkoutEditSheetProps {
  /** The finished workout to correct; `null` keeps the sheet closed. */
  log: WorkoutLogItem | null
  onClose: () => void
  /** It is stored: the workout as it is now. */
  onSaved: (log: WorkoutLogItem) => void
  /** Closed after a save that failed or got no answer, which may have been stored. */
  onUnconfirmed: () => void
  /** Its name, time and calories have a form of their own. */
  onEditDetails: (log: WorkoutLogItem) => void
}

/** Correct a finished workout: what was lifted, a forgotten set or exercise, or one too many. */
export function WorkoutEditSheet({ log, onClose, ...rest }: WorkoutEditSheetProps) {
  const t = useT()
  // Asked by whatever closes the sheet; the form knows whether something would be lost.
  const mayCloseRef = useRef<() => boolean>(() => true)
  const close = () => {
    if (mayCloseRef.current()) onClose()
  }
  return (
    <Sheet open={log !== null} onOpenChange={(open) => !open && close()}>
      <SheetContent
        side="bottom"
        className="h-[92dvh] rounded-t-2xl p-0"
        // The first field would open a phone's keyboard over the list.
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          ;(e.currentTarget as HTMLElement).focus()
        }}
      >
        {log && (
          <>
            <SheetHeader className="px-5 pt-5 pb-3">
              <SheetTitle className="font-display text-2xl leading-tight font-bold wrap-anywhere">
                {t.editWorkout.title(log.workout_name)}
              </SheetTitle>
              <SheetDescription>{t.editWorkout.hint}</SheetDescription>
            </SheetHeader>
            <Loader key={log.id} log={log} onClose={onClose} mayCloseRef={mayCloseRef} {...rest} />
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

type FormProps = Omit<WorkoutEditSheetProps, 'log'> & {
  log: WorkoutLogItem
  mayCloseRef: React.RefObject<() => boolean>
}

function Loader(props: FormProps) {
  const t = useT()
  const opening = useId()
  const query = useQuery({
    // A read of its own for each opening: nothing that was read before is edited.
    queryKey: ['workout-to-edit', props.log.id, opening],
    queryFn: async () => {
      const stored = await getWorkoutToEdit(props.log.id)
      if (!stored) throw new Error('Could not read the workout')
      return stored
    },
    staleTime: Infinity,
    gcTime: 0,
  })
  if (query.data) return <EditForm {...props} stored={query.data} />
  return (
    <SheetBody className="px-5">
      {isUnread(query) ? (
        <LoadFailed
          message={t.trainingHistory.setsFailed}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
          className="py-3"
        />
      ) : (
        <div className="space-y-3 py-3">
          <Skeleton className="h-5 w-2/5" />
          <Skeleton className="h-28 w-full" />
        </div>
      )}
    </SheetBody>
  )
}

interface EditedSet {
  key: number
  weight: Measure<GymUnit>
  reps: string
}
interface EditedExercise {
  key: number
  /** As stored, or as typed for a new one. */
  name: string
  isNew?: boolean
  sets: EditedSet[]
}

/**
 * How far an edit moves the revision of a session. Training counts one for each set, so
 * whatever a device still holds of this session is older than any edit.
 */
const REVISION_STEP = 1_000_000

function EditForm({
  log,
  stored,
  mayCloseRef,
  onClose,
  onSaved,
  onUnconfirmed,
  onEditDetails,
}: FormProps & { stored: WorkoutToEdit }) {
  const t = useT()
  const gym = useGymUnit()
  const { toast } = useToast()
  const setsChanged = useSetsChanged()
  const lastKey = useRef(0)
  const [exercises, setExercises] = useState<EditedExercise[]>(() => {
    let key = 0
    const found = new Map<string, EditedExercise>()
    for (const set of stored.sets) {
      const id = exerciseKey(set.exercise_name)
      const exercise = found.get(id) ?? { key: --key, name: set.exercise_name, sets: [] }
      exercise.sets.push({
        key: --key,
        weight: measured<GymUnit>(set.weight_kg),
        reps: set.reps?.toString() ?? '',
      })
      found.set(id, exercise)
    }
    return [...found.values()]
  })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // What was sent last without a confirmation, and how often that was something new.
  const sent = useRef({ content: '', times: 0 })
  // Something that was sent may be stored, so what is stored is not known: the values from
  // before are then a change like any other.
  const [unconfirmed, setUnconfirmed] = useState(false)
  // Another edit was stored first, so the page behind this shows old numbers.
  const refused = useRef(false)

  const content = JSON.stringify(
    exercises.map(({ name, sets }) => ({
      name: name.trim(),
      sets: sets.map(({ weight, reps }) => ({
        weightKg: metricOf(LIFTED, weight),
        reps: reps.trim() === '' ? null : Number(reps),
      })),
    }))
  )
  const [before] = useState(content)
  const changed = unconfirmed || content !== before

  /** `false`: the user stays. */
  const leave = () => {
    if (saving || (changed && !confirm(t.editWorkout.discard))) return false
    if (unconfirmed || refused.current) {
      setsChanged(log.id)
      onUnconfirmed()
    }
    return true
  }
  useEffect(() => {
    mayCloseRef.current = leave
  })

  const patch = (key: number, change: (sets: EditedSet[]) => EditedSet[]) =>
    setExercises((all) =>
      all
        .map((one) => (one.key === key ? { ...one, sets: change(one.sets) } : one))
        // An exercise without sets was not done.
        .filter((one) => one.sets.length > 0)
    )
  const patchSet = (exercise: number, set: number, change: Partial<EditedSet>) =>
    patch(exercise, (sets) => sets.map((one) => (one.key === set ? { ...one, ...change } : one)))
  const blankSet = (): EditedSet => ({ key: ++lastKey.current, weight: measured<GymUnit>(null), reps: '' })
  /** Another set is most often like the one before it. */
  const addSet = (key: number) =>
    patch(key, (sets) => [...sets, { ...sets.at(-1)!, key: ++lastKey.current }])
  const addExercise = () => {
    const key = ++lastKey.current
    setExercises((all) => [...all, { key, name: '', isNew: true, sets: [blankSet()] }])
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    const edited = JSON.parse(content) as Parameters<typeof editWorkoutSets>[0]['exercises']
    if (edited.some((one) => !one.name)) return setError(t.editWorkout.needName)
    if (edited.some((one) => one.sets.some((set) => set.weightKg === null && set.reps === null))) {
      return setError(t.editWorkout.needValues)
    }
    // The same content is sent under the same revision, so that a repeat is confirmed. Other
    // content after a lost answer needs a newer one, as the first may have been stored.
    if (sent.current.content !== content) {
      sent.current = { content, times: sent.current.times + 1 }
    }
    setSaving(true)
    const result = await settle(
      editWorkoutSets({
        workoutLogId: log.id,
        revision: (stored.revision ?? 0) + REVISION_STEP + sent.current.times,
        exercises: edited,
      })
    )
    setSaving(false)
    if (!result.success) {
      if (result.error === ActionError.SAVE_CONFLICT) {
        // Nothing was stored. The next try gets no newer revision, or it would win.
        refused.current = true
        sent.current = { content: '', times: sent.current.times - 1 }
        return setError(t.editWorkout.conflict)
      }
      setUnconfirmed(true)
      return setError(tError(t, result.error))
    }
    setsChanged(log.id)
    onSaved({ ...log, ...result.data })
    toast({ title: t.logForm.edit.updated, description: log.workout_name })
    onClose()
  }

  return (
    <form onSubmit={save} noValidate className="flex min-h-0 flex-1 flex-col">
      <SheetBody className="px-5 pb-4">
        {/* Nothing may be typed over while it is being stored. */}
        <fieldset disabled={saving} className="min-w-0">
          {exercises.length === 0 && (
            <p className="py-3 text-[15px] text-muted-foreground">{t.editWorkout.empty}</p>
          )}
          {exercises.map((exercise) => {
            const name = plainExerciseName(exercise.name)
            const shownName = name || t.editWorkout.newExercise
            return (
              <section key={exercise.key} aria-label={shownName} className="border-t border-border py-3">
                {exercise.isNew ? (
                  <Input
                    aria-label={t.editWorkout.exerciseName}
                    placeholder={t.editWorkout.exerciseName}
                    value={exercise.name}
                    maxLength={200}
                    autoFocus
                    onChange={(e) =>
                      setExercises((all) =>
                        all.map((one) =>
                          one.key === exercise.key ? { ...one, name: e.target.value } : one
                        )
                      )
                    }
                    className="mb-2 h-11 font-bold md:h-11"
                  />
                ) : (
                  <h3 className="mb-1 text-[17px] font-bold wrap-anywhere">{name}</h3>
                )}
                <ol className="space-y-1.5">
                  {exercise.sets.map((set, i) => (
                    <li key={set.key} className="flex items-center gap-2 text-[15px]">
                      <span className="w-5 shrink-0 text-muted-foreground">{i + 1}</span>
                      <Input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step="any"
                        aria-label={t.editWorkout.weightAria(shownName, i + 1, gym)}
                        value={textOf(LIFTED, set.weight, gym)}
                        onChange={(e) =>
                          patchSet(exercise.key, set.key, {
                            weight: typeInto(LIFTED, set.weight, e.target.value, gym),
                          })
                        }
                        className="h-11 w-20 min-w-0 px-2 text-center font-bold md:h-11"
                      />
                      <span className="shrink-0 text-muted-foreground">{gym} ×</span>
                      <Input
                        type="number"
                        inputMode="numeric"
                        min={0}
                        step={1}
                        aria-label={t.editWorkout.repsAria(shownName, i + 1)}
                        value={set.reps}
                        onChange={(e) =>
                          patchSet(exercise.key, set.key, { reps: e.target.value })
                        }
                        className="h-11 w-16 min-w-0 px-2 text-center font-bold md:h-11"
                      />
                      <span className="shrink-0 text-muted-foreground">{t.editWorkout.reps}</span>
                      <button
                        type="button"
                        onClick={() =>
                          patch(exercise.key, (sets) => sets.filter((one) => one.key !== set.key))
                        }
                        aria-label={t.editWorkout.removeAria(shownName, i + 1)}
                        className="-mr-2 ml-auto flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-destructive"
                      >
                        <X size={16} aria-hidden />
                      </button>
                    </li>
                  ))}
                </ol>
                <button
                  type="button"
                  onClick={() => addSet(exercise.key)}
                  aria-label={t.editWorkout.addSetAria(shownName)}
                  className="mt-1 flex h-11 items-center gap-2 text-sm font-bold underline-offset-4 hover:underline"
                >
                  <Plus size={16} aria-hidden />
                  {t.editWorkout.addSet}
                </button>
              </section>
            )
          })}
          <div className="flex flex-wrap items-center gap-x-6 border-t border-border pt-2">
            <button
              type="button"
              onClick={addExercise}
              className="flex h-11 items-center gap-2 text-sm font-bold underline-offset-4 hover:underline"
            >
              <Plus size={16} aria-hidden />
              {t.editWorkout.addExercise}
            </button>
            <button
              type="button"
              onClick={() => {
                if (!leave()) return
                onClose()
                onEditDetails(log)
              }}
              className="h-11 text-sm text-muted-foreground underline decoration-border underline-offset-4 hover:text-foreground"
            >
              {t.editWorkout.details}
            </button>
          </div>
        </fieldset>
      </SheetBody>
      <SheetFooter className="border-t border-border px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        {error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {error}
          </p>
        )}
        <Button
          type="submit"
          disabled={saving || !changed || exercises.length === 0}
          className="h-12 text-base font-bold md:h-12"
        >
          {saving && <Loader2 className="animate-spin" />}
          {t.logForm.edit.save}
        </Button>
      </SheetFooter>
    </form>
  )
}
