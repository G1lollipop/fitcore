/**
 * Sample data for a guest ("Try the demo") account: a profile, a 7-day
 * training plan and a week of meals and workouts, so a visitor sees the Today
 * and Record tabs as a regular user would after a week instead of empty cards.
 *
 * Pure: the calendar day and clock are passed in, so the same inputs always
 * give the same rows. `seedGuestDemo` (lib/demo/seed-guest.ts) writes them.
 */

import type { PlanDay, PlanStructure } from '@/lib/plans/types'
import { addDays, weekdayIndex, zonedWallTime } from '@/lib/utils/date'

export interface DemoFood {
  date: string
  loggedAt: string
  food_name: string
  calories: number
  protein: number
  carbs: number
  fat: number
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
  settings: {
    gender: 'male'
    age: number
    height: number
    weight: number
    activity_level: 'moderate'
    target_calories: number
    target_protein: number
    target_carbs: number
    target_fat: number
  }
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
  /** Every date that has rows, for refreshing the daily totals. */
  dates: string[]
}

type Meal = Omit<DemoFood, 'date' | 'loggedAt'> & { hour: number; minute: number }

const BREAKFASTS: Meal[] = [
  { food_name: 'Greek yogurt with berries and granola', calories: 380, protein: 24, carbs: 52, fat: 9, hour: 7, minute: 40 },
  { food_name: 'Two eggs, whole-wheat toast and an avocado half', calories: 450, protein: 21, carbs: 32, fat: 26, hour: 8, minute: 5 },
  { food_name: 'Oatmeal with banana and peanut butter', calories: 470, protein: 15, carbs: 70, fat: 15, hour: 7, minute: 55 },
]

const LUNCHES: Meal[] = [
  { food_name: 'Grilled chicken rice bowl with vegetables', calories: 640, protein: 48, carbs: 78, fat: 14, hour: 12, minute: 30 },
  { food_name: 'Turkey and cheese sandwich with an apple', calories: 560, protein: 34, carbs: 64, fat: 18, hour: 12, minute: 15 },
  { food_name: 'Beef burrito bowl with black beans', calories: 720, protein: 42, carbs: 82, fat: 22, hour: 13, minute: 0 },
  { food_name: 'Tuna salad wrap and a side salad', calories: 520, protein: 38, carbs: 46, fat: 19, hour: 12, minute: 45 },
]

const SNACKS: Meal[] = [
  { food_name: 'Protein shake with milk', calories: 260, protein: 32, carbs: 16, fat: 6, hour: 16, minute: 10 },
  { food_name: 'Apple and a handful of almonds', calories: 240, protein: 6, carbs: 26, fat: 14, hour: 15, minute: 30 },
]

const DINNERS: Meal[] = [
  { food_name: 'Salmon, roasted potatoes and broccoli', calories: 690, protein: 44, carbs: 58, fat: 28, hour: 19, minute: 0 },
  { food_name: 'Spaghetti bolognese', calories: 760, protein: 38, carbs: 92, fat: 24, hour: 19, minute: 20 },
  { food_name: 'Chicken stir-fry with rice', calories: 650, protein: 46, carbs: 74, fat: 16, hour: 18, minute: 45 },
  { food_name: 'Steak, sweet potato and green beans', calories: 720, protein: 52, carbs: 54, fat: 30, hour: 19, minute: 10 },
]

interface Session {
  day: PlanDay
  duration: number
  calories: number
  /** Working weight per exercise in kg (null = bodyweight). */
  weights: (number | null)[]
}

const PUSH: Session = {
  day: {
    name: 'Push',
    rest_day: false,
    exercises: [
      { name: 'Bench Press', sets: 4, reps_min: 6, reps_max: 8, weight: 70 },
      { name: 'Overhead Press', sets: 3, reps_min: 8, reps_max: 10, weight: 40 },
      { name: 'Incline Dumbbell Press', sets: 3, reps_min: 10, reps_max: 12, weight: 24 },
      { name: 'Triceps Pushdown', sets: 3, reps_min: 12, reps_max: 15, weight: 25 },
    ],
  },
  duration: 55,
  calories: 320,
  weights: [70, 40, 24, 25],
}

const PULL: Session = {
  day: {
    name: 'Pull',
    rest_day: false,
    exercises: [
      { name: 'Pull-ups', sets: 4, reps_min: 6, reps_max: 10, weight: null },
      { name: 'Barbell Row', sets: 4, reps_min: 8, reps_max: 10, weight: 60 },
      { name: 'Lat Pulldown', sets: 3, reps_min: 10, reps_max: 12, weight: 55 },
      { name: 'Dumbbell Curl', sets: 3, reps_min: 10, reps_max: 12, weight: 14 },
    ],
  },
  duration: 50,
  calories: 300,
  weights: [null, 60, 55, 14],
}

