'use client'

import { Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { useT } from '@/lib/i18n/provider'
import type { TargetNumbers } from '@/lib/metrics/daily-targets'
import type { GoalColumns } from '@/lib/metrics/goals'
import { caloriesMismatch } from '@/lib/validation/nutrition-check'

export type TargetForm = Record<keyof TargetNumbers, string>

export const toTargetNumbers = (form: TargetForm): TargetNumbers => ({
  calories: Number(form.calories),
  protein: Number(form.protein),
  carbs: Number(form.carbs),
  fat: Number(form.fat),
})

export const EMPTY_TARGETS: TargetForm = { calories: '', protein: '', carbs: '', fat: '' }

export const toTargetForm = (targets: Record<keyof TargetNumbers, number | null>): TargetForm => ({
  calories: targets.calories?.toString() ?? '',
  protein: targets.protein?.toString() ?? '',
  carbs: targets.carbs?.toString() ?? '',
  fat: targets.fat?.toString() ?? '',
})

/** The stored targets as they are; a missing one stays empty instead of its default. */
export const storedTargetForm = (settings: GoalColumns): TargetForm =>
  toTargetForm({
    calories: settings.target_calories,
    protein: settings.target_protein,
    carbs: settings.target_carbs,
    fat: settings.target_fat,
  })

/** The daily targets, typed by hand. */
export function TargetFields({
  form,
  onChange,
}: {
  form: TargetForm
  onChange: (form: TargetForm) => void
}) {
  const t = useT()
  const text = t.plans.dietPlan
  const targets = toTargetNumbers(form)
  const filled = Object.values(form).every((value) => value.trim() !== '')
  return (
    <div className="grid grid-cols-3 gap-3">
      <Field label={text.calories} className="col-span-3">
        <Input
          type="number"
          inputMode="numeric"
          value={form.calories}
          onChange={(e) => onChange({ ...form, calories: e.target.value })}
          className="h-14 text-2xl font-bold md:h-14 md:text-2xl"
        />
      </Field>
      {(['protein', 'carbs', 'fat'] as const).map((key) => (
        <Field key={key} label={text[key]}>
          <Input
            type="number"
            inputMode="numeric"
            value={form[key]}
            onChange={(e) => onChange({ ...form, [key]: e.target.value })}
            className="px-2 font-bold"
          />
        </Field>
      ))}
      <p role="status" className="col-span-3 -mt-1 text-sm text-muted-foreground empty:hidden">
        {filled &&
          caloriesMismatch(targets) &&
          t.goals.macrosAddUp(4 * targets.protein + 4 * targets.carbs + 9 * targets.fat)}
      </p>
    </div>
  )
}

/** Below what the app suggests to anyone: said once, before a second tap saves it. */
export function BelowFloorNotice({ floor }: { floor: number }) {
  return (
    <p role="alert" className="border-y border-border py-3 text-[15px] font-medium">
      {useT().goals.belowFloor(floor)}
    </p>
  )
}
