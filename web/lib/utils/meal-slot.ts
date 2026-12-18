import { minutesOfDay } from '@/lib/utils/date'

export type MealSlot = 'breakfast' | 'lunch' | 'snack' | 'dinner' | 'lateNight'

/** Canonical render order. Late night sits at the bottom when populated. */
export const MEAL_ORDER: readonly MealSlot[] = [
  'breakfast',
  'lunch',
  'snack',
  'dinner',
  'lateNight',
] as const

/**
 * Bucket a logged-at instant into a meal slot by its wall-clock time in the
 * app's time zone (`APP_TIME_ZONE`, America/Chicago) — never the browser's or
 * server's clock. Boundaries are inclusive of the start, exclusive of the end:
 *   breakfast  04:00–10:30
 *   lunch      10:30–14:30
 *   snack      14:30–17:00
 *   dinner     17:00–21:30
 *   lateNight  21:30–04:00 (00:00–03:59 stays on the same calendar day)
 */
export function mealSlotOf(loggedAt: string | Date): MealSlot {
  const minutes = minutesOfDay(loggedAt)
  if (minutes >= 240 && minutes < 630) return 'breakfast'
  if (minutes >= 630 && minutes < 870) return 'lunch'
  if (minutes >= 870 && minutes < 1020) return 'snack'
  if (minutes >= 1020 && minutes < 1290) return 'dinner'
  return 'lateNight'
}

/**
 * Group meal logs into the canonical slots, sorting entries chronologically
 * within each slot without changing any stored timestamp or date.
 */
export function groupByMealSlot<T extends { logged_at: string }>(
  logs: readonly T[]
): Record<MealSlot, T[]> {
  const buckets: Record<MealSlot, T[]> = {
    breakfast: [],
    lunch: [],
    snack: [],
    dinner: [],
    lateNight: [],
  }
  for (const log of logs) {
    buckets[mealSlotOf(log.logged_at)].push(log)
  }
  for (const slot of MEAL_ORDER) {
    buckets[slot].sort(
      (a, b) => new Date(a.logged_at).getTime() - new Date(b.logged_at).getTime()
    )
  }
  return buckets
}