const LEGS: Session = {
  day: {
    name: 'Legs',
    rest_day: false,
    exercises: [
      { name: 'Back Squat', sets: 4, reps_min: 5, reps_max: 8, weight: 90 },
      { name: 'Romanian Deadlift', sets: 3, reps_min: 8, reps_max: 10, weight: 80 },
      { name: 'Walking Lunges', sets: 3, reps_min: 10, reps_max: 12, weight: 16 },
      { name: 'Calf Raises', sets: 3, reps_min: 12, reps_max: 15, weight: 40 },
    ],
  },
  duration: 60,
  calories: 380,
  weights: [90, 80, 16, 40],
}

const UPPER: Session = {
  day: {
    name: 'Upper',
    rest_day: false,
    exercises: [
      { name: 'Incline Bench Press', sets: 3, reps_min: 8, reps_max: 10, weight: 60 },
      { name: 'Seated Cable Row', sets: 3, reps_min: 10, reps_max: 12, weight: 55 },
      { name: 'Lateral Raises', sets: 3, reps_min: 12, reps_max: 15, weight: 8 },
      { name: 'Face Pulls', sets: 3, reps_min: 12, reps_max: 15, weight: 20 },
    ],
  },
  duration: 50,
  calories: 290,
  weights: [60, 55, 8, 20],
}

const LOWER: Session = {
  day: {
    name: 'Lower',
    rest_day: false,
    exercises: [
      { name: 'Deadlift', sets: 3, reps_min: 5, reps_max: 5, weight: 110 },
      { name: 'Leg Press', sets: 3, reps_min: 10, reps_max: 12, weight: 140 },
      { name: 'Leg Curl', sets: 3, reps_min: 10, reps_max: 12, weight: 35 },
      { name: 'Plank', sets: 3, reps_min: 1, reps_max: 1, weight: null },
    ],
  },
  duration: 55,
  calories: 360,
  weights: [110, 140, 35, null],
}

const REST: PlanDay = { name: 'Rest', rest_day: true, exercises: [] }

/**
 * The plan's week, laid out starting from today: today is always a Push day,
 * so a visitor on any weekday sees a workout to start on the Today tab.
 */
const ROTATION: (Session | null)[] = [PUSH, PULL, LEGS, null, UPPER, LOWER, null]

/** Days of history before today. */
const HISTORY_DAYS = 6

/**
 * Builds the sample data for a guest whose calendar day is `today`
 * (`YYYY-MM-DD`, app time zone) at `nowMinutes` past midnight.
 */
export function buildGuestDemoData(today: string, nowMinutes: number): GuestDemoData {
  const todayIndex = weekdayIndex(today)
  const days: PlanDay[] = Array.from({ length: 7 }, () => REST)
  ROTATION.forEach((session, k) => {
    days[(todayIndex + k) % 7] = session ? session.day : REST
  })

  const foods: DemoFood[] = []
  const workouts: DemoWorkout[] = []
  const dates: string[] = []

  const addMeal = (date: string, meal: Meal) => {
    const { hour, minute, ...rest } = meal
    foods.push({ ...rest, date, loggedAt: zonedWallTime(date, hour, minute).toISOString() })
  }

  for (let back = HISTORY_DAYS; back >= 1; back--) {
    const date = addDays(today, -back)
    const k = (((-back) % 7) + 7) % 7
    dates.push(date)

    addMeal(date, BREAKFASTS[back % BREAKFASTS.length])
    addMeal(date, LUNCHES[back % LUNCHES.length])
    if (back % 2 === 0) addMeal(date, SNACKS[(back / 2) % SNACKS.length])
    addMeal(date, DINNERS[back % DINNERS.length])

    const session = ROTATION[k]
    if (session) {
      const sets: DemoSet[] = session.day.exercises.flatMap((ex, i) =>
        Array.from({ length: ex.sets ?? 3 }, (_, s) => ({
          exercise_name: ex.name,
          set_number: s + 1,
          weight_kg: session.weights[i],
          reps: ex.reps_max ?? 10,
        }))
      )
      workouts.push({
        date,
        loggedAt: zonedWallTime(date, 18, 0).toISOString(),
        workout_name: session.day.name,
        duration_minutes: session.duration,
        calories_burned: session.calories,
        sets,
      })
    }
  }

  // Today: breakfast once it would have happened, so Quick Log has a day to add to.
  if (nowMinutes >= 9 * 60) {
    addMeal(today, BREAKFASTS[0])
    dates.push(today)
  }

  return {
    settings: {
      gender: 'male',
      age: 28,
      height: 178,
      weight: 75,
      activity_level: 'moderate',
      target_calories: 2680,
      target_protein: 168,
      target_carbs: 335,
      target_fat: 74,
    },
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
    dates,
  }
}
