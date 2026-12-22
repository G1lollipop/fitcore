'use client'

import { useRef, useState, type MouseEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import type { DashboardData, DietLogItem } from '@/app/actions/types'
import { updateDietLog } from '@/app/actions/updateDietLog'
import { PortionPicker } from '@/components/log-form/portion-picker'
import { useToast } from '@/hooks/use-toast'
import { trackLoggingEvent } from '@/lib/analytics/logging-events'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import {
  mealName,
  mealTotal,
  scalePart,
  type MealPart,
  type Portion,
} from '@/lib/metrics/meal-parts'
import { DASHBOARD_KEY, useDashboardActions } from '@/lib/queries/dashboard'
import { useHistoryActions } from '@/lib/queries/history'
import { cn } from '@/lib/utils'
import { toLocalDateStr } from '@/lib/utils/date'
import { trackSave } from '@/lib/utils/pending-saves'
import { NUTRITION_FIELDS, type Nutrition } from '@/lib/validation/nutrition-check'

const sameNutrition = (a: Nutrition, b: Nutrition) =>
  NUTRITION_FIELDS.every((field) => a[field] === b[field])
const sameRow = (a: DietLogItem, b: DietLogItem) =>
  a.food_name === b.food_name && sameNutrition(a, b)

/** Setting the same values twice is harmless, so a lost answer is asked for once more. */
async function update(row: DietLogItem) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await updateDietLog(row.id, row)
    } catch (err) {
      console.error('[photo-parts] No answer:', err)
    }
  }
  return null
}

interface Version {
  portions: Portion[]
  row: DietLogItem
}

/** What the portions are of: the entry as it was before the first of them was changed. */
interface Meal {
  foodName: string
  parts: MealPart[]
}

/** A typed food has no parts, so it is its own only one. */
const wholeMeal = (log: DietLogItem): Meal => ({
  foodName: log.food_name,
  parts: [
    {
      name: log.food_name,
      calories: log.calories,
      protein: log.protein,
      carbs: log.carbs,
      fat: log.fat,
    },
  ],
})

/**
 * Corrects how much of an entry was eaten: a photographed meal by its parts
 * (`photo`), a typed food as a whole. The entry changes on screen at once and is
 * saved behind it; quick taps in a row end in one last save. If that fails, the
 * last saved values come back. Portions always count from the values the entry
 * began with, so rounding never adds up. It stays unchecked: the estimate behind
 * the portion is still the AI's.
 */
export function useMealParts(
  photo: Meal | undefined,
  log: DietLogItem | undefined,
  /** See `onChanged` in the result panel. */
  onChanged: (patchedDate?: string) => void
) {
  const t = useT()
  const { toast } = useToast()
  const qc = useQueryClient()
  const { applyDietLog } = useDashboardActions()
  const history = useHistoryActions()
  const [meal, setMeal] = useState<Meal>(
    () => photo ?? (log ? wholeMeal(log) : { foodName: '', parts: [] })
  )
  const { parts } = meal
  const [portions, setPortions] = useState<Portion[]>(() => parts.map(() => 1))
  // Every total these portions have given the entry since it was last at rest. The
  // cache tells the page about a new total a moment after `portions` changed, so for
  // that moment the entry still shows the one before.
  const [totals, setTotals] = useState<Nutrition[]>(() => [mealTotal(parts, portions)])
  const [busy, setBusy] = useState(false)
  // Changes that failed, until one is saved. Any of them may have been stored all the
  // same, and then the next read brings it.
  const [unconfirmed, setUnconfirmed] = useState<Version[]>([])
  const current = !!log && parts.length > 0 && totals.some((total) => sameNutrition(log, total))
  // At rest only the present total counts. An earlier one can come back through the
  // food editor, and then it is not what these portions say.
  if (log && !busy && totals.length > 1 && sameNutrition(log, mealTotal(parts, portions))) {
    setTotals([mealTotal(parts, portions)])
  }
  const stored =
    log && !busy && !current
      ? // By name first: two parts can have the same numbers.
        (unconfirmed.find((version) => sameRow(log, version.row)) ??
        unconfirmed.find((version) => sameNutrition(log, version.row)))
      : undefined
  if (stored) {
    // It was stored: the portions are the ones that were sent, not a new beginning.
    setPortions(stored.portions)
    setTotals([mealTotal(parts, stored.portions)])
  } else if (!photo && log && !busy && !current) {
    // A typed food that was edited by hand is measured from its new values.
    const edited = wholeMeal(log)
    setMeal(edited)
    setPortions([1])
    setTotals([mealTotal(edited.parts, [1])])
    setUnconfirmed([])
  }
  const wanted = useRef<Version | null>(null)
  const saving = useRef<Promise<void> | null>(null)

  const save = async (saved: Version, date: string, earlier: Version[]) => {
    const show = (row: DietLogItem) => {
      applyDietLog(row)
      history.addPendingFood(date, row)
    }
    const shown = () =>
      qc
        .getQueryData<DashboardData | null>(DASHBOARD_KEY)
        ?.today?.diet_logs.find((entry) => entry.id === saved.row.id)

    while (wanted.current && wanted.current !== saved) {
      const target = wanted.current
      const res = await update(target.row)
      const now = shown()
      if (!res?.success) {
        // Unless the entry was edited or deleted elsewhere in the meantime.
        if (now && sameRow(now, wanted.current.row)) show(saved.row)
        setPortions(saved.portions)
        setUnconfirmed((old) => [...old, target])
        toast({
          variant: 'destructive',
          title: t.dashboard.photoResult.saveFailed,
          description: res ? tError(t, res.error) : t.dashboard.photoResult.saveFailedDesc,
        })
        setBusy(false)
        onChanged()
        return
      }
      // A read that started before this save may have brought back the old values, or
      // those of a change that was stored without an answer.
      const old = [saved, ...earlier]
      if (now && wanted.current === target && old.some(({ row }) => sameRow(now, row))) {
        // On screen for a moment longer than in the cache; not a hand edit.
        setTotals((totals) => [...totals, now])
        show(target.row)
      }
      saved = target
      setUnconfirmed([])
    }
    setBusy(false)
    trackLoggingEvent('FitCore Logging Correction', {
      source: photo ? 'photo' : 'text',
      entry_point: photo ? 'meal_photo' : 'quick_log_result',
      log_type: 'food',
    })
    onChanged(date)
  }

  const setPortion = (index: number, portion: Portion) => {
    if (!log || portions[index] === portion) return
    const next = portions.map((old, i) => (i === index ? portion : old))
    // On a quick second tap `log` may still be the entry before the first one.
    const now = (saving.current && wanted.current?.row) || log
    const row: DietLogItem = {
      ...now,
      ...mealTotal(parts, next),
      // Follows the parts, unless the user has given the meal a name.
      food_name:
        now.food_name === mealName(meal.foodName, parts, portions)
          ? mealName(meal.foodName, parts, next)
          : now.food_name,
    }
    const date = toLocalDateStr(new Date(log.logged_at))
    setBusy(true)
    setPortions(next)
    setTotals((old) => [...old, mealTotal(parts, next)])
    applyDietLog(row)
    history.addPendingFood(date, row)
    wanted.current = { portions: next, row }
    saving.current ??= trackSave(log.id, save({ portions, row: log }, date, unconfirmed)).finally(() => {
      saving.current = null
    })
  }

  return {
    parts,
    portions,
    setPortion,
    /** False once the entry was edited by hand: the parts no longer describe it. */
    current,
  }
}

