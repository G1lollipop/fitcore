"use client"

import { Check } from "lucide-react"
import {
  BelowFloorNotice,
  TargetFields,
  toTargetForm,
  type TargetForm,
} from "@/components/goals/target-fields"
import { TargetNotes } from "@/components/goals/target-notes"
import { ChoiceRow, Field } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { FeetInches } from "@/components/units/feet-inches"
import { useT } from "@/lib/i18n/provider"
import { GOALS, type calculateDailyTargets } from "@/lib/metrics/daily-targets"
import type { NutritionGoals } from "@/lib/metrics/goals"
import { BODY_UNITS, BODY_WEIGHT, HEIGHT, textOf, typeInto, type BodyUnits } from "@/lib/units"
import { cn } from "@/lib/utils"
import type { OnboardingFormState } from "./answers"

const ACTIVITY_VALUES = ["sedentary", "light", "moderate", "heavy"] as const

const LINK =
  "h-11 text-sm font-bold underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground disabled:opacity-60"

/** Options with a line of explanation each, one below the other. */
function ChoiceList<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: readonly { value: T; label: string; description: string }[]
  value: T | null
  onChange: (value: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="space-y-1.5 short-phone:space-y-1">
      {options.map((option) => {
        const selected = value === option.value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={cn(
              "flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl px-4 py-2 text-left transition-colors short-phone:py-1",
              selected ? "on-panel bg-panel" : "bg-secondary hover:bg-accent"
            )}
          >
            <span>
              <span className={cn("block text-base", selected && "font-bold")}>{option.label}</span>
              <span className="block text-sm text-muted-foreground">{option.description}</span>
            </span>
            {selected && <Check size={20} strokeWidth={3} className="shrink-0" aria-hidden />}
          </button>
        )
      })}
    </div>
  )
}

function NumberField({
  label,
  placeholder,
  value,
  onType,
  decimals = true,
}: {
  label: string
  placeholder: string
  value: string
  onType: (typed: string) => void
  decimals?: boolean
}) {
  return (
    <Field label={label}>
      <Input
        type="text"
        inputMode={decimals ? "decimal" : "numeric"}
        value={value}
        onChange={(e) => onType(cleanNumber(e.target.value, decimals))}
        placeholder={placeholder}
        className="h-14 text-2xl font-bold placeholder:text-base placeholder:font-normal md:h-14 md:text-2xl"
      />
    </Field>
  )
}

/** Keep digits and, for a decimal field, one separator (a comma counts as one). */
function cleanNumber(raw: string, decimals: boolean): string {
  if (!decimals) return raw.replace(/\D/g, "")
  const [whole = "", ...rest] = raw.replace(/,/g, ".").replace(/[^\d.]/g, "").split(".")
  return rest.length ? `${whole}.${rest.join("")}` : whole
}

interface StepProps {
  form: OnboardingFormState
  onChange: <K extends keyof OnboardingFormState>(key: K, value: OnboardingFormState[K]) => void
}

export function GoalStep({ form, onChange }: StepProps) {
  const t = useT()
  return (
    <div className="mt-7">
      <ChoiceList
        label={t.goals.label}
        options={GOALS.map((value) => ({ value, ...t.goals.options[value] }))}
        value={form.goal}
        onChange={(goal) => onChange("goal", goal)}
      />
      <p className="mt-4 text-sm text-muted-foreground">{t.goals.health}</p>
    </div>
  )
}

export function AboutStep({ form, onChange }: StepProps) {
  const text = useT().onboarding
  return (
    <div className="mt-7 space-y-5">
      <ChoiceRow
        label={text.genderLabel}
        options={[
          { value: "male", label: text.genders.male },
          { value: "female", label: text.genders.female },
        ]}
        value={form.gender}
        onChange={(value) => onChange("gender", value)}
      />
      <NumberField
        label={text.ageLabel}
        placeholder={text.agePlaceholder}
        value={form.age}
        onType={(typed) => onChange("age", typed)}
        decimals={false}
      />
    </div>
  )
}

