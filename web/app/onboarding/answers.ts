import type { Goal } from '@/lib/metrics/daily-targets'
import type { OnboardingData } from '@/app/actions/onboarding'
import { BODY_WEIGHT, HEIGHT, measured, metricOf, type BodyUnits, type Measure } from '@/lib/units'

/** The answers as they stand in the form. */
export interface OnboardingFormState {
  gender: OnboardingData['gender'] | null
  age: string
  height: Measure<BodyUnits>
  weight: Measure<BodyUnits>
  activityLevel: OnboardingData['activityLevel'] | null
  goal: Goal | null
}

/** Nothing is assumed: targets worked out from made-up details would be someone else's. */
export const EMPTY_FORM: OnboardingFormState = {
  gender: null,
  age: '',
  height: measured(null),
  weight: measured(null),
  activityLevel: null,
  goal: null,
}

export type Answers = Required<OnboardingData> & { goal: Goal }

/** The answers, or null while one is missing. */
export function toAnswers({ gender, activityLevel, goal, ...form }: OnboardingFormState): Answers | null {
  const age = Number(form.age)
  const height = metricOf(HEIGHT, form.height)
  const weight = metricOf(BODY_WEIGHT, form.weight)
  if (!goal || !gender || !activityLevel || !age || !height || !weight) return null
  return { gender, age, height, weight, activityLevel, goal }
}
