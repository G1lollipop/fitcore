"use client"

import { useState, useEffect, useRef, useSyncExternalStore } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useRouter, useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import { LoadFailed } from "@/components/ui/load-failed"
import { cn } from "@/lib/utils"
import { holdTaps } from "@/lib/utils/hold-taps"
import { isUnanswered, settle } from "@/lib/utils/settle"
import { ActionError } from "@/lib/errors"
import { tError } from "@/lib/i18n"
import { useLanguage } from "@/lib/i18n/provider"
import { EMPTY_FORM, toAnswers, type OnboardingFormState } from "./answers"
import { AboutStep, BodyStep, GoalStep, TargetsStep } from "./steps"
import {
  getNutritionTip,
  saveOnboardingData,
  getUserSettings,
} from "@/app/actions/onboarding"
import {
  EMPTY_TARGETS,
  storedTargetForm,
  toTargetNumbers,
  type TargetForm,
} from "@/components/goals/target-fields"
import { goalsFromSettings, type NutritionGoals } from "@/lib/metrics/goals"
import {
  calculateDailyTargets,
  calorieFloor,
  goalFromPreferences,
  goalOnOffer,
  hasCustomTargets,
  invalidDetail,
  isBelowFloor,
  knownActivity,
  knownGender,
  sameTargets,
  unitsFromPreferences,
} from "@/lib/metrics/daily-targets"
import {
  deviceBodyUnits,
  measured,
  METRIC,
  type BodyUnits,
} from "@/lib/units"
import { Loader2 } from "lucide-react"

const TOTAL_STEPS = 4

/** The device's units are read once; they do not change under the page. */
const noChanges = () => () => {}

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

        {currentStep === 1 && <GoalStep form={formData} onChange={updateFormData} />}
        {currentStep === 2 && <AboutStep form={formData} onChange={updateFormData} />}
        {currentStep === 3 && (
          <BodyStep
            form={formData}
            onChange={updateFormData}
            units={bodyUnits}
            onUnits={(units) => {
              setChosenUnits(units)
              // It may name a limit in the other unit.
              setError(null)
            }}
          />
        )}
        {currentStep === TOTAL_STEPS && usable && (
          <TargetsStep
            suggested={suggested}
            fields={fields}
            adjusting={typed !== null}
            current={currentTargets}
            floor={warned ? calorieFloor(formData.gender) : null}
            tip={tip}
            tipLoading={tipLoading}
            saving={isLoading}
            onType={(next) => {
              setTyped(next)
              setWarned(false)
            }}
            onTip={handleTip}
          />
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
