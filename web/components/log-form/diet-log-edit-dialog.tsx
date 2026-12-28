'use client'

import { useEffect, useState } from 'react'
import { saveDietLog, updateDietLog } from '@/app/actions/food-log'
import type { DietLogItem } from '@/app/actions/types'
import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NumberInput } from '@/components/ui/number-input'
import { useToast } from '@/hooks/use-toast'
import { ActionError } from '@/lib/errors'
import { useT } from '@/lib/i18n/provider'
import { scalePart, type Portion } from '@/lib/metrics/meal-parts'
import { cn } from '@/lib/utils'
import { mealSlotOf } from '@/lib/utils/meal-slot'
import { pendingSave } from '@/lib/utils/pending-saves'
import { NUTRITION_LIMITS } from '@/lib/validation/nutrition-check'
import { DeleteEntryButton, EntryDialog, useEntryForm, type EntryFormProps } from './entry-form'
import { PortionPicker } from '@/components/meal/portion-picker'
import { RenamedFood, useRenamedFood } from './renamed-food'
import { WhenFields } from './when-fields'

interface DietLogEditDialogProps extends EntryFormProps<DietLogItem> {
  /** The name a new entry starts with. */
  startName?: string
  /** The AI estimated this entry and it has not been checked yet. Saving checks it. */
  marked?: boolean
  /** The page behind shows the saved values, so only a move is confirmed with a message. */
  quiet?: boolean
  /** Opens on the name and numbers instead of on how much was eaten. */
  startByHand?: boolean
  /**
   * The meal is not stored yet: it is handed back with what was typed, and nothing is
   * saved. Then there is no day, time or Delete.
   */
  onDraft?: (next: DietLogItem) => void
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

const fieldsOf = ({ food_name, calories, protein, carbs, fat }: DietLogItem): EditFields => ({
  food_name,
  calories,
  protein,
  carbs,
  fat,
})

/**
 * The form for one food, new or stored. A stored one opens on how much was eaten, with
 * the name and numbers one tap behind it. A portion only fills the form: like a typed
 * number it counts, and checks an AI estimate, once it is saved.
 */
export function DietLogEditDialog({
  startName = '',
  marked = false,
  quiet = false,
  startByHand = false,
  onDraft,
  ...props
}: DietLogEditDialogProps) {
  const { log, onClose, onSuccess, onDelete } = props
  const t = useT()
  const { toast } = useToast()
  const form = useEntryForm(props)
  const { isCreate, isOpen, when, saving, earlierDay } = form

  const [fields, setFields] = useState<EditFields | null>(null)
  // What portions are taken of: the entry as it was when the form opened.
  const [opened, setOpened] = useState<EditFields>(EMPTY_FIELDS)
  const [portion, setPortion] = useState<Portion>(1)
  /** The name and numbers are showing. From there on they are what is typed, not a portion. */
  const [byHand, setByHand] = useState(isCreate)
  const [noCalories, setNoCalories] = useState(false)
  /** Why Save did not save. More than is likely for one entry is saved by a second tap. */
  const [stop, setStop] = useState<{ text: string; anyway?: boolean } | null>(null)
  const renamed = useRenamedFood((numbers) => {
    setFields((prev) => prev && { ...prev, ...numbers })
    setNoCalories(false)
    setStop(null)
  })

  const { drop } = renamed
  useEffect(() => drop(), [drop, isOpen, log?.id])

  // Sync form state on the closed→open transition — React's "adjust state
  // during render" pattern (https://react.dev/learn/you-might-not-need-an-effect),
  // which avoids an extra effect + render pass. These dialogs always mount
  // closed, so the initial (no-op) render never needs to seed fields.
  const [prevOpen, setPrevOpen] = useState(isOpen)
  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen)
    if (isOpen) {
      const start = isCreate || !log ? { ...EMPTY_FIELDS, food_name: startName } : fieldsOf(log)
      setFields(start)
      setOpened(start)
      renamed.start(start)
      setNoCalories(false)
      setStop(null)
      setPortion(1)
      setByHand(isCreate || startByHand || !!onDraft)
      form.start()
    }
  }

  const setField = <K extends keyof EditFields>(key: K, value: EditFields[K]) => {
    setFields((prev) => (prev ? { ...prev, [key]: value } : prev))
    renamed.forget()
    setStop(null)
  }

  const choosePortion = (next: Portion) => {
    setPortion(next)
    setStop(null)
    setFields((prev) => prev && { ...prev, ...scalePart(opened, next) })
  }

  const handleClose = () => {
    renamed.drop()
    form.close()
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
    // An answer on its way is dropped, so if the save fails it can be asked for again.
    if (renamed.state === 'asking') renamed.forget()
    else renamed.drop()

    const food = { ...fields, food_name: fields.food_name.trim() }
    const said = `${food.food_name} · ${food.calories} kcal`

    if (isCreate) {
      if (!food.food_name) return
      const next = (id: string) => ({ id, ...food, logged_at: when.loggedAt })
      const created = await form.create(
        (id, ...on) => saveDietLog(next(id), ...on),
        (id, ...move) => updateDietLog(id, next(id), ...move)
      )
      if (!created) return
      const { id, result } = created
      onSuccess?.(('data' in result && result.data) || next(id))
      toast({ title: t.logForm.create.foodAdded, description: said })
      onClose()
      return
    }

    if (!log) return
    if (onDraft) {
      onDraft({ ...log, ...food })
      onClose()
      return
    }
    const next: DietLogItem = { id: log.id, logged_at: when.loggedAt, ...food }
    const saved = await form.update(async (...move) => {
      // What was typed here must land last.
      await pendingSave(log.id)
      return updateDietLog(log.id, next, ...move)
    }, REFUSED)
    if (!saved) return
    form.trackEdit(
      'food',
      (['food_name', ...NUMBERS] as const).filter((field) => next[field] !== log[field]).length
    )
    // The edited row too, so callers show it before the next read returns. Its foods are
    // as they were, and are fitted to the numbers when the meal is opened.
    onSuccess?.({ ...next, ...(log.meal && { meal: log.meal }) }, when.days)
    if (!quiet || when.moved) form.sayUpdated(said)
    onClose()
  }

  return (
    <EntryDialog
      open={isOpen}
      saving={saving}
      title={isCreate ? t.logForm.create.dietTitle : t.logForm.edit.dietTitle}
      description={
        earlierDay
          ? t.entryTime.addFoodTo(earlierDay)
          : isCreate
            ? t.logForm.create.dietDesc
            : byHand
              ? t.logForm.edit.dietDesc
              : t.amounts.howMuch
      }
      saveLabel={
        stop?.anyway
          ? t.goals.saveAnyway
          : isCreate
            ? t.logForm.create.save
            : onDraft
              ? t.amounts.useNumbers
              : t.logForm.edit.save
      }
      canSave={when.problem === null && !!fields?.food_name.trim()}
      onSave={() => void handleSave()}
      onClose={handleClose}
    >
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
              {(renamed.state || (!isCreate && renamed.isRenamed(fields))) && (
                <RenamedFood
                  state={renamed.state}
                  onAsk={() => void renamed.ask(fields)}
                  disabled={saving}
                />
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
                {(['protein', 'carbs', 'fat'] as const).map((field) => (
                  <Field key={field} label={t.logForm.edit[field]}>
                    <NumberInput
                      value={fields[field]}
                      onValueChange={(v) => setField(field, v === '' ? 0 : v)}
                      disabled={saving}
                      className="px-2 font-bold"
                    />
                  </Field>
                ))}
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
            <DeleteEntryButton
              label={t.deleteEntry.deleteFood}
              onClick={() => onDelete(log)}
              disabled={saving}
            />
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
    </EntryDialog>
  )
}
