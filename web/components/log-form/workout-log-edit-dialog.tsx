'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2, Trash2 } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NumberInput } from '@/components/ui/number-input'
import { Field } from '@/components/ui/field'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import { updateWorkoutLog, createWorkoutLog } from '@/app/actions/workout-log'
import type { WorkoutLogItem } from '@/app/actions/types'
import { ActionError } from '@/lib/errors'
import { formatDayLabel, getTodayDate } from '@/lib/utils/date'
import { newId } from '@/lib/utils/new-id'
import { isUnanswered, settle, type Unanswered } from '@/lib/utils/settle'
import { useEntryWhen, WhenFields, type EntryDays } from './when-fields'
import { elapsedLoggingMs, trackLoggingEvent } from '@/lib/analytics/logging-events'

interface WorkoutLogEditDialogProps {
  /** The entry being edited; `null` keeps the dialog closed (edit mode). */
  log?: WorkoutLogItem | null
  /**
   * `'edit'` (default) pre-fills from `log` and persists via `updateWorkoutLog`.
   * `'create'` starts empty and inserts a new row via `createWorkoutLog`.
   */
  mode?: 'edit' | 'create'
  /** Controls visibility in create mode (edit mode derives it from `log`). */
  open?: boolean
  /** The day (YYYY-MM-DD) a new entry goes to, or the one an edited entry is on. */
  dateStr?: string
  onClose: () => void
  /**
   * Receives the entry as it is stored now, so callers can patch caches. `days` comes
   * with an edit: the day it was on, and the one it is on now.
   */
  onSuccess?: (saved?: WorkoutLogItem, days?: EntryDays) => void
  /**
   * The form was closed after a save that got no answer, or a failed edit, so the entry may or
   * may not have been stored: read the day again, or both days of a move.
   */
  onUnconfirmed?: (days?: EntryDays) => void
  /** Offers Delete in edit mode. The caller deletes, and closes the dialog. */
  onDelete?: (log: WorkoutLogItem) => void
}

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

/**
 * Shared create + edit form for a single workout entry.
 *
 * - Edit mode pre-fills from `log` and persists via `updateWorkoutLog`.
 * - Create mode starts empty and inserts a new `workout_logs` row via
 *   `createWorkoutLog` for the passed `dateStr` (so manual entries land on the
 *   day being viewed).
 *
 * Manual numeric entry throughout — it never re-runs AI parsing.
 */
