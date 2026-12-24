'use client'

import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { DashboardData, DietLogItem } from '@/app/actions/types'
import { updateDietLog } from '@/app/actions/updateDietLog'
import { useToast } from '@/hooks/use-toast'
import { trackLoggingEvent } from '@/lib/analytics/logging-events'
import { ActionError } from '@/lib/errors'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import {
  fitParts,
  mealName,
  mealTotal,
  type MealPart,
  type Portion,
} from '@/lib/metrics/meal-parts'
import {
  addsUpTo,
  amountsOf,
  asStoredMeal,
  partsOf,
  type StoredMeal,
} from '@/lib/metrics/stored-meal'
import { DASHBOARD_KEY, useDashboardActions } from '@/lib/queries/dashboard'
import { useHistoryActions } from '@/lib/queries/history'
import { toLocalDateStr } from '@/lib/utils/date'
import { trackSave } from '@/lib/utils/pending-saves'
import { NUTRITION_FIELDS, type Nutrition } from '@/lib/validation/nutrition-check'

const sameNutrition = (a: Nutrition, b: Nutrition) =>
  NUTRITION_FIELDS.every((field) => a[field] === b[field])
/** Names made before foods lost their capital in the middle are the same names. */
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
const sameRow = (a: DietLogItem, b: DietLogItem) =>
  a.food_name === b.food_name && sameNutrition(a, b)

/** Setting the same values twice is harmless, so a lost answer is asked for once more. */
async function update(row: DietLogItem) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await updateDietLog(row.id, row)
    } catch (err) {
      console.error('[useMealParts] No answer:', err)
    }
  }
  return null
}

/** How much of the whole meal, and of each part of it. */
interface Amounts {
  whole: Portion
  portions: Portion[]
}

interface Beginning {
  meal: Meal
  amounts: Amounts
}

interface Version extends Beginning {
  row: DietLogItem
}

/** What the portions are of: the entry as it was before the first of them was changed. */
export interface Meal {
  foodName: string
  parts: MealPart[]
}

/** A typed food, or one whose numbers were typed in, has no parts: it is its own only one. */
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

const sameMeal = (a: Beginning, b: Beginning) => {
  const text = ({ meal, amounts: { portions, whole } }: Beginning) =>
    JSON.stringify(asStoredMeal(meal.foodName, meal.parts, portions, whole))
  return text(a) === text(b)
}

const changedElsewhere = (log: DietLogItem, shown: Beginning) =>
  !!log.meal && addsUpTo(log.meal, log) && !sameMeal(openStored(log, log.meal), shown)

const allOf = (parts: MealPart[]): Amounts => ({ whole: 1, portions: parts.map(() => 1) })
const totalOf = (parts: MealPart[], { whole, portions }: Amounts) =>
  mealTotal(parts, portions, whole)

/**
 * Numbers typed by hand are of the entry as a whole, and it is measured from them. The
 * foods of a photo stay, each with its share.
 */
function fitTo(log: DietLogItem, meal: Meal, amounts: Amounts): Beginning {
  const { parts } = meal
  const fitted = parts.length > 1 ? fitParts(parts, amounts.portions, amounts.whole, log) : null
  if (fitted) return { meal: { ...meal, parts: fitted }, amounts }
  // The AI's name stays known beside a typed one, so that a correction keeps what was typed.
  const typedName = !sameName(log.food_name, mealName(meal.foodName, parts, amounts.portions))
  const whole = wholeMeal(log)
  return {
    meal: { ...whole, foodName: typedName ? meal.foodName : log.food_name },
    amounts: allOf(whole.parts),
  }
}

/** The foods stored with an entry, fitted to its numbers if those were typed since. */
function openStored(log: DietLogItem, stored: StoredMeal): Beginning {
  const meal: Meal = { foodName: stored.name, parts: partsOf(stored) }
  const amounts = amountsOf(stored)
  return addsUpTo(stored, log) ? { meal, amounts } : fitTo(log, meal, amounts)
}

/**
 * The amounts for a meal that was read again: a food with the same name keeps its own. Of
 * several with one name it is the one with the same calories, or else in the same place.
 */
