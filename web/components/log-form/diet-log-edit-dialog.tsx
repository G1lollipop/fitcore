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
import { pendingSave } from '@/lib/utils/pending-saves'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import { estimateFood } from '@/app/actions/estimateFood'
import { updateDietLog } from '@/app/actions/updateDietLog'
import { saveDietLog } from '@/app/actions/saveDietLog'
import type { DietLogItem } from '@/app/actions/types'
import { DemoSignUp } from '@/components/demo/sign-up'
import { ActionError, isDemoLimit } from '@/lib/errors'
import { formatDayLabel, getTodayDate } from '@/lib/utils/date'
import { scalePart, type Portion } from '@/lib/metrics/meal-parts'
import { mealSlotOf } from '@/lib/utils/meal-slot'
import { newId } from '@/lib/utils/new-id'
import { isUnanswered, settle, type Unanswered } from '@/lib/utils/settle'
import { PortionPicker } from './portion-picker'
import { useEntryWhen, WhenFields, type EntryDays } from './when-fields'
import { cn } from '@/lib/utils'
import { NUTRITION_LIMITS } from '@/lib/validation/nutrition-check'
import { elapsedLoggingMs, trackLoggingEvent } from '@/lib/analytics/logging-events'

interface DietLogEditDialogProps {
  /** The entry being edited; `null` keeps the dialog closed (edit mode). */
  log?: DietLogItem | null
  /**
   * `'edit'` (default) pre-fills from `log` and persists via `updateDietLog`.
   * `'create'` starts empty and inserts a new row via `saveDietLog`.
   */
  mode?: 'edit' | 'create'
  /** Controls visibility in create mode (edit mode derives it from `log`). */
  open?: boolean
  /** The name a new entry starts with. */
  startName?: string
  /** The AI estimated this entry and it has not been checked yet. Saving checks it. */
  marked?: boolean
  /** The day (YYYY-MM-DD) a new entry goes to, or the one an edited entry is on. */
  dateStr?: string
  onClose: () => void
  /**
   * Receives the entry as it is stored now, so callers can patch caches. `days` comes
   * with an edit: the day it was on, and the one it is on now.
   */
  onSuccess?: (saved?: DietLogItem, days?: EntryDays) => void
  /**
   * The form was closed after a save that got no answer, or a failed edit, so the entry may or
   * may not have been stored: read the day again, or both days of a move.
   */
  onUnconfirmed?: (days?: EntryDays) => void
  /** The page behind shows the saved values, so only a move is confirmed with a message. */
  quiet?: boolean
  /** Opens on the name and numbers instead of on how much was eaten. */
  startByHand?: boolean
  /**
   * The meal is not stored yet: it is handed back with what was typed, and nothing is
   * saved. Then there is no day, time or Delete.
   */
  onDraft?: (next: DietLogItem) => void
  /** Offers Delete in edit mode. The caller deletes, and closes the dialog. */
  onDelete?: (log: DietLogItem) => void
}

type EditFields = Pick<DietLogItem, 'food_name' | 'calories' | 'protein' | 'carbs' | 'fat'>

const NUMBERS = ['calories', 'protein', 'carbs', 'fat'] as const

/** The server read these and stored nothing. */
const REFUSED: readonly (string | undefined)[] = [
  ActionError.FOOD_NAME_REQUIRED,
  ActionError.FOOD_NAME_TOO_LONG,
  ActionError.VALIDATION_FAILED,
]

const EMPTY_FIELDS: EditFields = { food_name: '', calories: 0, protein: 0, carbs: 0, fat: 0 }

/**
 * Shared create + edit form for a single food entry.
 *
 * - Edit mode opens on how much was eaten, with the name and numbers one tap
 *   behind it, and persists via `updateDietLog` (which recomputes the day's stats).
 *   A portion only fills the form: like a typed number it counts, and checks an AI
 *   estimate, once it is saved.
 * - Create mode starts empty, or with `startName`, and inserts a new `food_logs` row via `saveDietLog`
 *   for the passed `dateStr` (so manual entries land on the day being viewed).
 *
 * Used by the meal timeline, the History diet/workout sections, and the home
 * Quick Log bar.
 */
