import { ChoiceRow, Field } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { FeetInches } from '@/components/units/feet-inches'
import { useT } from '@/lib/i18n/provider'
import { BODY_WEIGHT, HEIGHT, textOf, typeInto, type BodyUnits } from '@/lib/units'
import { cn } from '@/lib/utils'
import type { Activity, FormState, Gender } from './profile-form'

const ACTIVITIES: Activity[] = ['sedentary', 'light', 'moderate', 'heavy']

/** Gender, age, height, weight and activity: what calories are worked out from. */
export function ProfileFields({
  form,
  set,
  units,
}: {
  form: FormState
  set: <K extends keyof FormState>(key: K, value: FormState[K]) => void
  units: BodyUnits
}) {
  const t = useT()
  const imperial = units === 'imperial'
  return (
    <>
      <ChoiceRow<Gender>
        label={t.settings.gender}
        options={[
          { value: 'male', label: t.settings.male },
          { value: 'female', label: t.settings.female },
        ]}
        value={form.gender}
        onChange={(gender) => set('gender', gender)}
      />
      <div className={cn('grid gap-3', imperial ? 'grid-cols-[3fr_6fr_4fr]' : 'grid-cols-3')}>
        <Field label={t.settings.age}>
          <Input
            type="number"
            inputMode="numeric"
            step={1}
            value={form.age}
            onChange={(e) => set('age', e.target.value)}
            className="font-bold"
          />
        </Field>
        {imperial ? (
          <FeetInches
            value={form.height}
            onChange={(height) => set('height', height)}
            className="font-bold"
          />
        ) : (
          <Field label={t.settings.height}>
            <Input
              type="number"
              inputMode="decimal"
              step="any"
              value={textOf(HEIGHT, form.height, units)}
              onChange={(e) => set('height', typeInto(HEIGHT, form.height, e.target.value, units))}
              className="font-bold"
            />
          </Field>
        )}
        <Field label={imperial ? t.units.weightLabel : t.settings.weight}>
          <Input
            type="number"
            inputMode="decimal"
            step="any"
            value={textOf(BODY_WEIGHT, form.weight, units)}
            onChange={(e) =>
              set('weight', typeInto(BODY_WEIGHT, form.weight, e.target.value, units))
            }
            className="font-bold"
          />
        </Field>
      </div>
      <Field label={t.settings.activity}>
        <select
          value={form.activityLevel ?? ''}
          onChange={(e) => set('activityLevel', e.target.value as Activity)}
          className="h-11 w-full rounded-lg border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring md:h-10 md:text-sm"
        >
          {!form.activityLevel && (
            <option value="" disabled>
              {t.settings.activityNotSet}
            </option>
          )}
          {ACTIVITIES.map((a) => (
            <option key={a} value={a}>
              {t.settings.activityLevels[a]}
            </option>
          ))}
        </select>
      </Field>
    </>
  )
}
