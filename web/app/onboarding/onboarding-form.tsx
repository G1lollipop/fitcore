"use client"

import { useState, useEffect } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useRouter, useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ChoiceRow, Field } from "@/components/ui/field"
import { cn } from "@/lib/utils"
import { tError } from "@/lib/i18n"
import { useLanguage } from "@/lib/i18n/provider"
import {
  calculateNutritionRecommendation,
  saveOnboardingData,
  getUserSettings,
  type OnboardingData,
  type NutritionRecommendation,
} from "@/app/actions/onboarding"
import { Check, Loader2 } from "lucide-react"

const TOTAL_STEPS = 3

interface OnboardingFormState {
  gender: 'male' | 'female'
  age: string
  height: string
  weight: string
  activityLevel: 'sedentary' | 'light' | 'moderate' | 'heavy'
}

const DEFAULT_FORM: OnboardingFormState = {
  gender: 'male',
  age: '25',
  height: '170',
  weight: '65',
  activityLevel: 'moderate',
}

function toOnboardingData(form: OnboardingFormState): OnboardingData {
  return {
    gender: form.gender,
    age: Number(form.age),
    height: Number(form.height),
    weight: Number(form.weight),
    activityLevel: form.activityLevel,
  }
}

const ACTIVITY_VALUES = ["sedentary", "light", "moderate", "heavy"] as const