export function DietLogEditDialog({
  log,
  mode = 'edit',
  open,
  startName = '',
  marked = false,
  dateStr,
  onClose,
  onSuccess,
  onUnconfirmed,
  onDelete,
  startByHand = false,
  quiet = false,
  onDraft,
}: DietLogEditDialogProps) {
  const t = useT()
  const { toast } = useToast()
  const isCreate = mode === 'create'
  const isOpen = isCreate ? !!open : (log ?? null) !== null

  const [fields, setFields] = useState<EditFields | null>(null)
  // What portions are taken of: the entry as it was when the form opened.
  const [opened, setOpened] = useState<EditFields>(EMPTY_FIELDS)
  const [portion, setPortion] = useState<Portion>(1)
  /** The name and numbers are showing. From there on they are what is typed, not a portion. */
  const [byHand, setByHand] = useState(isCreate)
  const when = useEntryWhen()
  const [noCalories, setNoCalories] = useState(false)
  /** Why Save did not save. More than is likely for one entry is saved by a second tap. */
  const [stop, setStop] = useState<{ text: string; anyway?: boolean } | null>(null)
  const [saving, setSaving] = useState(false)
  /** The name the numbers belong to: the entry's own, or the one the AI was last asked about. */
  const [numbersOf, setNumbersOf] = useState<EditFields>(EMPTY_FIELDS)
  const [estimate, setEstimate] = useState<'asking' | 'updated' | { error: string; demoOver: boolean } | null>(null)
  /** Changes with every opening, and with every name typed: an answer to an older one is dropped. */
  const estimateFor = useRef(0)
  const editStartedAtRef = useRef<number | null>(null)
  // One id for everything this opening of the form sends, so trying again after
  // a lost answer cannot store the entry twice. Made on the first save.
  const draftRef = useRef<{ id: string | null; unanswered: boolean }>({ id: null, unanswered: false })

  useEffect(() => {
    editStartedAtRef.current = isOpen ? performance.now() : null
    draftRef.current = { id: null, unanswered: false }
    estimateFor.current++
  }, [isOpen, log?.id])

  // Sync form state on the closed→open transition — React's "adjust state
  // during render" pattern (https://react.dev/learn/you-might-not-need-an-effect),
  // which avoids an extra effect + render pass. These dialogs always mount
  // closed, so the initial (no-op) render never needs to seed fields.
  const [prevOpen, setPrevOpen] = useState(isOpen)
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen)
    if (isOpen) {
      const start: EditFields =
        isCreate || !log
          ? { ...EMPTY_FIELDS, food_name: startName }
          : {
              food_name: log.food_name,
              calories: log.calories,
              protein: log.protein,
              carbs: log.carbs,
              fat: log.fat,
            }
      setFields(start)
      setOpened(start)
      setNumbersOf(start)
      setEstimate(null)
      setNoCalories(false)
      setStop(null)
      setPortion(1)
      setByHand(isCreate || startByHand || !!onDraft)
      when.start(isCreate ? undefined : log?.logged_at, dateStr)
      setSaving(false)
    }
  }

  const setField = <K extends keyof EditFields>(key: K, value: EditFields[K]) => {
    setFields((prev) => (prev ? { ...prev, [key]: value } : prev))
    estimateFor.current++
    setEstimate(null)
    setStop(null)
  }

  // Another food with the numbers of the old one is most likely not what was meant.
  const renamed =
    !isCreate &&
    !!fields?.food_name.trim() &&
    fields.food_name.trim().toLowerCase() !== numbersOf.food_name.trim().toLowerCase() &&
    NUMBERS.every((field) => fields[field] === numbersOf[field])

  /** Fills the form only. Save stores it, and Cancel leaves the entry as it was. */
  const updateNumbers = async () => {
    if (!fields || estimate === 'asking') return
    const asked = ++estimateFor.current
    const food_name = fields.food_name.trim()
    setEstimate('asking')
    const result = await settle(estimateFood(food_name))
    if (estimateFor.current !== asked) return
    if (!result.success) {
      setEstimate({
        error:
          result.error === ActionError.AI_UNAVAILABLE ? t.amounts.aiBusy : tError(t, result.error),
        demoOver: isDemoLimit(result.error),
      })
      return
    }
    setNumbersOf({ food_name, ...result.data })
    setFields((prev) => prev && { ...prev, ...result.data })
    setNoCalories(false)
    setStop(null)
    setEstimate('updated')
  }

  const choosePortion = (next: Portion) => {
    setPortion(next)
    setStop(null)
    setFields((prev) => prev && { ...prev, ...scalePart(opened, next) })
  }

  const handleClose = () => {
    estimateFor.current++
    if (draftRef.current.unanswered) onUnconfirmed?.(isCreate ? undefined : when.days)
    onClose()
  }

  const handleSave = async () => {
    if (!fields || when.problem) return
    if (noCalories) return setStop({ text: t.logForm.edit.noCalories })
    const tooMuch = NUMBERS.find(
      (field) =>
        fields[field] > NUTRITION_LIMITS[field] && (isCreate || fields[field] !== opened[field])
    )
    if (tooMuch && !stop?.anyway) {
      const most = NUTRITION_LIMITS[tooMuch].toLocaleString('en-US')
      return setStop({ text: t.logForm.edit.tooMuch[tooMuch](most), anyway: true })
    }
    estimateFor.current++
    // Its answer is dropped, so if the save fails it can be asked for again.
    if (estimate === 'asking') setEstimate(null)
    if (isCreate) {
      if (!fields.food_name.trim()) return
      setSaving(true)
      const draft = draftRef.current
      const created: DietLogItem = {
        id: (draft.id ??= newId()),
        food_name: fields.food_name.trim(),
        calories: fields.calories,
        protein: fields.protein,
        carbs: fields.carbs,
        fat: fields.fat,
        logged_at: when.loggedAt,
      }
      let result: Awaited<ReturnType<typeof saveDietLog>> | Unanswered = await settle(
        when.chosen
          ? saveDietLog(created, when.chosen.date, when.chosen.time)
          : saveDietLog(created, dateStr)
      )
      // Refused after a lost answer: the earlier try was stored and the form has
      // changed since, so bring the stored entry up to date.
      if (draft.unanswered && result.error === ActionError.DB_INSERT_FAILED) {
        const updated = await settle(
          when.chosen ? updateDietLog(created.id, created, when.chosen) : updateDietLog(created.id, created)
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
      onSuccess?.(('data' in result && result.data) || created)
      toast({
        title: t.logForm.create.foodAdded,
        description: `${created.food_name} · ${created.calories} kcal`,
      })
      onClose()
      return
    }

    // Edit mode.
    if (!log) return
    if (onDraft) {
      onDraft({ ...log, ...fields, food_name: fields.food_name.trim() })
      onClose()
      return
    }
    setSaving(true)
    // What was typed here must land last.
    await pendingSave(log.id)
    const next: DietLogItem = {
      id: log.id,
      logged_at: when.loggedAt,
      food_name: fields.food_name.trim(),
      calories: fields.calories,
      protein: fields.protein,
      carbs: fields.carbs,
      fat: fields.fat,
    }
    const result = await settle(
      when.chosen ? updateDietLog(log.id, next, when.chosen) : updateDietLog(log.id, next)
    )
    if (!result.success) {
      setSaving(false)
      // Also after most errors: the server may have stored it and then met one.
      if (!REFUSED.includes(result.error)) {
        draftRef.current.unanswered = true
        when.unconfirmed()
      }
      toast({
        variant: 'destructive',
        title: t.logForm.edit.updateFailed,
        description: result.error ? tError(t, result.error) : t.logForm.edit.tryLater,
      })
      return
    }
    const changedFieldCount = (
      ['food_name', 'calories', 'protein', 'carbs', 'fat'] as const
    ).filter((field) => next[field] !== log[field]).length
    const { days, moved } = when
    if (changedFieldCount > 0 || when.chosen) {
      trackLoggingEvent('FitCore Logging Correction', {
        source: 'record',
        entry_point: 'record_editor',
        changed_field_count: changedFieldCount + (when.chosen ? 1 : 0),
        log_type: 'food',
        elapsed_ms: elapsedLoggingMs(editStartedAtRef.current ?? performance.now()),
      })
    }
    // The edited row too, so callers show it before the next read returns. Its foods are
    // as they were, and are fitted to the numbers when the meal is opened.
    onSuccess?.({ ...next, ...(log.meal && { meal: log.meal }) }, days)
    if (!quiet || moved) {
      toast({
        title: moved
          ? t.entryTime.movedTo(formatDayLabel(days.to, t.common.locale))
          : t.logForm.edit.updated,
        description: `${next.food_name} · ${next.calories} kcal`,
      })
    }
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
            {isCreate ? t.logForm.create.dietTitle : t.logForm.edit.dietTitle}
          </DialogTitle>
          <DialogDescription>
            {earlierDay
              ? t.entryTime.addFoodTo(earlierDay)
              : isCreate
                ? t.logForm.create.dietDesc
                : byHand
                  ? t.logForm.edit.dietDesc
                  : t.amounts.howMuch}
          </DialogDescription>
        </DialogHeader>

        {fields && (
          <div className="space-y-3">
            {byHand ? (
              <>
                <Field label={t.logForm.edit.foodName}>
                  <Input
                    value={fields.food_name}
                    onChange={(e) => setField('food_name', e.target.value)}
                    disabled={saving}
                    autoFocus={isCreate}
                  />
                </Field>
                {(renamed || estimate) && (
                  <div className="-my-1 text-[15px]" aria-live="polite">
                    {estimate === 'updated' ? (
                      <p className="py-2 text-muted-foreground">{t.amounts.renamed.updated}</p>
                    ) : (
                      <div className="flex flex-wrap items-center gap-x-2">
                        <span className="text-muted-foreground">{t.amounts.renamed.ask}</span>
                        {estimate && typeof estimate === 'object' && estimate.demoOver ? (
                          <DemoSignUp className="h-11 font-semibold underline underline-offset-4" />
                        ) : (
                        <button
                          type="button"
                          onClick={() => void updateNumbers()}
                          disabled={saving}
                          aria-disabled={estimate === 'asking'}
                          className="h-11 font-semibold underline underline-offset-4 aria-disabled:opacity-50"
                        >
                          {estimate === 'asking'
                            ? t.amounts.renamed.asking
                            : estimate
                              ? t.common.tryAgain
                              : t.amounts.renamed.update}
                        </button>
                        )}
                      </div>
                    )}
                    {estimate && typeof estimate === 'object' && (
                      <p role="alert" className="pb-1 text-sm font-medium text-destructive">
                        {estimate.error}
                      </p>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-3 gap-3">
                  <Field label={t.logForm.edit.calories} className="col-span-3">
                    <NumberInput
                      value={noCalories ? '' : fields.calories}
                      allowEmpty
                      onValueChange={(v) => {
                        setNoCalories(v === '')
                        setField('calories', v === '' ? 0 : v)
                      }}
                      aria-invalid={noCalories && !!stop}
                      disabled={saving}
                      className="h-14 text-2xl font-bold md:h-14 md:text-2xl"
                    />
                  </Field>
                  <Field label={t.logForm.edit.protein}>
                    <NumberInput
                      value={fields.protein}
                      onValueChange={(v) => setField('protein', v === '' ? 0 : v)}
                      disabled={saving}
                      className="px-2 font-bold"
                    />
                  </Field>
                  <Field label={t.logForm.edit.carbs}>
                    <NumberInput
                      value={fields.carbs}
                      onValueChange={(v) => setField('carbs', v === '' ? 0 : v)}
                      disabled={saving}
                      className="px-2 font-bold"
                    />
                  </Field>
                  <Field label={t.logForm.edit.fat}>
                    <NumberInput
                      value={fields.fat}
                      onValueChange={(v) => setField('fat', v === '' ? 0 : v)}
                      disabled={saving}
                      className="px-2 font-bold"
                    />
                  </Field>
                </div>
              </>
            ) : (
              <>
                <div aria-live="polite">
                  <p className="line-clamp-2 text-base leading-snug font-bold wrap-anywhere">
                    {fields.food_name}
                  </p>
                  <p className="mt-1 text-3xl leading-tight font-bold">
                    <span className={cn(marked && 'rounded-full bg-mark px-2.5 text-mark-foreground')}>
                      {Math.round(fields.calories).toLocaleString('en-US')}
                      {marked && <span className="sr-only"> ({t.dashboard.overview.estimated})</span>}
                    </span>
                    <span className="text-base font-medium text-muted-foreground"> {t.common.kcal}</span>
                  </p>
                  <p className="mt-0.5 text-[13px] text-muted-foreground">
                    {t.nutrition.macroLine(
                      Math.round(fields.protein),
                      Math.round(fields.carbs),
                      Math.round(fields.fat)
                    )}
                  </p>
                </div>
                <PortionPicker
                  name={fields.food_name}
                  value={portion}
                  onChange={choosePortion}
                  disabled={saving}
                />
                <button
                  type="button"
                  onClick={() => setByHand(true)}
                  disabled={saving}
                  className="-my-1 h-11 text-sm font-semibold underline underline-offset-4"
                >
                  {t.amounts.editNumbers}
                </button>
              </>
            )}
            {!onDraft && (
              <div>
                <WhenFields when={when} withDay={!isCreate} disabled={saving} />
                {!when.problem && (
                  <p className="pt-1 text-[13px] text-muted-foreground">
                    {t.nutrition.countsAs[mealSlotOf(when.loggedAt)]}
                  </p>
                )}
              </div>
            )}
            {!isCreate && onDelete && log && (
              <Button
                type="button"
                variant="ghost"
                className="-mb-1 -ml-3 h-11 px-3 text-destructive hover:text-destructive md:h-11"
                onClick={() => onDelete(log)}
                disabled={saving}
              >
                <Trash2 aria-hidden />
                {t.deleteEntry.deleteFood}
              </Button>
            )}
          </div>
        )}

        {stop && (
          <p
            role="alert"
            className={cn('text-[15px] font-medium', !stop.anyway && 'text-destructive')}
          >
            {stop.text}
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={handleClose} disabled={saving}>
            {t.common.cancel}
          </Button>
          <Button
            onClick={handleSave}
            disabled={saving || when.problem !== null || !fields?.food_name.trim()}
          >
            {saving && <Loader2 className="animate-spin" />}
            {stop?.anyway
              ? t.goals.saveAnyway
              : isCreate
              ? t.logForm.create.save
              : onDraft
                ? t.amounts.useNumbers
                : t.logForm.edit.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
