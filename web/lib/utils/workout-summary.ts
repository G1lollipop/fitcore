import type { WorkoutLogItem } from '@/app/actions/types'

/** "20 min · 220 kcal · 3 sets", leaving out the parts that are not set. */
export function workoutSummary(log: Pick<WorkoutLogItem, 'duration_minutes' | 'calories_burned' | 'sets'>): string {
  const parts: string[] = []
  if (log.duration_minutes) parts.push(`${log.duration_minutes} min`)
  if (log.calories_burned) parts.push(`${log.calories_burned} kcal`)
  if (log.sets) parts.push(`${log.sets} ${log.sets === 1 ? 'set' : 'sets'}`)
  return parts.join(' · ')
}
