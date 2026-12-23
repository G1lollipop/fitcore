import type { UserContextPayload } from '@/lib/ai/types'
import type { UserContextFixture } from './schema'

/**
 * Deterministic conversion from synthetic fixture `user_context` to FitCore's
 * real `UserContextPayload`. Note: the current production `UserContextPayload`
 * omits `goal`, `preferences`, `last_7_days`, `plan.structured`,
 * `training_history`, and `training_pr_history`; this mirrors exactly what the
 * current coach receives unless future versions extend `UserContextPayload`.
 */
export function fixtureToUserContext(fixture: UserContextFixture): UserContextPayload {
  return {
    failed: [...fixture.failed],
    profile: {
      age: fixture.profile.age ?? null,
      gender: fixture.profile.gender ?? null,
      height: fixture.profile.height ?? null,
      weight: fixture.profile.weight ?? null,
      activityLevel: fixture.profile.activityLevel ?? null,
    },
    targets: {
      calories: fixture.targets.calories ?? null,
      protein: fixture.targets.protein ?? null,
      carbs: fixture.targets.carbs ?? null,
      fat: fixture.targets.fat ?? null,
    },
    today: {
      calories: fixture.today.calories ?? null,
      protein: fixture.today.protein ?? null,
      carbs: fixture.today.carbs ?? null,
      fat: fixture.today.fat ?? null,
      caloriesBurned: fixture.today.caloriesBurned ?? null,
      workoutDuration: fixture.today.workoutDuration ?? null,
    },
    plan: {
      currentWorkoutPlan: fixture.plan.currentWorkoutPlan ?? null,
      currentPlanId: fixture.plan.currentPlanId ?? null,
    },
    logs: {
      dietLogs: fixture.logs.dietLogs.map((d) => ({ ...d })),
      workoutLogs: fixture.logs.workoutLogs.map((w) => ({ ...w })),
    },
  }
}