export default function OnboardingForm({ userName }: { userName: string }) {
  const { t } = useLanguage()
  const router = useRouter()
  const queryClient = useQueryClient()
  const searchParams = useSearchParams()
  const [currentStep, setCurrentStep] = useState(1)
  const [isLoading, setIsLoading] = useState(false)
  const [isCalculating, setIsCalculating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [recommendation, setRecommendation] = useState<NutritionRecommendation | null>(null)
  // Reassess mode is driven by the URL — derive it (no state/effect needed).
  const isReassess = searchParams.get("reassess") === "true"
  const [isLoadingSettings, setIsLoadingSettings] = useState(isReassess)

  const [formData, setFormData] = useState<OnboardingFormState>(DEFAULT_FORM)

  // In reassess mode, prefill from saved settings. State is only set after the
  // await, so this is not a synchronous set-state-in-effect.
  useEffect(() => {
    if (!isReassess) return
    let cancelled = false
    void (async () => {
      const settings = await getUserSettings()
      if (cancelled) return
      if (settings) {
        setFormData({
          gender: (settings.gender as "male" | "female") || "male",
          age: settings.age != null ? String(settings.age) : DEFAULT_FORM.age,
          height: settings.height != null ? String(settings.height) : DEFAULT_FORM.height,
          weight: settings.weight != null ? String(settings.weight) : DEFAULT_FORM.weight,
          activityLevel: (settings.activity_level as OnboardingFormState["activityLevel"]) || "moderate",
        })
      }
      setIsLoadingSettings(false)
    })()
    return () => {
      cancelled = true
    }
  }, [isReassess])

  const updateFormData = <K extends keyof OnboardingFormState>(
    key: K,
    value: OnboardingFormState[K]
  ) => {
    setFormData((prev) => ({ ...prev, [key]: value }))
    // Targets worked out for other numbers no longer apply.
    setRecommendation(null)
  }

  const handleCalculateRecommendation = async () => {
    setIsCalculating(true)
    setError(null)
    try {
      const result = await calculateNutritionRecommendation(toOnboardingData(formData))
      if (result.success && result.recommendation) {
        setRecommendation(result.recommendation)
      } else {
        setError(result.error ? tError(t, result.error) : t.onboarding.calculateFailed)
      }
    } catch (error) {
      console.error("Failed to calculate recommendation:", error)
      setError(t.onboarding.calculateFailed)
    } finally {
      setIsCalculating(false)
    }
  }

  const handleNext = () => {
    if (currentStep < TOTAL_STEPS) {
      const next = currentStep + 1
      setCurrentStep(next)
      // Kick off the recommendation as the user enters the final step, instead
      // of reacting to the step change in an effect.
      if (next === TOTAL_STEPS && !recommendation) void handleCalculateRecommendation()
    }
  }

  const handleBack = () => {
    if (currentStep > 1) {
      setError(null)
      setCurrentStep((prev) => prev - 1)
    }
  }

  const handleSubmit = async () => {
    if (!recommendation) return

    setIsLoading(true)
    setError(null)
    try {
      const result = await saveOnboardingData(toOnboardingData(formData), recommendation)
      if (result.success) {
        // Today and Settings must show the new profile and targets, not cached ones.
        queryClient.clear()
        router.push("/")
      } else {
        console.error("Failed to save:", result.error)
        setError(t.onboarding.saveFailed)
      }
    } catch (error) {
      console.error("Submit error:", error)
      setError(t.onboarding.saveFailed)
    } finally {
      setIsLoading(false)
    }
  }

  if (isLoadingSettings) {
    return (
      <div className="min-h-dvh flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-foreground" />
      </div>
    )
  }

  const text = t.onboarding
  const heading = [
    isReassess
      ? { title: text.reassessTitle, subtitle: text.reassessSubtitle }
      : { title: text.welcomeTitle(userName || text.defaultName), subtitle: text.welcomeSubtitle },
    { title: text.bodyTitle, subtitle: text.bodySubtitle },
    { title: text.targetsTitle, subtitle: text.targetsSubtitle },
  ][currentStep - 1]!

  const numberField = (key: "age" | "height" | "weight", label: string, placeholder: string) => (
    <Field label={label}>
      <Input
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        value={formData[key]}
        onChange={(e) => updateFormData(key, e.target.value.replace(/\D/g, ""))}
        placeholder={placeholder}
        className="h-14 text-2xl font-extrabold placeholder:text-base placeholder:font-normal md:h-14 md:text-2xl"
      />
    </Field>
  )

  return (
    // Phone: the buttons stay at the bottom in thumb reach. From md the form is a
    // short column in the middle of the page.
    <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col px-5 pt-[env(safe-area-inset-top)] pb-[calc(1rem+env(safe-area-inset-bottom))] md:justify-center md:py-10">
      <div className="flex h-14 items-center justify-between">
        <p className="font-display text-xl font-black">FitCore</p>
        <p className="text-sm text-muted-foreground">{text.progress(currentStep, TOTAL_STEPS)}</p>
      </div>
      <div aria-hidden className="grid grid-cols-3 gap-1.5">
        {Array.from({ length: TOTAL_STEPS }, (_, i) => (
          <span key={i} className={cn("h-1", i < currentStep ? "bg-foreground" : "bg-border")} />
        ))}
      </div>

      <div className="flex-1 py-6 short-phone:py-3 md:flex-none md:py-8">
        <h1 className="font-display text-[2rem] leading-[1.08] font-extrabold text-balance wrap-anywhere md:text-[2.5rem]">
          {heading.title}
        </h1>
        <p className="mt-2 text-[15px] text-muted-foreground">{heading.subtitle}</p>

        {currentStep === 1 && (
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
            {numberField("age", text.ageLabel, text.agePlaceholder)}
          </div>
        )}

        {currentStep === 2 && (
          <div className="mt-7">
            <div className="grid grid-cols-2 gap-3">
              {numberField("height", text.heightLabel, text.heightPlaceholder)}
              {numberField("weight", text.weightLabel, text.weightPlaceholder)}
            </div>
            <div role="group" aria-label={text.activityTitle} className="mt-6 short-phone:mt-4">
              <p aria-hidden className="pb-1.5 text-sm text-muted-foreground">
                {text.activityTitle}
              </p>
              <div className="border-b border-border">
                {ACTIVITY_VALUES.map((value) => {
                  const selected = formData.activityLevel === value
                  return (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => updateFormData("activityLevel", value)}
                      className="flex min-h-14 w-full items-center justify-between gap-3 border-t border-border py-2 text-left transition-colors hover:bg-secondary/60"
                    >
                      <span>
                        <span className={cn("block text-base", selected && "font-extrabold")}>
                          {text.activities[value].label}
                        </span>
                        <span className="block text-sm text-muted-foreground">
                          {text.activities[value].description}
                        </span>
                      </span>
                      {selected && <Check size={20} strokeWidth={3} className="shrink-0" aria-hidden />}
                    </button>
                  )
                })}
              </div>
            </div>
          </div>
        )}

        {currentStep === 3 && (
          <div className="mt-7">
            {isCalculating ? (
              <p role="status" className="flex items-center gap-2.5 border-y border-border py-5 text-[15px] text-muted-foreground">
                <Loader2 className="size-5 animate-spin" aria-hidden />
                {text.calculating}
              </p>
            ) : recommendation ? (
              <>
                <p className="flex items-baseline gap-2">
                  <span className="font-display text-[3.9rem] leading-none font-black">
                    {recommendation.targetCalories.toLocaleString("en-US")}
                  </span>
                  <span className="text-lg font-semibold text-muted-foreground">{text.perDay}</span>
                </p>
                <dl className="mt-5 grid grid-cols-3 border-y border-border py-3">
                  {[
                    [text.protein, recommendation.targetProtein],
                    [text.carbs, recommendation.targetCarbs],
                    [text.fat, recommendation.targetFat],
                  ].map(([label, grams]) => (
                    <div key={label}>
                      <dt className="text-sm text-muted-foreground">{label}</dt>
                      <dd className="text-xl font-extrabold">{grams} g</dd>
                    </div>
                  ))}
                </dl>
                {recommendation.aiAdvice && (
                  <p className="mt-4 text-[15px] leading-relaxed">{recommendation.aiAdvice}</p>
                )}
                <p className="mt-3 text-sm text-muted-foreground">
                  {text.bmr(recommendation.bmr)}. {text.tdee(recommendation.tdee)}.
                </p>
              </>
            ) : null}
          </div>
        )}

        {error && (
          <div role="alert" className="mt-4 text-[15px] font-medium text-destructive">
            <p>{error}</p>
            {currentStep === TOTAL_STEPS && !recommendation && !isCalculating && (
              <Button
                type="button"
                variant="outline"
                onClick={handleCalculateRecommendation}
                className="mt-3"
              >
                {text.retry}
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="flex gap-2">
        {currentStep > 1 && (
          <Button
            type="button"
            variant="outline"
            onClick={handleBack}
            disabled={isLoading || isCalculating}
            className="h-14 flex-1 text-base font-bold md:h-12"
          >
            {text.back}
          </Button>
        )}
        {currentStep < TOTAL_STEPS ? (
          <Button
            type="button"
            onClick={handleNext}
            disabled={
              currentStep === 1 ? !formData.age : !formData.height || !formData.weight
            }
            className="h-14 flex-2 text-base font-bold md:h-12"
          >
            {text.next}
          </Button>
        ) : (
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={isLoading || !recommendation}
            className="h-14 flex-2 text-base font-bold md:h-12"
          >
            {isLoading && <Loader2 className="animate-spin" />}
            {isLoading ? text.saving : isReassess ? text.saveUpdate : text.startJourney}
          </Button>
        )}
      </div>
    </div>
  )
}
