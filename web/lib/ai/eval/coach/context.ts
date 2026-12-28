import type { StoredWorkout } from '@/lib/ai/coach/training-history'
import type { CoachDay, UserContextPart, UserContextPayload } from '@/lib/ai/types'
import { normalizePlanStructure } from '@/lib/plans/types'
import { addDays } from '@/lib/utils/date'
import type { UserContextFixture } from './schema'

/** Fixtures hold no clock, so every case is asked at the same time of day. */
const FIXTURE_TIME = '20:00'
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

/** The coach's `UserContextPayload` of a fixture, without a database. */
export function fixtureToUserContext(fixture: UserContextFixture): UserContextPayload {
  const { current_date: date, profile, preferences, targets, today, plan, logs } = fixture
  const week = new Map((fixture.last_7_days ?? []).map((day) => [day.date, day]))
  const earlier = (day: string): CoachDay => {
    const stored = week.get(day)
    return {
      date: day,
      foods: stored?.calories ? 1 : 0,
      calories: stored?.calories ?? 0,
      protein: stored?.protein ?? 0,
      carbs: stored?.carbs ?? 0,
      fat: stored?.fat ?? 0,
      burned: stored?.calories_burned ?? 0,
      minutes: stored?.workout_minutes ?? 0,
      workouts: statedWorkouts(fixture)
        .filter((workout) => workout.date === day)
        .map((workout) => workout.workout_name),
    }
  }
  return {
    // Totals are added up from the entries now, so there is no separate read of them.
    failed: [
      ...new Set(
        fixture.failed.flatMap((part): UserContextPart[] =>
          part === 'today'
            ? ['meals', 'workouts']
            : part === 'settings'
              ? ['settings', 'plan']
              : [part]
        )
      ),
    ],
    now: { date, time: FIXTURE_TIME },
    units: { body: preferences.bodyUnits, gym: preferences.gymUnit },
    goal: preferences.goal ?? profile.goal ?? null,
    profile: {
      age: profile.age,
      gender: profile.gender,
      height: profile.height,
      weight: profile.weight,
      activityLevel: profile.activityLevel,
    },
    targets: { ...targets, custom: preferences.customTargets ?? false },
    plan: plan.structured
      ? {
          name: plan.structured.name,
          structure: normalizePlanStructure({
            days: WEEKDAYS.map((weekday) => {
              const day = plan.structured!.days.find((d) => d.day === weekday)
              return {
                name: day?.name ?? 'Rest',
                rest_day: !day || day.is_rest_day,
                exercises: (day?.exercises ?? []).map(({ name, sets, reps, weight_kg }) => {
                  const [min, max = min] = reps.split('-').map(Number)
                  return { name, sets, reps_min: min, reps_max: max, weight: weight_kg }
                }),
              }
            }),
          }),
        }
      : plan.currentWorkoutPlan
        ? // Named only: its days are unknown, not a week of rest and not "no plan".
          { name: plan.currentWorkoutPlan, structure: null }
        : null,
    today: {
      date,
      foods: logs.dietLogs.length || (today.calories ? 1 : 0),
      calories: today.calories ?? 0,
      protein: today.protein ?? 0,
      carbs: today.carbs ?? 0,
      fat: today.fat ?? 0,
      burned: today.caloriesBurned ?? 0,
      minutes: today.workoutDuration ?? 0,
      workouts: logs.workoutLogs.map((log) => log.workout_name),
    },
    earlierDays: [1, 2, 3, 4, 5, 6].map((back) => earlier(addDays(date, -back))),
    logs: { dietLogs: logs.dietLogs, workoutLogs: logs.workoutLogs },
  }
}

/** Every workout a case mentions, newest first: sessions, records, its week and today's log. */
function statedWorkouts(fixture: UserContextFixture): StoredWorkout[] {
  const sessions = [...(fixture.training_history ?? [])]
  for (const { exercise, date, weight_kg, reps, sets } of fixture.training_pr_history ?? []) {
    if (sessions.some((session) => session.date === date && session.exercise === exercise)) continue
    sessions.push({
      date,
      exercise,
      sets: Array.from({ length: sets }, () => ({ weight_kg, reps })),
    })
  }
  const withSets = sessions.map(({ date, exercise, sets }) => ({
    date,
    logged_at: `${date}T18:00:00Z`,
    workout_name: exercise,
    duration_minutes: null,
    workout_set_logs: sets.map((set, i) => ({
      exercise_name: exercise,
      set_number: i + 1,
      ...set,
    })),
  }))
  const inWeek = (fixture.last_7_days ?? [])
    .filter(({ date }) => date !== fixture.current_date)
    .flatMap(({ date, workout_minutes: minutes, workouts }) =>
      // Some weeks give only the minutes of a day.
      (workouts ?? (minutes > 0 ? ['Workout'] : [])).map((name, _, all) => ({
        date,
        logged_at: `${date}T18:00:00Z`,
        workout_name: name,
        duration_minutes: all.length === 1 ? minutes : null,
        workout_set_logs: [],
      }))
    )
  const today = fixture.logs.workoutLogs.map((log) => ({
    date: fixture.current_date,
    logged_at: log.logged_at,
    workout_name: log.workout_name,
    duration_minutes: log.duration_minutes,
    workout_set_logs: [],
  }))
  return [...today, ...withSets, ...inWeek].sort((a, b) => b.date.localeCompare(a.date))
}

/**
 * What `readWorkouts` answers for a case. `null`, unknown, when the case says that
 * workouts could not be read, and when it mentions none: that is not the same as
 * a user who never trained.
 */
export function fixtureToWorkouts(fixture: UserContextFixture): StoredWorkout[] | null {
  if (fixture.failed.some((part) => part === 'today' || part === 'workouts')) return null
  const workouts = statedWorkouts(fixture)
  return workouts.length > 0 ? workouts : null
}
