"use client"

import { useState, useEffect, useRef, useSyncExternalStore } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useRouter, useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ChoiceRow, Field } from "@/components/ui/field"
import { LoadFailed } from "@/components/ui/load-failed"
import { cn } from "@/lib/utils"
import { holdTaps } from "@/lib/utils/hold-taps"
import { isUnanswered, settle } from "@/lib/utils/settle"
import { ActionError } from "@/lib/errors"
import { tError } from "@/lib/i18n"
import { useLanguage } from "@/lib/i18n/provider"
import {
  getNutritionTip,
  saveOnboardingData,
  getUserSettings,
  type OnboardingData,
} from "@/app/actions/onboarding"
import {
  BelowFloorNotice,
  EMPTY_TARGETS,
  storedTargetForm,
  TargetFields,
  toTargetForm,
  toTargetNumbers,
  type TargetForm,
} from "@/components/goals/target-fields"
import { TargetNotes } from "@/components/goals/target-notes"
import { goalsFromSettings, type NutritionGoals } from "@/lib/metrics/goals"
import {
  calculateDailyTargets,
  calorieFloor,
  goalFromPreferences,
  goalOnOffer,
  GOALS,
  hasCustomTargets,
  invalidDetail,
  isBelowFloor,
  knownActivity,
  knownGender,
  sameTargets,
  unitsFromPreferences,
  type Goal,
} from "@/lib/metrics/daily-targets"
import {
  BODY_UNITS,
  BODY_WEIGHT,
  deviceBodyUnits,
  HEIGHT,
  measured,
  METRIC,
  metricOf,
  textOf,
  typeInto,
  type BodyUnits,
  type Measure,
} from "@/lib/units"
import { FeetInches } from "@/components/units/feet-inches"
import { Check, Loader2 } from "lucide-react"

const TOTAL_STEPS = 4

interface OnboardingFormState {
  gender: OnboardingData["gender"] | null
  age: string
  height: Measure<BodyUnits>
  weight: Measure<BodyUnits>
  activityLevel: OnboardingData["activityLevel"] | null
  goal: Goal | null
}

/** Nothing is assumed: targets worked out from made-up details would be someone else's. */
const EMPTY_FORM: OnboardingFormState = {
  gender: null,
  age: "",
  height: measured(null),
  weight: measured(null),
  activityLevel: null,
  goal: null,
}

type Answers = Required<OnboardingData> & { goal: Goal }

/** The answers, or null while one is missing. */
function toAnswers({ gender, activityLevel, goal, ...form }: OnboardingFormState): Answers | null {
  const age = Number(form.age)
  const height = metricOf(HEIGHT, form.height)
  const weight = metricOf(BODY_WEIGHT, form.weight)
  if (!goal || !gender || !activityLevel || !age || !height || !weight) return null
  return { gender, age, height, weight, activityLevel, goal }
}

/** Keep digits and, for a decimal field, one separator (a comma counts as one). */
function cleanNumber(raw: string, decimals: boolean): string {
  if (!decimals) return raw.replace(/\D/g, "")
  const [whole = "", ...rest] = raw.replace(/,/g, ".").replace(/[^\d.]/g, "").split(".")
  return rest.length ? `${whole}.${rest.join("")}` : whole
}

/** The device's time zone is read once; it does not change under the page. */
const noChanges = () => () => {}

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

