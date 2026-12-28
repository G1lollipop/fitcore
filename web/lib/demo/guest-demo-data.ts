/**
 * Sample data for a guest ("Try the demo") account: a profile, a 7-day
 * training plan and three weeks of meals and workouts. Every workout has been
 * done three times with rising weights, so "last time", "Best yet" and the
 * strength lines have something to show from the first tap.
 *
 * Pure: the calendar day and clock are passed in, so the same inputs always
 * give the same rows. `seedGuestDemo` (lib/demo/seed-guest.ts) writes them.
 */

import { calculateDailyTargets, type Goal, type TargetNumbers, type TargetProfile } from '@/lib/metrics/daily-targets'
import { estimateSession } from '@/lib/metrics/workout-calories'
import type { PlanDay, PlanStructure } from '@/lib/plans/types'
import { asStoredMeal, type StoredMeal } from '@/lib/metrics/stored-meal'
import { addDays, weekdayIndex, zonedWallTime } from '@/lib/utils/date'

export interface DemoFood {
  date: string
  loggedAt: string
  food_name: string
  calories: number
  protein: number
  carbs: number
  fat: number
  /** As a photographed meal has: its page then has foods to leave out or correct. */
  meal?: StoredMeal
}

export interface DemoSet {
  exercise_name: string
  set_number: number
  weight_kg: number | null
  reps: number
}

export interface DemoWorkout {
  date: string
  loggedAt: string
  workout_name: string
  duration_minutes: number
  calories_burned: number
  sets: DemoSet[]
}

export interface GuestDemoData {
  profile: TargetProfile
  goal: Goal
  /** What the app itself suggests for this profile and goal. */
  targets: TargetNumbers
  plan: {
    name: string
    description: string
    goal: string
    experience_level: string
    frequency_per_week: number
    duration_weeks: number
    structure: PlanStructure
    startDate: string
  }
  foods: DemoFood[]
  workouts: DemoWorkout[]
}

type Meal = Omit<DemoFood, 'date' | 'loggedAt'> & { hour: number; minute: number }

/** Its foods, each with calories, protein, carbs and fat. They add up to the meal. */
const withFoods = (
  meal: Meal,
  ...foods: [name: string, amount: string, kcal: number, protein: number, carbs: number, fat: number][]
): Meal => ({
  ...meal,
  meal: asStoredMeal(
    meal.food_name,
    foods.map(([name, amount, calories, protein, carbs, fat]) => ({ name, amount, calories, protein, carbs, fat })),
    [],
    1
  ),
})

// Together about what the target asks for: a day's meals average close to it.
const BREAKFASTS: Meal[] = [
  {
    food_name: 'Greek yogurt with granola, berries and honey',
    calories: 560,
    protein: 32,
    carbs: 78,
    fat: 14,
    hour: 7,
    minute: 40,
  },
  withFoods(
    {
      food_name: 'Three eggs, whole-wheat toast and avocado',
      calories: 610,
      protein: 29,
      carbs: 45,
      fat: 34,
      hour: 8,
      minute: 5,
    },
    ['Eggs', '3 eggs', 235, 19, 2, 16],
    ['Whole-wheat toast', '2 slices', 215, 8, 34, 4],
    ['Avocado', '1/2 avocado', 160, 2, 9, 14]
  ),
  {
    food_name: 'Oatmeal with banana and peanut butter',
    calories: 620,
    protein: 22,
    carbs: 88,
    fat: 20,
    hour: 7,
    minute: 55,
  },
]

const LUNCHES: Meal[] = [
  {
    food_name: 'Grilled chicken rice bowl with vegetables',
    calories: 780,
    protein: 52,
    carbs: 92,
    fat: 22,
    hour: 12,
    minute: 30,
  },
  {
    food_name: 'Turkey and cheese sandwich with chips and an apple',
    calories: 720,
    protein: 38,
    carbs: 86,
    fat: 25,
    hour: 12,
    minute: 15,
  },
  {
    food_name: 'Beef burrito bowl with black beans',
    calories: 860,
    protein: 46,
    carbs: 98,
    fat: 31,
    hour: 13,
    minute: 0,
  },
  { food_name: 'Tuna salad wrap with fruit', calories: 690, protein: 42, carbs: 78, fat: 23, hour: 12, minute: 45 },
]

const SNACKS: Meal[] = [
  {
    food_name: 'Protein shake with milk and a banana',
    calories: 420,
    protein: 38,
    carbs: 48,
    fat: 8,
    hour: 16,
    minute: 10,
  },
  { food_name: 'Trail mix and an apple', calories: 460, protein: 11, carbs: 54, fat: 22, hour: 15, minute: 30 },
]

