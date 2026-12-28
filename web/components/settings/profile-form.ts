import {
  goalFromPreferences,
  knownActivity,
  knownGender,
  type Goal,
} from '@/lib/metrics/daily-targets'
import type { Database } from '@/lib/database.types'
import { BODY_WEIGHT, HEIGHT, measured, metricOf, type BodyUnits, type Measure } from '@/lib/units'

export type Gender = 'male' | 'female'
export type Activity = 'sedentary' | 'light' | 'moderate' | 'heavy'

export interface FormState {
  /** `null`: not stored yet. Never assumed: calories depend on it. */
  gender: Gender | null
  age: string
  height: Measure<BodyUnits>
  weight: Measure<BodyUnits>
  activityLevel: Activity | null
  /** `null`: never chosen. */
  goal: Goal | null
}

export const EMPTY_FORM: FormState = {
  gender: null,
  age: '',
  height: measured(null),
  weight: measured(null),
  activityLevel: null,
  goal: null,
}

/** What saving would send, so that typing a stored value in again is not a change. */
export const toSend = (form: FormState) => ({
  ...form,
  height: metricOf(HEIGHT, form.height),
  weight: metricOf(BODY_WEIGHT, form.weight),
})

/** The form as the stored settings fill it in; empty for a user who has none. */
export const formFrom = (
  settings: Database['public']['Tables']['user_settings']['Row'] | null
): FormState =>
  settings
    ? {
        gender: knownGender(settings.gender),
        age: settings.age != null ? String(settings.age) : '',
        height: measured(settings.height),
        weight: measured(settings.weight),
        activityLevel: knownActivity(settings.activity_level),
        goal: goalFromPreferences(settings.preferences),
      }
    : EMPTY_FORM