/** The list scrolls inside the panel, so what a tap opens may be below its edge. */
export const reveal = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: 'nearest' })

interface PhotoPartsProps extends Pick<
  ReturnType<typeof useMealParts>,
  'parts' | 'portions' | 'setPortion'
> {
  /** The entry has not been checked yet, so neither have its parts. */
  marked: boolean
  disabled: boolean
}

/** The foods the AI saw in one meal. Tapping one offers other portions, or takes it out. */
export function PhotoParts({ parts, portions, setPortion, marked, disabled }: PhotoPartsProps) {
  const t = useT()
  const text = t.dashboard.photoResult
  const [open, setOpen] = useState<number | null>(null)
  const canRemove = portions.filter((portion) => portion !== 0).length > 1

  const choices = (index: number) => (
    <PortionPicker
      name={parts[index]!.name}
      value={portions[index]!}
      onChange={(portion) => setPortion(index, portion)}
      asWas={text.asInPhoto}
      disabled={disabled}
    />
  )

  if (parts.length === 1) {
    return (
      <div className="border-t border-border py-2">
        <p className="pb-1.5 text-[13px] text-muted-foreground">{t.amounts.howMuch}</p>
        {choices(0)}
      </div>
    )
  }

  return (
    <div>
      <p className="border-t border-border pt-2 pb-1 text-[13px] text-muted-foreground">
        {text.partHint(parts.length)}
      </p>
      <ul aria-label={text.parts}>
        {parts.map((part, i) => {
          const portion = portions[i]!
          const removed = portion === 0
          const expanded = open === i && !removed
          return (
            <li key={i} className="border-t border-border first:border-t-0">
              <button
                type="button"
                disabled={disabled}
                aria-expanded={removed ? undefined : expanded}
                aria-label={removed ? text.putBackAria(part.name) : undefined}
                onClick={() => {
                  if (removed) setPortion(i, 1)
                  setOpen(expanded || removed ? null : i)
                }}
                className="flex min-h-11 w-full items-center gap-2 text-left transition-colors hover:bg-secondary/60"
              >
                <bdi
                  className={cn(
                    'min-w-0 flex-1 truncate text-[15px]',
                    removed && 'text-muted-foreground line-through'
                  )}
                >
                  {part.name}
                </bdi>
                {removed ? (
                  <span className="shrink-0 text-[13px] font-semibold underline underline-offset-4">
                    {text.putBack}
                  </span>
                ) : (
                  <>
                    {portion !== 1 && (
                      <span className="shrink-0 text-[13px] text-muted-foreground">
                        × {text.portions[portion]}
                      </span>
                    )}
                    <span className="shrink-0 text-[15px]">
                      <span
                        className={cn(
                          marked && 'rounded-xs bg-mark px-1 py-0.5 text-mark-foreground'
                        )}
                      >
                        {scalePart(part, portion).calories.toLocaleString('en-US')}
                      </span>
                      <span className="sr-only"> {t.common.kcal}</span>
                    </span>
                    <ChevronDown
                      size={16}
                      aria-hidden
                      className={cn('shrink-0 text-muted-foreground', expanded && 'rotate-180')}
                    />
                  </>
                )}
              </button>
              {expanded && (
                <div ref={reveal} className="flex items-center gap-1.5 px-px pt-0.5 pb-2.5">
                  {choices(i)}
                  {canRemove && (
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={text.removeAria(part.name)}
                      onClick={(e: MouseEvent<HTMLButtonElement>) => {
                        // This button goes away; keep the keyboard on the row.
                        e.currentTarget.closest('li')?.querySelector('button')?.focus()
                        setPortion(i, 0)
                        setOpen(null)
                      }}
                      className="h-11 shrink-0 rounded-lg px-2 text-[13px] font-semibold underline underline-offset-4 transition-colors hover:bg-secondary"
                    >
                      {text.remove}
                    </button>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