const DINNERS: Meal[] = [
  withFoods(
    {
      food_name: 'Salmon, roasted potatoes and broccoli',
      calories: 880,
      protein: 50,
      carbs: 84,
      fat: 38,
      hour: 19,
      minute: 0,
    },
    ['Salmon', '1 fillet', 410, 38, 0, 27],
    ['Roasted potatoes', '1 bowl', 400, 8, 72, 9],
    ['Broccoli', '1 cup', 70, 4, 12, 2]
  ),
  { food_name: 'Spaghetti bolognese', calories: 940, protein: 46, carbs: 122, fat: 30, hour: 19, minute: 20 },
  { food_name: 'Chicken stir-fry with rice', calories: 850, protein: 54, carbs: 108, fat: 22, hour: 18, minute: 45 },
  {
    food_name: 'Steak, sweet potato and green beans',
    calories: 900,
    protein: 60,
    carbs: 80,
    fat: 38,
    hour: 19,
    minute: 10,
  },
]

/** Every other day. */
const EVENING_SNACK: Meal = {
  food_name: 'Cottage cheese with honey and walnuts',
  calories: 290,
  protein: 26,
  carbs: 22,
  fat: 11,
  hour: 20,
  minute: 45,
}

interface Exercise {
  name: string
  sets: number
  reps: [min: number, max: number]
  /**
   * Working weight in kg (null = bodyweight): what the plan asks for now, then
   * what was lifted one, two and three weeks before.
   */
  weights: (number | null)[]
}

interface Session {
  name: string
  duration: number
  exercises: Exercise[]
}

const PUSH: Session = {
  name: 'Push',
  duration: 55,
  exercises: [
    { name: 'Bench Press', sets: 4, reps: [6, 8], weights: [70, 67.5, 65, 62.5] },
    { name: 'Overhead Press', sets: 3, reps: [8, 10], weights: [40, 37.5, 37.5, 35] },
    { name: 'Incline Dumbbell Press', sets: 3, reps: [10, 12], weights: [24, 22, 22, 20] },
    { name: 'Triceps Pushdown', sets: 3, reps: [12, 15], weights: [25, 22.5, 22.5, 20] },
  ],
}

const PULL: Session = {
  name: 'Pull',
  duration: 50,
  exercises: [
    { name: 'Pull-ups', sets: 4, reps: [6, 10], weights: [null, null, null] },
    { name: 'Barbell Row', sets: 4, reps: [8, 10], weights: [60, 57.5, 55] },
    { name: 'Lat Pulldown', sets: 3, reps: [10, 12], weights: [55, 55, 50] },
    { name: 'Dumbbell Curl', sets: 3, reps: [10, 12], weights: [14, 14, 12] },
  ],
}

const LEGS: Session = {
  name: 'Legs',
  duration: 60,
  exercises: [
    { name: 'Back Squat', sets: 4, reps: [5, 8], weights: [90, 87.5, 85] },
    { name: 'Romanian Deadlift', sets: 3, reps: [8, 10], weights: [80, 77.5, 75] },
    { name: 'Walking Lunges', sets: 3, reps: [10, 12], weights: [16, 16, 14] },
    { name: 'Calf Raises', sets: 3, reps: [12, 15], weights: [40, 40, 37.5] },
  ],
}

const UPPER: Session = {
  name: 'Upper',
  duration: 50,
  exercises: [
    { name: 'Incline Bench Press', sets: 3, reps: [8, 10], weights: [60, 57.5, 57.5] },
    { name: 'Seated Cable Row', sets: 3, reps: [10, 12], weights: [55, 52.5, 50] },
    { name: 'Lateral Raises', sets: 3, reps: [12, 15], weights: [8, 8, 7] },
    { name: 'Face Pulls', sets: 3, reps: [12, 15], weights: [20, 20, 17.5] },
  ],
}

const LOWER: Session = {
  name: 'Lower',
  duration: 55,
  exercises: [
    { name: 'Deadlift', sets: 3, reps: [5, 5], weights: [110, 107.5, 105] },
    { name: 'Leg Press', sets: 3, reps: [10, 12], weights: [140, 135, 130] },
    { name: 'Leg Curl', sets: 3, reps: [10, 12], weights: [35, 35, 32.5] },
    { name: 'Hanging Leg Raise', sets: 3, reps: [10, 14], weights: [null, null, null] },
  ],
}

