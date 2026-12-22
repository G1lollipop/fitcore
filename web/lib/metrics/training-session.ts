import type { WorkoutLogItem } from '@/app/actions/types'

/**
 * Whether a workout was trained in the app, so that it has sets of its own.
 * Workouts saved before sessions had a revision are known by their plan.
 */
export const isTrainingSession = (log: Pick<WorkoutLogItem, 'plan_id' | 'session_revision'>) =>
  (log.session_revision ?? null) !== null || (log.plan_id ?? null) !== null
