import type { DietLogItem } from '@/app/actions/types'
import { minutesOfDay } from '@/lib/utils/date'

/** How many foods Today offers. */
const MAX_FOODS = 5
/** Fewer entries than this on earlier days are not a habit yet. */
const MIN_ENTRIES = 3
/** Eaten within this many minutes of the clock counts as "near this hour". */
const NEAR_MINUTES = 120
const DAY_MINUTES = 24 * 60
const NOON = 12 * 60

export type FrequentFood = Pick<
  DietLogItem,
  'food_name' | 'calories' | 'protein' | 'carbs' | 'fat'
> & {
  /** The same for every spelling that counts as this food. */
  key: string
}

/** Case, spacing and full-width letters do not make a different food. */
const foodKey = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * Whether an entry was eaten around this time of day, also across midnight. An
 * entry added for an earlier day is stored at exactly noon (`resolveLogTimestamp`),
 * which says nothing about when it was eaten.
 */
function isNear(loggedAt: string, nowMinutes: number): boolean {
  const minutes = minutesOfDay(loggedAt)
  if (minutes === NOON && Date.parse(loggedAt) % 60_000 === 0) return false
  const apart = Math.abs(minutes - nowMinutes)
  return Math.min(apart, DAY_MINUTES - apart) <= NEAR_MINUTES
}

/**
 * The user's own foods, for logging again with one tap: the ones eaten most often
 * around `nowMinutes` on the days before `today`, then the ones logged most often
 * at any time, and of equals the one eaten last.
 *
 * Today's entries do not count, so logging never moves a food under the user's
 * finger. They do supply values: a food's name, calories and macros are those
 * of its most recent entry, so a correction made today is used at once.
 */
export function frequentFoods(
  days: Record<string, { dietLogs: DietLogItem[] }>,
  today: string,
  /** Minutes past midnight in the app time zone. */
  nowMinutes: number
): FrequentFood[] {
  const foods = new Map<
    string,
    { near: number; count: number; lastEaten: number; latest: DietLogItem }
  >()
  let entries = 0

  for (const date of Object.keys(days).sort()) {
    for (const log of days[date]!.dietLogs) {
      const key = foodKey(log.food_name)
      if (log.pending || !key) continue
      const at = Date.parse(log.logged_at)
      const food = foods.get(key) ?? { near: 0, count: 0, lastEaten: 0, latest: log }
      if (at >= Date.parse(food.latest.logged_at)) food.latest = log
      if (date < today) {
        entries += 1
        food.count += 1
        if (isNear(log.logged_at, nowMinutes)) food.near += 1
        food.lastEaten = Math.max(food.lastEaten, at)
      }
      foods.set(key, food)
    }
  }
  if (entries < MIN_ENTRIES) return []

  return [...foods]
    .filter(([, food]) => food.count > 0)
    .sort(([, a], [, b]) => b.near - a.near || b.count - a.count || b.lastEaten - a.lastEaten)
    .slice(0, MAX_FOODS)
    .map(([key, { latest }]) => ({
      key,
      food_name: latest.food_name.trim(),
      calories: latest.calories,
      protein: latest.protein,
      carbs: latest.carbs,
      fat: latest.fat,
    }))
}