function carryOver(from: MealPart[], { whole, portions }: Amounts, to: MealPart[]): Amounts {
  const key = ({ name }: MealPart) => name.trim().toLowerCase()
  const free = new Set(from.keys())
  const found = new Map<number, number>()
  const same: ((a: MealPart, b: MealPart, i: number, j: number) => boolean)[] = [
    (a, b) => a.calories === b.calories,
    (_, __, i, j) => i === j,
    () => true,
  ]
  for (const matches of same) {
    to.forEach((part, i) => {
      if (found.has(i)) return
      const j = [...free].find((j) => key(from[j]!) === key(part) && matches(part, from[j]!, i, j))
      if (j === undefined) return
      found.set(i, j)
      free.delete(j)
    })
  }
  const next = to.map((_, i): Portion => (found.has(i) ? (portions[found.get(i)!] ?? 1) : 1))
  return { whole, portions: next.some((portion) => portion !== 0) ? next : to.map(() => 1) }
}

interface Options {
  /** The meal is not stored yet: hand its new values back instead of saving them. */
  onDraft?: (row: DietLogItem) => void
  /** The day the entry is on. Default: the day of its time. */
  date?: string
  /** Says why a change was not saved, where the page has a place for it. Default: a message. */
  onFailed?: (title: string, description: string) => void
}

/**
 * Corrects how much of an entry was eaten: all of it, and for a photographed meal
 * (`photo`, or an entry stored with its foods) each of its parts as well. The entry changes on screen at once and is
 * saved behind it; quick taps in a row end in one last save. If that fails, the
 * last saved values come back. Portions always count from the values the entry
 * began with, so rounding never adds up. It stays unchecked: the estimate behind
 * the portion is still the AI's.
 */