/** Height, weight and activity, in the units of the user's choice. */
export function BodyStep({
  form,
  onChange,
  units,
  onUnits,
}: StepProps & { units: BodyUnits; onUnits: (units: BodyUnits) => void }) {
  const t = useT()
  const text = t.onboarding
  const imperial = units === "imperial"
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-[15px] text-muted-foreground">{text.bodySubtitle}</p>
        <div role="group" aria-label={t.units.title} className="-mr-2 flex shrink-0">
          {BODY_UNITS.map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={units === value}
              onClick={() => onUnits(value)}
              className={cn(
                "h-11 px-2 text-sm underline-offset-4 transition-colors",
                units === value
                  ? "font-bold underline decoration-2"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {t.units.bodyOptions[value]}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        {imperial ? (
          <FeetInches
            value={form.height}
            onChange={(height) => onChange("height", height)}
            className="h-14 text-2xl font-bold md:h-14 md:text-2xl"
          />
        ) : (
          <NumberField
            label={text.heightLabel}
            placeholder={text.heightPlaceholder}
            value={textOf(HEIGHT, form.height, units)}
            onType={(typed) =>
              onChange("height", typeInto(HEIGHT, form.height, typed, units))
            }
          />
        )}
        <NumberField
          label={imperial ? t.units.weightLabel : text.weightLabel}
          placeholder={imperial ? t.units.weightPlaceholder : text.weightPlaceholder}
          value={textOf(BODY_WEIGHT, form.weight, units)}
          onType={(typed) =>
            onChange("weight", typeInto(BODY_WEIGHT, form.weight, typed, units))
          }
        />
      </div>
      <div className="mt-6 short-phone:mt-3">
        <p aria-hidden className="pb-1.5 text-sm text-muted-foreground">
          {text.activityTitle}
        </p>
        <ChoiceList
          label={text.activityTitle}
          options={ACTIVITY_VALUES.map((value) => ({ value, ...text.activities[value]! }))}
          value={form.activityLevel}
          onChange={(value) => onChange("activityLevel", value)}
        />
      </div>
    </div>
  )
}

interface TargetsStepProps {
  /** What the answers suggest; `null` when there is nothing to suggest. */
  suggested: ReturnType<typeof calculateDailyTargets>
  /** The numbers as typed; `null` while the suggestion is used. */
  fields: TargetForm | null
  /** The user is typing in place of the suggestion. */
  adjusting: boolean
  /** What Today uses now, for someone who already has targets. */
  current: (NutritionGoals & { custom: boolean }) | null
  /** Set once the user was told that the calories are below it. */
  floor: number | null
  tip: string | null
  tipLoading: boolean
  saving: boolean
  onType: (next: TargetForm | null) => void
  onTip: () => void
}

export function TargetsStep({
  suggested,
  fields,
  adjusting,
  current,
  floor,
  tip,
  tipLoading,
  saving,
  onType,
  onTip,
}: TargetsStepProps) {
  const t = useT()
  const text = t.onboarding
  return (
    <div className="mt-5 space-y-4 short-phone:mt-3 short-phone:space-y-3">
      {!suggested && (
        <div className="space-y-1 text-[15px]">
          <p className="font-medium">{t.goals.noSuggestion}</p>
          <p className="text-muted-foreground">{t.goals.typeOwn}</p>
        </div>
      )}
      {fields ? (
        <TargetFields
          form={fields}
          onChange={onType}
        />
      ) : suggested ? (
        <div className="on-panel space-y-4 rounded-[2rem] bg-panel p-5">
          <p className="flex items-baseline gap-2">
            <span className="font-display text-[3.9rem] leading-none font-bold">
              {suggested.calories.toLocaleString("en-US")}
            </span>
            <span className="text-lg font-semibold text-muted-foreground">
              {text.perDay}
              {current && (
                <span className="block text-sm font-normal">
                  {t.goals.offer.now(current.calories.toLocaleString("en-US"))}
                  {current.custom && ` (${t.goals.custom.toLowerCase()})`}
                </span>
              )}
            </span>
          </p>
          <dl className="grid grid-cols-3 gap-2">
            {(["protein", "carbs", "fat"] as const).map((key) => (
              <div key={key}>
                <dt className="text-sm text-muted-foreground">{text[key]}</dt>
                <dd className="text-xl font-bold">{suggested[key]} g</dd>
                {current && (
                  <dd className="text-sm text-muted-foreground">
                    {t.goals.offer.now(`${current[key]} g`)}
                  </dd>
                )}
              </div>
            ))}
          </dl>
        </div>
      ) : null}
      {floor !== null && <BelowFloorNotice floor={floor} />}
      {suggested && !adjusting && <TargetNotes targets={suggested} exercise />}
      {tip && <p className="text-[15px] leading-relaxed">{tip}</p>}
      {suggested && (
        <div className="flex flex-wrap gap-x-6">
          <button
            type="button"
            onClick={() => onType(adjusting ? null : toTargetForm(suggested))}
            disabled={saving}
            className={LINK}
          >
            {adjusting ? t.goals.undoAdjust : t.goals.adjust}
          </button>
          {!tip && (
            <button
              type="button"
              onClick={onTip}
              disabled={tipLoading || saving}
              className={LINK}
            >
              {tipLoading ? t.goals.tip.loading : t.goals.tip.get}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