export default function OnboardingForm({ userName }: { userName: string }) {
  const { t } = useLanguage()
  const router = useRouter()
  const queryClient = useQueryClient()
  const searchParams = useSearchParams()
  const [currentStep, setCurrentStep] = useState(1)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The targets as typed after "Adjust"; null while the suggestion is used.
  const [typed, setTyped] = useState<TargetForm | null>(null)
  // The user was told that the typed calories are very low.
  const [warned, setWarned] = useState(false)
  const [tip, setTip] = useState<string | null>(null)
  const [tipLoading, setTipLoading] = useState(false)
  // Raised by each request and each change of the answers: a tip that comes back
  // later was written for someone else.
  const tipRequest = useRef(0)
  // Reassess mode is driven by the URL — derive it (no state/effect needed).
  const isReassess = searchParams.get("reassess") === "true"
  const [isLoadingSettings, setIsLoadingSettings] = useState(isReassess)
  const [settingsFailed, setSettingsFailed] = useState(false)
  // Raised by "Try again", which reads the saved settings once more.
  const [settingsRead, setSettingsRead] = useState(0)

  // What Today uses now, shown next to the new targets.
  const [currentTargets, setCurrentTargets] = useState<(NutritionGoals & { custom: boolean }) | null>(null)

  // The same as stored, to start from when there is nothing to suggest.
  const [storedForm, setStoredForm] = useState<TargetForm>(EMPTY_TARGETS)

  const [formData, setFormData] = useState<OnboardingFormState>(EMPTY_FORM)

  // Only a new user gets the device's units; reassessing keeps the stored ones
  // (metric when none are). Nothing on the first step shows a unit, so the
  // server not knowing the device is never seen.
  const deviceUnits = useSyncExternalStore(noChanges, deviceBodyUnits, () => METRIC.body)
  const [storedUnits, setStoredUnits] = useState<BodyUnits>(METRIC.body)
  const [chosenUnits, setChosenUnits] = useState<BodyUnits | null>(null)
  const bodyUnits = chosenUnits ?? (isReassess ? storedUnits : deviceUnits)
  const imperial = bodyUnits === "imperial"

  // In reassess mode, prefill from saved settings. State is only set after the
  // await, so this is not a synchronous set-state-in-effect.
  useEffect(() => {
    if (!isReassess) return
    let cancelled = false
    void (async () => {
      const settings = await settle(getUserSettings())
      if (cancelled) return
      if (isUnanswered(settings)) {
        setSettingsFailed(true)
        setIsLoadingSettings(false)
        return
      }
      if (settings) {
        setFormData({
          gender: knownGender(settings.gender),
          age: settings.age != null ? String(settings.age) : "",
          height: measured(settings.height),
          weight: measured(settings.weight),
          activityLevel: knownActivity(settings.activity_level),
          goal: goalFromPreferences(settings.preferences),
        })
        setStoredUnits(unitsFromPreferences(settings.preferences).body)
        setStoredForm(storedTargetForm(settings))
        setCurrentTargets({
          ...goalsFromSettings(settings),
          custom: hasCustomTargets(settings.preferences),
        })
      }
      setIsLoadingSettings(false)
    })()
    return () => {
      cancelled = true
    }
  }, [isReassess, settingsRead])

  const updateFormData = <K extends keyof OnboardingFormState>(
    key: K,
    value: OnboardingFormState[K]
  ) => {
    setFormData((prev) => ({ ...prev, [key]: value }))
    setError(null)
    // What was typed or written for other answers no longer applies.
    setTyped(null)
    setWarned(false)
    setTip(null)
    setTipLoading(false)
    tipRequest.current++
  }

  const answers = toAnswers(formData)
  const usable = answers !== null && !invalidDetail(answers)
  const suggested = usable ? calculateDailyTargets(answers, answers.goal) : null
  // Without a suggestion there is only typing.
  const fields = typed ?? (usable && !suggested ? storedForm : null)
  const complete = fields ? Object.values(fields).every((value) => value !== "") : suggested !== null

  const handleTip = async () => {
    if (!answers) return
    const request = ++tipRequest.current
    setTipLoading(true)
    setError(null)
    const result = await settle(getNutritionTip(answers))
    if (request !== tipRequest.current) return
    setTipLoading(false)
    if (result.success && "tip" in result && result.tip) setTip(result.tip)
    else setError(`${t.goals.tip.failed} ${tError(t, result.error)}`)
  }

  const handleNext = () => {
    if (currentStep >= TOTAL_STEPS) return
    // Only what this step asks for: the later answers are still to come.
    const wrong =
      currentStep === 2
        ? invalidDetail({ age: Number(formData.age), height: 170, weight: 70 })
        : currentStep === 3 && answers
          ? invalidDetail(answers)
          : null
    if (wrong) {
      const code = { age: "AGE_INVALID", height: "HEIGHT_INVALID", weight: "WEIGHT_INVALID" }[wrong]
      setError(tError(t, code, bodyUnits))
      return
    }
    setError(null)
    setCurrentStep(currentStep + 1)
    // Save comes up where Next was: a double tap must not save targets nobody has seen.
    if (currentStep + 1 === TOTAL_STEPS) holdTaps()
  }

  const handleBack = () => {
    if (currentStep > 1) {
      setError(null)
      setCurrentStep((prev) => prev - 1)
    }
  }

  const handleSubmit = async () => {
    const chosen = fields ? toTargetNumbers(fields) : suggested
    if (!answers || !chosen || !complete) return
    const custom = !suggested || !sameTargets(chosen, suggested)
    if (custom && !warned && isBelowFloor(chosen.calories, answers.gender)) {
      setWarned(true)
      return
    }
    const targets = {
      calories: chosen.calories,
      protein: chosen.protein,
      carbs: chosen.carbs,
      fat: chosen.fat,
    }

    setIsLoading(true)
    setError(null)
    const result = await settle(
      saveOnboardingData({ ...answers, goal: goalOnOffer(answers.goal, answers) }, targets, {
        custom,
        // Reassessing writes the units only when they were switched here.
        ...((!isReassess || bodyUnits !== storedUnits) && { bodyUnits }),
      })
    )
    if (result.success) {
      // Today and Settings must show the new profile and targets, not cached ones.
      queryClient.clear()
      if (!isReassess) {
        // Signing in opened "/" and proxy.ts sent this new user here. The router keeps
        // that redirect for minutes and would follow it again without asking the server.
        // The button stays locked until the page is replaced.
        window.location.replace("/")
        return
      }
      setIsLoading(false)
      router.push("/")
    } else {
      setIsLoading(false)
      console.error("Failed to save:", result.error)
      // Without an answer it may have been stored all the same.
      if (isUnanswered(result)) queryClient.clear()
      setError(
        result.error === ActionError.SAVE_FAILED
          ? t.onboarding.saveFailed
          : `${t.resilience.targetsNotSaved} ${tError(t, result.error, bodyUnits)}`
      )
    }
  }

  if (isLoadingSettings) {
    return (
      <div className="min-h-dvh flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-foreground" />
      </div>
    )
  }

  if (settingsFailed) {
    return (
      <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col justify-center gap-4 px-5">
        <LoadFailed
          message={t.resilience.profileFailed}
          onRetry={() => {
            setSettingsFailed(false)
            setIsLoadingSettings(true)
            setSettingsRead((n) => n + 1)
          }}
          className="py-4"
        />
        <Button type="button" variant="link" onClick={() => router.push("/")} className="self-start px-0">
          {t.resilience.backToToday}
        </Button>
      </div>
    )
  }

  const text = t.onboarding
  const stepDone = [
    formData.goal !== null,
    formData.gender !== null && Number(formData.age) > 0,
    answers !== null,
  ][currentStep - 1]
  const heading = [
    isReassess
      ? { title: text.reassessTitle, subtitle: t.goals.ask }
      : { title: text.welcomeTitle(userName || text.defaultName), subtitle: t.goals.ask },
    { title: text.aboutTitle, subtitle: text.aboutSubtitle },
    { title: text.bodyTitle, subtitle: null },
    { title: text.targetsTitle, subtitle: null },
  ][currentStep - 1]!

  return (
    // Phone: the buttons stay at the bottom in thumb reach. From md the form is a
    // short column in the middle of the page.
    <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col px-5 pt-[env(safe-area-inset-top)] pb-[calc(1rem+env(safe-area-inset-bottom))] md:justify-center md:py-10">
      <div className="flex h-14 items-center justify-between">
        <p className="font-display text-xl font-bold">FitCore</p>
        <div className="flex items-center gap-4 text-sm text-muted-foreground">
          <p>{text.progress(currentStep, TOTAL_STEPS)}</p>
          {isReassess && (
            <button
              type="button"
              onClick={() => router.push("/")}
              disabled={isLoading}
              className="-mr-2 h-11 px-2 font-bold text-foreground underline-offset-4 hover:underline disabled:opacity-50"
            >
              {t.common.cancel}
            </button>
          )}
        </div>
      </div>
      <div aria-hidden className="grid grid-cols-4 gap-1.5">
        {Array.from({ length: TOTAL_STEPS }, (_, i) => (
          <span key={i} className={cn("h-1.5 rounded-full", i < currentStep ? "bg-chart-1" : "bg-secondary")} />
        ))}
      </div>

      <div className="flex-1 py-6 short-phone:py-3 md:flex-none md:py-8">
        <h1 className="font-display text-[2rem] leading-[1.08] font-bold text-balance wrap-anywhere md:text-[2.5rem]">
          {heading.title}
        </h1>
        {heading.subtitle && (
          <p className="mt-2 text-[15px] text-muted-foreground">{heading.subtitle}</p>
        )}

        {currentStep === 1 && (
          <div className="mt-7">
            <ChoiceList
              label={t.goals.label}
              options={GOALS.map((value) => ({ value, ...t.goals.options[value] }))}
              value={formData.goal}
              onChange={(goal) => updateFormData("goal", goal)}
            />
            <p className="mt-4 text-sm text-muted-foreground">{t.goals.health}</p>
          </div>
        )}

        {currentStep === 2 && (
          <div className="mt-7 space-y-5">
            <ChoiceRow
              label={text.genderLabel}
              options={[
                { value: "male", label: text.genders.male },
                { value: "female", label: text.genders.female },
              ]}
              value={formData.gender}
              onChange={(value) => updateFormData("gender", value)}
            />
            <NumberField
              label={text.ageLabel}
              placeholder={text.agePlaceholder}
              value={formData.age}
              onType={(typed) => updateFormData("age", typed)}
              decimals={false}
            />
          </div>
        )}

        {currentStep === 3 && (
          <div>
            <div className="flex items-center justify-between gap-3">
              <p className="text-[15px] text-muted-foreground">{text.bodySubtitle}</p>
              <div role="group" aria-label={t.units.title} className="-mr-2 flex shrink-0">
                {BODY_UNITS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={bodyUnits === value}
                    onClick={() => {
                      setChosenUnits(value)
                      // It may name a limit in the other unit.
                      setError(null)
                    }}
                    className={cn(
                      "h-11 px-2 text-sm underline-offset-4 transition-colors",
                      bodyUnits === value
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
                  value={formData.height}
                  onChange={(height) => updateFormData("height", height)}
                  className="h-14 text-2xl font-bold md:h-14 md:text-2xl"
                />
              ) : (
                <NumberField
                  label={text.heightLabel}
                  placeholder={text.heightPlaceholder}
                  value={textOf(HEIGHT, formData.height, bodyUnits)}
                  onType={(typed) =>
                    updateFormData("height", typeInto(HEIGHT, formData.height, typed, bodyUnits))
                  }
                />
              )}
              <NumberField
                label={imperial ? t.units.weightLabel : text.weightLabel}
                placeholder={imperial ? t.units.weightPlaceholder : text.weightPlaceholder}
                value={textOf(BODY_WEIGHT, formData.weight, bodyUnits)}
                onType={(typed) =>
                  updateFormData("weight", typeInto(BODY_WEIGHT, formData.weight, typed, bodyUnits))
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
                value={formData.activityLevel}
                onChange={(value) => updateFormData("activityLevel", value)}
              />
            </div>
          </div>
        )}

        {currentStep === TOTAL_STEPS && usable && (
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
                onChange={(next) => {
                  setTyped(next)
                  setWarned(false)
                }}
              />
            ) : suggested ? (
              <div className="on-panel space-y-4 rounded-[2rem] bg-panel p-5">
                <p className="flex items-baseline gap-2">
                  <span className="font-display text-[3.9rem] leading-none font-bold">
                    {suggested.calories.toLocaleString("en-US")}
                  </span>
                  <span className="text-lg font-semibold text-muted-foreground">
                    {text.perDay}
                    {currentTargets && (
                      <span className="block text-sm font-normal">
                        {t.goals.offer.now(currentTargets.calories.toLocaleString("en-US"))}
                        {currentTargets.custom && ` (${t.goals.custom.toLowerCase()})`}
                      </span>
                    )}
                  </span>
                </p>
                <dl className="grid grid-cols-3 gap-2">
                  {(["protein", "carbs", "fat"] as const).map((key) => (
                    <div key={key}>
                      <dt className="text-sm text-muted-foreground">{text[key]}</dt>
                      <dd className="text-xl font-bold">{suggested[key]} g</dd>
                      {currentTargets && (
                        <dd className="text-sm text-muted-foreground">
                          {t.goals.offer.now(`${currentTargets[key]} g`)}
                        </dd>
                      )}
                    </div>
                  ))}
                </dl>
              </div>
            ) : null}
            {warned && <BelowFloorNotice floor={calorieFloor(formData.gender)} />}
            {suggested && !typed && <TargetNotes targets={suggested} exercise />}
            {tip && <p className="text-[15px] leading-relaxed">{tip}</p>}
            {suggested && (
              <div className="flex flex-wrap gap-x-6">
                <button
                  type="button"
                  onClick={() => {
                    setTyped(typed ? null : toTargetForm(suggested))
                    setWarned(false)
                  }}
                  disabled={isLoading}
                  className={LINK}
                >
                  {typed ? t.goals.undoAdjust : t.goals.adjust}
                </button>
                {!tip && (
                  <button
                    type="button"
                    onClick={handleTip}
                    disabled={tipLoading || isLoading}
                    className={LINK}
                  >
                    {tipLoading ? t.goals.tip.loading : t.goals.tip.get}
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="mt-4 short-phone:mt-2 text-[15px] font-medium text-destructive">
            {error}
          </p>
        )}
      </div>

      <div className="flex gap-2">
        {currentStep > 1 && (
          <Button
            type="button"
            variant="outline"
            onClick={handleBack}
            disabled={isLoading}
            className="h-14 flex-1 text-base font-bold md:h-12"
          >
            {text.back}
          </Button>
        )}
        {currentStep < TOTAL_STEPS ? (
          <Button
            type="button"
            onClick={handleNext}
            disabled={!stepDone}
            className="h-14 flex-2 text-base font-bold md:h-12"
          >
            {text.next}
          </Button>
        ) : (
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={isLoading || !complete}
            className="h-14 flex-2 text-base font-bold md:h-12"
          >
            {isLoading && <Loader2 className="animate-spin" />}
            {isLoading ? text.saving : warned ? t.goals.saveAnyway : isReassess ? text.saveUpdate : text.startJourney}
          </Button>
        )}
      </div>
    </div>
  )
}
