import type { Json } from '@/lib/database.types'
import {
  BODY_UNITS,
  GYM_UNITS,
  METRIC,
  type BodyUnits,
  type GymUnit,
  type UnitChoice,
} from '@/lib/units'

/**
 * Daily targets worked out from the body profile and the user's goal. Pure, so
 * the page can offer them and the server can check what was accepted with the
 * same numbers. Everything is metric; any other unit is only for display.
 */

export const GOALS = ['lose', 'maintain', 'gain'] as const
export type Goal = (typeof GOALS)[number]

export const ACTIVITY_MULTIPLIERS = {
  sedentary: 1.2,
  light: 1.375,
  moderate: 1.55,
  heavy: 1.725,
} as const

/** The owner's rules. Each number's source is named in the pull request that added it. */
export const TARGET_RULES = {
  lose: { percent: 15, maxKcal: 500 },
  gain: { percent: 10, maxKcal: 300 },
  /** No suggestion goes below these, except where maintenance itself does. */
  floorKcal: { female: 1200, other: 1500 },
  adultAge: 18,
  minBmiForDeficit: 18.5,
  /** Of body weight, but of no more than the weight at `proteinMaxBmi`. */
  proteinPerKg: 1.6,
  proteinMaxBmi: 25,
  proteinMaxPercent: 35,
  fatPercent: 25,
} as const

const KCAL_PER_GRAM = { protein: 4, carbs: 4, fat: 9 } as const

export interface TargetProfile {
  gender: 'male' | 'female'
  age: number
  height: number
  weight: number
  activityLevel: keyof typeof ACTIVITY_MULTIPLIERS
}

/** The details the server accepts; the page offers nothing for others. */
export const PROFILE_LIMITS = {
  age: { min: 13, max: 120 },
  height: { min: 50, max: 260 },
  weight: { min: 20, max: 400 },
} as const

/** The first detail the server would refuse. */
export function invalidDetail(
  profile: Pick<TargetProfile, 'age' | 'height' | 'weight'>
): 'age' | 'height' | 'weight' | null {
  if (!Number.isInteger(profile.age)) return 'age'
  const keys = ['age', 'height', 'weight'] as const
  return (
    keys.find(
      (key) => !(profile[key] >= PROFILE_LIMITS[key].min && profile[key] <= PROFILE_LIMITS[key].max)
    ) ?? null
  )
}

/** A stored value this app offers as a choice; anything else counts as not chosen. */
export function knownGender(value: string | null | undefined): TargetProfile['gender'] | null {
  return value === 'male' || value === 'female' ? value : null
}

export function knownActivity(
  value: string | null | undefined
): TargetProfile['activityLevel'] | null {
  return value && Object.hasOwn(ACTIVITY_MULTIPLIERS, value)
    ? (value as TargetProfile['activityLevel'])
    : null
}

/** The body details of a settings row, or `null` while they are incomplete or unusable. */
export function profileFromSettings(
  row:
    | {
        gender: string | null
        age: number | null
        height: number | null
        weight: number | null
        activity_level: string | null
      }
    | null
    | undefined
): TargetProfile | null {
  if (!row || row.age == null || row.height == null || row.weight == null) return null
  const { age, height, weight } = row
  const gender = knownGender(row.gender)
  const activityLevel = knownActivity(row.activity_level)
  if (!gender || !activityLevel) return null
  const profile: TargetProfile = { gender, age, height, weight, activityLevel }
  return invalidDetail(profile) ? null : profile
}

/** Why a deficit is not offered to someone. */
export type DeficitBlock = 'under18' | 'lowWeight'

/** How the calories follow from maintenance; the page words it (`t.goals.how`). */
export type TargetBasis =
  'maintenance' | 'percent' | 'cap' | 'floor' | 'floorAboveMaintenance' | DeficitBlock

export interface TargetNumbers {
  calories: number
  protein: number
  carbs: number
  fat: number
}

export interface DailyTargets extends TargetNumbers {
  bmr: number
  maintenance: number
  /** `null`: none chosen, so the calories are maintenance. */
  goal: Goal | null
  basis: TargetBasis
}

export function deficitBlock({
  age,
  height,
  weight,
}: Pick<TargetProfile, 'age' | 'height' | 'weight'>): DeficitBlock | null {
  if (age < TARGET_RULES.adultAge) return 'under18'
  if (weight / (height / 100) ** 2 < TARGET_RULES.minBmiForDeficit) return 'lowWeight'
  return null
}

/** The higher, more cautious floor for anyone not known to be female. */
export function calorieFloor(gender: string | null | undefined): number {
  return gender === 'female' ? TARGET_RULES.floorKcal.female : TARGET_RULES.floorKcal.other
}

/** What can be saved at all when typed by hand. */
export const TYPED_CALORIES = { min: 800, max: 10_000 } as const

/** Typed calories that can be saved, but only after the user confirms them. */
export function isBelowFloor(calories: number, gender: string | null | undefined): boolean {
  return calories >= TYPED_CALORIES.min && calories < calorieFloor(gender)
}

/** Mifflin-St Jeor. */
function restingCalories({ gender, age, height, weight }: TargetProfile): number {
  return 10 * weight + 6.25 * height - 5 * age + (gender === 'male' ? 5 : -161)
}

const nearest = (value: number, step: number) => Math.round(value / step) * step
const down = (value: number, step: number) => Math.floor(value / step) * step
const up = (value: number, step: number) => Math.ceil(value / step) * step

