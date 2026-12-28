import type { StoredWorkout } from '@/lib/ai/coach/training-history'
import type { CoachDay, UserContextPayload } from '@/lib/ai/types'
import { addDays } from '@/lib/utils/date'

export const TODAY = '2026-12-22' // A Tuesday.

export const day = (date: string, values: Partial<CoachDay> = {}): CoachDay => ({
  date,
  foods: 0,
  calories: 0,
  protein: 0,
  carbs: 0,
  fat: 0,
  burned: 0,
  minutes: 0,
  workouts: [],
  ...values,
})

export const userContext = (values: Partial<UserContextPayload> = {}): UserContextPayload => ({
  failed: [],
  now: { date: TODAY, time: '18:05' },
  units: { body: 'metric', gym: null },
  goal: 'lose',
  profile: { age: 30, gender: 'male', height: 180, weight: 80, activityLevel: 'light' },
  targets: { calories: 2080, protein: 130, carbs: 260, fat: 58, custom: false },
  plan: null,
  today: day(TODAY),
  earlierDays: Array.from({ length: 6 }, (_, i) => day(addDays(TODAY, -1 - i))),
  logs: { dietLogs: [], workoutLogs: [] },
  ...values,
})

export const workout = (
  date: string,
  name: string,
  sets: [exercise: string, kg: number | null, reps: number | null][] = []
): StoredWorkout => ({
  date,
  logged_at: `${date}T18:00:00Z`,
  workout_name: name,
  duration_minutes: 50,
  workout_set_logs: sets.map(([exercise_name, weight_kg, reps], i) => ({
    exercise_name,
    set_number: i + 1,
    weight_kg,
    reps,
  })),
})
