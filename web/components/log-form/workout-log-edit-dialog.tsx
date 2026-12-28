'use client'

import { useState } from 'react'
import { createWorkoutLog, updateWorkoutLog } from '@/app/actions/workout-log'
import type { WorkoutLogItem } from '@/app/actions/types'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NumberInput } from '@/components/ui/number-input'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import { DeleteEntryButton, EntryDialog, useEntryForm, type EntryFormProps } from './entry-form'
import { WhenFields } from './when-fields'

type EditFields = {
  workout_name: string
  /** Empty string means "no sets" → persisted as null. */
  sets: number | ''
  duration_minutes: number
  calories_burned: number
}

const EMPTY_FIELDS: EditFields = {
  workout_name: '',
  sets: '',
  duration_minutes: 0,
  calories_burned: 0,
}

const fieldsOf = (log: WorkoutLogItem): EditFields => ({
  workout_name: log.workout_name,
  sets: log.sets ?? '',
  duration_minutes: log.duration_minutes,
  calories_burned: log.calories_burned,
})

/** The form for one workout, new or stored. Every number is typed: it never asks the AI. */
export function WorkoutLogEditDialog(props: EntryFormProps<WorkoutLogItem>) {
  const { log, onClose, onSuccess, onDelete } = props
  const t = useT()
  const { toast } = useToast()
  const form = useEntryForm(props)
  const { isCreate, isOpen, when, saving, earlierDay } = form
  const [fields, setFields] = useState<EditFields | null>(null)

  // Sync form state on the closed→open transition — React's "adjust state
  // during render" pattern, which avoids an extra effect + render pass.
  const [prevOpen, setPrevOpen] = useState(isOpen)
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen)
    if (isOpen) {
      setFields(isCreate || !log ? { ...EMPTY_FIELDS } : fieldsOf(log))
      form.start()
    }
  }

  const setField = <K extends keyof EditFields>(key: K, value: EditFields[K]) => {
    setFields((prev) => (prev ? { ...prev, [key]: value } : prev))
  }

  const handleSave = async () => {
    if (!fields || when.problem) return
    const payload = {
      ...fields,
      workout_name: fields.workout_name.trim(),
      sets: fields.sets === '' ? null : fields.sets,
    }

    if (isCreate) {
      if (!payload.workout_name) return
      const created = await form.create(
        (id, ...on) => createWorkoutLog(id, payload, ...on),
        (id, ...move) => updateWorkoutLog(id, payload, ...move)
      )
      if (!created) return
      const { id, result } = created
      onSuccess?.(
        ('data' in result && result.data) || { id, ...payload, logged_at: when.loggedAt }
      )
      toast({ title: t.logForm.create.workoutAdded, description: payload.workout_name })
      onClose()
      return
    }

    if (!log) return
    if (!(await form.update((...move) => updateWorkoutLog(log.id, payload, ...move)))) return
    const before = fieldsOf(log)
    const changed = (Object.keys(before) as (keyof EditFields)[]).filter(
      (field) => fields[field] !== before[field]
    )
    form.trackEdit('workout', changed.length)
    // The rest of the row too: what tells that it has sets must not get lost.
    onSuccess?.({ ...log, ...payload, logged_at: when.loggedAt }, when.days)
    form.sayUpdated(payload.workout_name)
    onClose()
  }

  const numbers = [
    { field: 'duration_minutes', label: t.logForm.edit.duration },
    { field: 'sets', label: t.logForm.edit.sets },
    { field: 'calories_burned', label: t.logForm.edit.burned },
  ] as const

  return (
    <EntryDialog
      open={isOpen}
      saving={saving}
      title={isCreate ? t.logForm.create.workoutTitle : t.logForm.edit.workoutTitle}
      description={
        earlierDay
          ? t.entryTime.addWorkoutTo(earlierDay)
          : isCreate
            ? t.logForm.create.workoutDesc
            : t.logForm.edit.workoutDesc
      }
      saveLabel={isCreate ? t.logForm.create.save : t.logForm.edit.save}
      canSave={when.problem === null && (!isCreate || !!fields?.workout_name.trim())}
      onSave={() => void handleSave()}
      onClose={form.close}
    >
      {fields && (
        <div className="space-y-3">
          <Field label={t.logForm.edit.workoutName}>
            <Input
              value={fields.workout_name}
              onChange={(e) => setField('workout_name', e.target.value)}
              disabled={saving}
              autoFocus={isCreate}
            />
          </Field>

          <div className="grid grid-cols-3 gap-3">
            {numbers.map(({ field, label }) => (
              <Field key={field} label={label}>
                <NumberInput
                  value={fields[field]}
                  onValueChange={(v) => setField(field, field !== 'sets' && v === '' ? 0 : v)}
                  allowEmpty={field === 'sets'}
                  disabled={saving}
                  className="px-2 font-bold"
                />
              </Field>
            ))}
          </div>
          <WhenFields when={when} withDay={!isCreate} disabled={saving} />
          {!isCreate && onDelete && log && (
            <DeleteEntryButton
              label={t.deleteEntry.deleteWorkout}
              onClick={() => onDelete(log)}
              disabled={saving}
            />
          )}
        </div>
      )}
    </EntryDialog>
  )
}