export function useMealParts(
  photo: Meal | undefined,
  log: DietLogItem | undefined,
  /** See `onChanged` in the result panel. */
  onChanged: (patchedDate?: string) => void,
  { onDraft, date: day, onFailed }: Options = {}
) {
  const t = useT()
  const { toast } = useToast()
  const qc = useQueryClient()
  const { applyDietLog } = useDashboardActions()
  const history = useHistoryActions()
  /** What Undo on the page of an earlier meal goes back to. */
  const [opened] = useState<Beginning & { row?: DietLogItem }>(() => {
    if (log?.meal) return { ...openStored(log, log.meal), row: log }
    const meal = photo ?? (log ? wholeMeal(log) : { foodName: '', parts: [] })
    return { meal, amounts: allOf(meal.parts), row: log }
  })
  const [meal, setMeal] = useState(opened.meal)
  const { parts } = meal
  const [amounts, setAmounts] = useState(opened.amounts)
  // Every total these amounts have given the entry since it was last at rest. The
  // cache tells the page about a new total a moment after `amounts` changed, so for
  // that moment the entry still shows the one before.
  const [totals, setTotals] = useState<Nutrition[]>(() => [totalOf(parts, amounts)])
  const [busy, setBusy] = useState(false)
  // Changes that failed, until one is saved. Any of them may have been stored all the
  // same, and then the next read brings it.
  const [unconfirmed, setUnconfirmed] = useState<Version[]>([])
  const current = !!log && parts.length > 0 && totals.some((total) => sameNutrition(log, total))
  // At rest only the present total counts. An earlier one can come back through the
  // food editor, and then it is not what these amounts say.
  if (log && !busy && totals.length > 1 && sameNutrition(log, totalOf(parts, amounts))) {
    setTotals([totalOf(parts, amounts)])
  }
  // The foods as they last came with the entry. After a save the ones from before it can be
  // here for a moment longer, and must not be taken for a change.
  const [seen, setSeen] = useState(log?.meal)
  const arrived = !busy && log?.meal !== seen
  if (arrived) setSeen(log?.meal)
  const stored =
    log && !busy && !current
      ? // By name first: two parts can have the same numbers.
        (unconfirmed.find((version) => sameRow(log, version.row)) ??
        unconfirmed.find((version) => sameNutrition(log, version.row)))
      : undefined
  if (stored) {
    // It was stored: the amounts are the ones that were sent, not a new beginning.
    setMeal(stored.meal)
    setAmounts(stored.amounts)
    setTotals([totalOf(stored.meal.parts, stored.amounts)])
  } else if (
    log &&
    !busy &&
    // Typed by hand, or changed on another page of the same meal, which stored its foods.
    // The numbers do not tell when that was about a food without calories.
    (!current || (arrived && changedElsewhere(log, { meal, amounts })))
  ) {
    const next = log.meal ? openStored(log, log.meal) : fitTo(log, meal, amounts)
    setMeal(next.meal)
    setAmounts(next.amounts)
    setTotals([totalOf(next.meal.parts, next.amounts)])
    setUnconfirmed([])
  }
  const wanted = useRef<Version | null>(null)
  const saving = useRef<Promise<void> | null>(null)
  const lastSaved = useRef(true)

  const onToday = (date: string) =>
    qc.getQueryData<DashboardData | null>(DASHBOARD_KEY)?.date === date
  const show = (row: DietLogItem, date: string) => {
    if (onToday(date)) applyDietLog(row)
    history.addPendingFood(date, row)
  }

  const save = async (saved: Version, date: string, earlier: Version[]) => {
    const shown = () =>
      onToday(date)
        ? qc
            .getQueryData<DashboardData | null>(DASHBOARD_KEY)
            ?.today?.diet_logs.find((entry) => entry.id === saved.row.id)
        : history.findFood(date, saved.row.id)

    while (wanted.current && wanted.current !== saved) {
      const target = wanted.current
      const res = await update(target.row)
      const now = shown()
      if (!res?.success) {
        // Unless the entry was edited or deleted elsewhere in the meantime.
        if (now && sameRow(now, wanted.current.row)) show(saved.row, date)
        setMeal(saved.meal)
        setAmounts(saved.amounts)
        setTotals((totals) => [...totals, totalOf(saved.meal.parts, saved.amounts)])
        setUnconfirmed((old) => [...old, target])
        lastSaved.current = false
        const title = t.dashboard.photoResult.saveFailed
        // The plain refusal says no more than the title.
        const description =
          res && res.error !== ActionError.DB_UPDATE_FAILED
            ? tError(t, res.error)
            : t.dashboard.photoResult.saveFailedDesc
        if (onFailed) onFailed(title, description)
        else toast({ variant: 'destructive', title, description })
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
        show(target.row, date)
      }
      saved = target
      lastSaved.current = true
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

  /** Resolves once it is stored, or has failed and the last stored values are back. */
  const change = async (next: Amounts, of: Meal = meal, name?: string): Promise<boolean> => {
    if (!log) return false
    // On a quick second tap `log` may still be the entry before the first one.
    const now = (saving.current && wanted.current?.row) || log
    const row: DietLogItem = {
      ...now,
      ...totalOf(of.parts, next),
      // Follows the parts, unless the user has given the meal a name.
      food_name:
        name ??
        (sameName(now.food_name, mealName(meal.foodName, parts, amounts.portions))
          ? mealName(of.foodName, of.parts, next.portions)
          : now.food_name),
      // Typed foods are entries of their own, and have none.
      ...((photo || now.meal) && {
        meal: asStoredMeal(of.foodName, of.parts, next.portions, next.whole),
      }),
    }
    setMeal(of)
    setAmounts(next)
    setTotals((old) => [...old, totalOf(of.parts, next)])
    if (onDraft) {
      onDraft(row)
      return true
    }
    const date = day ?? toLocalDateStr(new Date(log.logged_at))
    setBusy(true)
    show(row, date)
    wanted.current = { meal: of, amounts: next, row }
    saving.current ??= trackSave(
      log.id,
      save({ meal, amounts, row: log }, date, unconfirmed)
    ).finally(() => {
      saving.current = null
    })
    await saving.current
    return lastSaved.current
  }

  const { whole, portions } = amounts
  return {
    parts,
    /** Something is not as it was when the page opened, and `undoChanges` puts it back. */
    changed:
      !!log && !!opened.row && !(sameRow(log, opened.row) && sameMeal({ meal, amounts }, opened)),
    undoChanges: () => void change(opened.amounts, opened.meal, opened.row?.food_name),
    /** How much of the whole meal was eaten, on top of `portions`. */
    whole,
    portions,
    setWhole: (next: Portion) => {
      if (next !== whole) void change({ whole: next, portions })
    },
    setPortion: (index: number, next: Portion) => {
      if (next !== portions[index]) {
        void change({ whole, portions: portions.map((old, i) => (i === index ? next : old)) })
      }
    },
    /**
     * The AI read the photo again. `eaten`: the user said how much of the meal, or of that
     * part of it, was eaten. The new numbers hold that already, so an amount chosen before
     * does not count again. False if the new values could not be stored.
     */
    replace: (next: Meal, eaten?: 'meal' | number) => {
      const before: Amounts = {
        whole: eaten === 'meal' ? 1 : whole,
        portions: portions.map((old, i) => (i === eaten && old !== 0 ? 1 : old)),
      }
      return change(carryOver(parts, before, next.parts), next)
    },
  }
}