function caloriesFor(
  goal: Goal | null,
  maintenance: number,
  profile: TargetProfile
): { calories: number; basis: TargetBasis } {
  const steady = nearest(maintenance, 10)
  if (goal !== 'lose' && goal !== 'gain') return { calories: steady, basis: 'maintenance' }

  const { percent, maxKcal } = TARGET_RULES[goal]
  const share = (maintenance * percent) / 100
  const change = Math.min(share, maxKcal)
  const basis = share > maxKcal ? 'cap' : 'percent'
  if (goal === 'gain') return { calories: down(maintenance + change, 10), basis }

  const block = deficitBlock(profile)
  if (block) return { calories: steady, basis: block }
  const floor = calorieFloor(profile.gender)
  // Rounded down, so that even the rounding cannot end above maintenance.
  if (floor >= maintenance) {
    return { calories: down(maintenance, 10), basis: 'floorAboveMaintenance' }
  }
  const lowered = maintenance - change
  return lowered < floor
    ? { calories: floor, basis: 'floor' }
    : { calories: up(lowered, 10), basis }
}

/** The same for every goal, so changing the goal does not move protein. */
function macrosFor(calories: number, { height, weight }: TargetProfile) {
  const { proteinPerKg, proteinMaxBmi, proteinMaxPercent, fatPercent } = TARGET_RULES
  const counted = Math.min(weight, proteinMaxBmi * (height / 100) ** 2)
  const most = (calories * proteinMaxPercent) / 100 / KCAL_PER_GRAM.protein
  const wanted = nearest(counted * proteinPerKg, 5)
  const protein = wanted > most ? down(most, 5) : wanted
  const fat = Math.round((calories * fatPercent) / 100 / KCAL_PER_GRAM.fat)
  // Carbs take what is left, so the three add up to the calories.
  const rest = calories - protein * KCAL_PER_GRAM.protein - fat * KCAL_PER_GRAM.fat
  return { protein, carbs: Math.round(rest / KCAL_PER_GRAM.carbs), fat }
}

/**
 * The suggested targets. Without a goal the calories are maintenance. `null` when
 * they would be less than can be saved at all: the formula says nothing useful
 * about someone with such details, so the page points to a doctor or dietitian.
 */
export function calculateDailyTargets(
  profile: TargetProfile,
  goal: Goal | null
): DailyTargets | null {
  const bmr = restingCalories(profile)
  // A whole number first: the steps below round from it.
  const maintenance = Math.round(bmr * ACTIVITY_MULTIPLIERS[profile.activityLevel])
  const { calories, basis } = caloriesFor(goal, maintenance, profile)
  if (calories < TYPED_CALORIES.min) return null
  return {
    calories,
    ...macrosFor(calories, profile),
    bmr: Math.round(bmr),
    maintenance,
    goal,
    basis,
  }
}

/** The goal to store: someone who is not offered a deficit keeps their weight instead. */
export function goalOnOffer(
  goal: Goal | null,
  profile: Pick<TargetProfile, 'age' | 'height' | 'weight'>
): Goal | null {
  return goal === 'lose' && deficitBlock(profile) ? 'maintain' : goal
}

export function sameTargets(a: TargetNumbers, b: TargetNumbers): boolean {
  return (
    a.calories === b.calories && a.protein === b.protein && a.carbs === b.carbs && a.fat === b.fat
  )
}

type Preferences = { [key: string]: Json | undefined }

function asObject(preferences: unknown): Preferences {
  return typeof preferences === 'object' && preferences !== null && !Array.isArray(preferences)
    ? (preferences as Preferences)
    : {}
}

/** The goal in `user_settings.preferences`; anything unusable counts as not chosen. */
export function goalFromPreferences(preferences: unknown): Goal | null {
  const { goal } = asObject(preferences)
  return GOALS.find((known) => known === goal) ?? null
}

/** Whether the stored targets were typed by hand. Unknown for ones from before the mark. */
export function hasCustomTargets(preferences: unknown): boolean {
  return asObject(preferences).customTargets === true
}

/** The units chosen; metric for everyone who never did. */
export function unitsFromPreferences(preferences: unknown): UnitChoice {
  const { bodyUnits, gymUnit } = asObject(preferences)
  return {
    body: BODY_UNITS.find((known) => known === bodyUnits) ?? METRIC.body,
    gym: GYM_UNITS.find((known) => known === gymUnit) ?? null,
  }
}

/** What is left out stays as it is. */
export interface UnitChange {
  bodyUnits?: BodyUnits
  gymUnit?: GymUnit
}

export interface PreferenceChange extends UnitChange {
  /** `null`: none. Left out: as it is. */
  goal?: Goal | null
  /** Whether the targets are typed by hand. Left out: as it is. */
  customTargets?: boolean
}

/** The preferences with these changes and every other key kept; `undefined` when nothing changes. */
export function changePreferences(
  preferences: unknown,
  change: PreferenceChange
): Json | undefined {
  const next = { ...asObject(preferences) }
  let changed = false
  if (change.goal !== undefined && change.goal !== goalFromPreferences(preferences)) {
    changed = true
    if (change.goal) next.goal = change.goal
    else delete next.goal
  }
  if (
    change.customTargets !== undefined &&
    change.customTargets !== hasCustomTargets(preferences)
  ) {
    changed = true
    if (change.customTargets) next.customTargets = true
    else delete next.customTargets
  }
  for (const key of ['bodyUnits', 'gymUnit'] as const) {
    if (change[key] !== undefined && change[key] !== next[key]) {
      changed = true
      next[key] = change[key]
    }
  }
  return changed ? next : undefined
}