const REST: PlanDay = { name: 'Rest', rest_day: true, exercises: [] }

const planDay = ({ name, exercises }: Session): PlanDay => ({
  name,
  rest_day: false,
  exercises: exercises.map(({ name, sets, reps: [reps_min, reps_max], weights }) => ({
    name,
    sets,
    reps_min,
    reps_max,
    weight: weights[0],
  })),
})

/**
 * The sets of one exercise that many weeks ago. Later sets get harder, and a
 * weight that was kept for another week was first lifted for a rep less.
 */
function setsOf({ name, sets, reps: [min, max], weights }: Exercise, weeksAgo: number): DemoSet[] {
  const weight = weights[weeksAgo]
  const heldFor = weights.slice(0, weeksAgo).filter((later) => later === weight).length
  return Array.from({ length: sets }, (_, s) => ({
    exercise_name: name,
    set_number: s + 1,
    weight_kg: weight,
    reps: Math.max(min, max - heldFor - Math.floor(s / 2)),
  }))
}

/**
 * The plan's week, laid out starting from today: today is always a Push day,
 * so a visitor on any weekday sees a workout to start on the Today tab.
 */
const ROTATION: (Session | null)[] = [PUSH, PULL, LEGS, null, UPPER, LOWER, null]

/** Days of history before today: each workout three times, today's a week ago. */
const HISTORY_DAYS = 21

/** Minutes a workout took longer or shorter than usual, by how many weeks ago it was. */
const DURATION_SHIFT = [0, 3, -2, 4]

const PROFILE: TargetProfile = {
  gender: 'male',
  age: 28,
  height: 178,
  weight: 75,
  activityLevel: 'moderate',
}
/** What the plan is for, and what the meals above add up to. */
const GOAL: Goal = 'gain'

/**
 * Builds the sample data for a guest whose calendar day is `today`
 * (`YYYY-MM-DD`, app time zone) at `nowMinutes` past midnight.
 */
export function buildGuestDemoData(today: string, nowMinutes: number): GuestDemoData {
  const todayIndex = weekdayIndex(today)
  const days: PlanDay[] = Array.from({ length: 7 }, () => REST)
  ROTATION.forEach((session, k) => {
    days[(todayIndex + k) % 7] = session ? planDay(session) : REST
  })

  const foods: DemoFood[] = []
  const workouts: DemoWorkout[] = []

  const addMeal = (date: string, meal: Meal) => {
    const { hour, minute, ...rest } = meal
    foods.push({ ...rest, date, loggedAt: zonedWallTime(date, hour, minute).toISOString() })
  }

  for (let back = HISTORY_DAYS; back >= 1; back--) {
    const date = addDays(today, -back)

    addMeal(date, BREAKFASTS[back % BREAKFASTS.length])
    addMeal(date, LUNCHES[back % LUNCHES.length])
    addMeal(date, SNACKS[Math.floor(back / 2) % SNACKS.length])
    addMeal(date, DINNERS[back % DINNERS.length])
    if (back % 2 === 0) addMeal(date, EVENING_SNACK)

    const session = ROTATION[(HISTORY_DAYS - back) % 7]
    if (session) {
      const weeksAgo = Math.floor(back / 7)
      const sets = session.exercises.flatMap((exercise) => setsOf(exercise, weeksAgo))
      const { durationMinutes, caloriesBurned } = estimateSession({
        elapsedMinutes: session.duration + DURATION_SHIFT[weeksAgo],
        setCount: sets.length,
        weightKg: PROFILE.weight,
      })
      workouts.push({
        date,
        loggedAt: zonedWallTime(date, 18, 0).toISOString(),
        workout_name: session.name,
        duration_minutes: durationMinutes,
        calories_burned: caloriesBurned,
        sets,
      })
    }
  }

  // Today: breakfast once it would have happened, so Quick Log has a day to add to.
  if (nowMinutes >= 9 * 60) addMeal(today, BREAKFASTS[0])

  return {
    profile: PROFILE,
    goal: GOAL,
    targets: calculateDailyTargets(PROFILE, GOAL)!,
    plan: {
      name: 'Push / Pull / Legs + Upper / Lower',
      description: 'A 5-day strength split with two rest days (sample plan).',
      goal: 'muscle_gain',
      experience_level: 'intermediate',
      frequency_per_week: 5,
      duration_weeks: 8,
      structure: { days },
      startDate: addDays(today, -HISTORY_DAYS),
    },
    foods,
    workouts,
  }
}