export function WorkoutLogEditDialog({
  log,
  mode = 'edit',
  open,
  dateStr,
  onClose,
  onSuccess,
  onUnconfirmed,
  onDelete,
}: WorkoutLogEditDialogProps) {
  const t = useT()
  const { toast } = useToast()
  const isCreate = mode === 'create'
  const isOpen = isCreate ? !!open : (log ?? null) !== null

  const [fields, setFields] = useState<EditFields | null>(null)
  const when = useEntryWhen()
  const [saving, setSaving] = useState(false)
  const editStartedAtRef = useRef<number | null>(null)
  // One id for everything this opening of the form sends, so trying again after
  // a lost answer cannot store the entry twice. Made on the first save.
  const draftRef = useRef<{ id: string | null; unanswered: boolean }>({ id: null, unanswered: false })

  useEffect(() => {
    editStartedAtRef.current = isOpen ? performance.now() : null
    draftRef.current = { id: null, unanswered: false }
  }, [isOpen, log?.id])

  // Sync form state on the closed→open transition — React's "adjust state
  // during render" pattern, which avoids an extra effect + render pass.
  const [prevOpen, setPrevOpen] = useState(isOpen)
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen)
    if (isOpen) {
      setFields(
        isCreate || !log
          ? { ...EMPTY_FIELDS }
          : {
              workout_name: log.workout_name,
              sets: log.sets ?? '',
              duration_minutes: log.duration_minutes,
              calories_burned: log.calories_burned,
            }
      )
      when.start(isCreate ? undefined : log?.logged_at, dateStr)
      setSaving(false)
    }
  }

  const setField = <K extends keyof EditFields>(key: K, value: EditFields[K]) => {
    setFields((prev) => (prev ? { ...prev, [key]: value } : prev))
  }

  const handleClose = () => {
    if (draftRef.current.unanswered) onUnconfirmed?.(isCreate ? undefined : when.days)
    onClose()
  }

  const handleSave = async () => {
    if (!fields || when.problem) return
    const payload = {
      workout_name: fields.workout_name.trim(),
      sets: fields.sets === '' ? null : fields.sets,
      duration_minutes: fields.duration_minutes,
      calories_burned: fields.calories_burned,
    }

    if (isCreate) {
      if (!payload.workout_name) return
      setSaving(true)
      const draft = draftRef.current
      const id = (draft.id ??= newId())
      let result: Awaited<ReturnType<typeof createWorkoutLog>> | Unanswered = await settle(
        when.chosen
          ? createWorkoutLog(id, payload, when.chosen.date, when.chosen.time)
          : createWorkoutLog(id, payload, dateStr)
      )
      // Refused after a lost answer: the earlier try was stored and the form has
      // changed since, so bring the stored entry up to date.
      if (draft.unanswered && result.error === ActionError.DB_INSERT_FAILED) {
        const updated = await settle(
          when.chosen ? updateWorkoutLog(id, payload, when.chosen) : updateWorkoutLog(id, payload)
        )
        if (updated.success || isUnanswered(updated)) result = updated
      }
      if (!result.success) {
        setSaving(false)
        const lost = isUnanswered(result)
        if (lost) {
          draft.unanswered = true
          when.unconfirmed()
        }
        const reason = result.error ? tError(t, result.error) : t.logForm.edit.tryLater
        toast({
          variant: 'destructive',
          title: t.logForm.create.createFailed,
          description: lost ? `${reason} ${t.resilience.retrySafe}` : reason,
        })
        return
      }
      onSuccess?.(
        ('data' in result && result.data) || {
          id,
          ...payload,
          logged_at: when.loggedAt,
        }
      )
      toast({ title: t.logForm.create.workoutAdded, description: payload.workout_name })
      onClose()
      return
    }

    // Edit mode.
    if (!log) return
    setSaving(true)
    const result = await settle(
      when.chosen
        ? updateWorkoutLog(log.id, payload, when.chosen)
        : updateWorkoutLog(log.id, payload)
    )
    if (!result.success) {
      setSaving(false)
      // Also after a refusal: the server may have stored it and then met an error.
      draftRef.current.unanswered = true
      when.unconfirmed()
      toast({
        variant: 'destructive',
        title: t.logForm.edit.updateFailed,
        description: result.error ? tError(t, result.error) : t.logForm.edit.tryLater,
      })
      return
    }
    const changedFieldCount = (
      ['workout_name', 'sets', 'duration_minutes', 'calories_burned'] as const
    ).filter((field) => {
      const original = field === 'sets' ? (log.sets ?? '') : log[field]
      return fields[field] !== original
    }).length
    const { days, moved } = when
    if (changedFieldCount > 0 || when.chosen) {
      trackLoggingEvent('FitCore Logging Correction', {
        source: 'record',
        entry_point: 'record_editor',
        changed_field_count: changedFieldCount + (when.chosen ? 1 : 0),
        log_type: 'workout',
        elapsed_ms: elapsedLoggingMs(editStartedAtRef.current ?? performance.now()),
      })
    }
    // The rest of the row too: what tells that it has sets must not get lost.
    onSuccess?.({ ...log, ...payload, logged_at: when.loggedAt }, days)
    toast({
      title: moved
        ? t.entryTime.movedTo(formatDayLabel(days.to, t.common.locale))
        : t.logForm.edit.updated,
      description: payload.workout_name,
    })
    onClose()
  }

  const earlierDay =
    isCreate && dateStr && dateStr < getTodayDate()
      ? formatDayLabel(dateStr, t.common.locale)
      : null

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(next) => {
        if (!next && !saving) handleClose()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {isCreate ? t.logForm.create.workoutTitle : t.logForm.edit.workoutTitle}
          </DialogTitle>
          <DialogDescription>
            {earlierDay
              ? t.entryTime.addWorkoutTo(earlierDay)
              : isCreate
                ? t.logForm.create.workoutDesc
                : t.logForm.edit.workoutDesc}
          </DialogDescription>
        </DialogHeader>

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
              <Field label={t.logForm.edit.duration}>
                <NumberInput
                  value={fields.duration_minutes}
                  onValueChange={(v) => setField('duration_minutes', v === '' ? 0 : v)}
                  disabled={saving}
                  className="px-2 font-bold"
                />
              </Field>
              <Field label={t.logForm.edit.sets}>
                <NumberInput
                  value={fields.sets}
                  onValueChange={(v) => setField('sets', v)}
                  allowEmpty
                  disabled={saving}
                  className="px-2 font-bold"
                />
              </Field>
              <Field label={t.logForm.edit.burned}>
                <NumberInput
                  value={fields.calories_burned}
                  onValueChange={(v) => setField('calories_burned', v === '' ? 0 : v)}
                  disabled={saving}
                  className="px-2 font-bold"
                />
              </Field>
            </div>
            <WhenFields when={when} withDay={!isCreate} disabled={saving} />
            {!isCreate && onDelete && log && (
              <Button
                type="button"
                variant="ghost"
                className="-mb-1 -ml-3 h-11 px-3 text-destructive hover:text-destructive md:h-11"
                onClick={() => onDelete(log)}
                disabled={saving}
              >
                <Trash2 aria-hidden />
                {t.deleteEntry.deleteWorkout}
              </Button>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={handleClose} disabled={saving}>
            {t.common.cancel}
          </Button>
          <Button
            onClick={handleSave}
            disabled={saving || when.problem !== null || (isCreate && !fields?.workout_name.trim())}
          >
            {saving && <Loader2 className="animate-spin" />}
            {isCreate ? t.logForm.create.save : t.logForm.edit.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
