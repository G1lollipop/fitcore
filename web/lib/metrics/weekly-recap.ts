/** Last week in one sentence, worked out from the log by fixed rules. No AI. */

import type { Dictionary } from '@/lib/i18n'
import type { StrengthLine } from '@/lib/metrics/strength'
import { addDays, weekdayIndex } from '@/lib/utils/date'

export interface StrengthGain {
  name: string
  unit: StrengthLine['unit']
  from: number
  to: number
}

export interface WeeklyRecap {
  /** Monday and Sunday of the week it is about. */
  start: string
  end: string
  /** Days with any entry, food or workout. */
  loggedDays: number
  workouts: number
  gain: StrengthGain | null
}

/** The last full week, Monday to Sunday: this one is still going. */
export function lastWeekOf(today: string): { start: string; end: string } {
  const start = addDays(today, -weekdayIndex(today) - 7)
  return { start, end: addDays(start, 6) }
}

/**
 * The exercise that improved most that week: its best against the best of every
 * earlier day in `lines`, so a return from a light day is not called progress.
 * A weight goes before reps. A week without a gain has none; a drop is never named.
 */
function biggestGain(lines: StrengthLine[], start: string, end: string): StrengthGain | null {
  const gains = lines.flatMap(({ name, unit, points }) => {
    const best = (some: typeof points) => Math.max(0, ...some.map((point) => point.value))
    const from = best(points.filter((point) => point.date < start))
    const to = best(points.filter((point) => point.date >= start && point.date <= end))
    return from > 0 && to > from ? [{ name, unit, from, to }] : []
  })
  gains.sort(
    (a, b) => Number(a.unit === 'reps') - Number(b.unit === 'reps') || b.to / b.from - a.to / a.from
  )
  return gains[0] ?? null
}

export function buildRecap(
  today: string,
  /** The date of every food entry and of every workout; other weeks are ignored. */
  foodDates: string[],
  workoutDates: string[],
  lines: StrengthLine[]
): WeeklyRecap {
  const { start, end } = lastWeekOf(today)
  const inWeek = (date: string) => date >= start && date <= end
  const workouts = workoutDates.filter(inWeek)
  return {
    start,
    end,
    loggedDays: new Set([...foodDates.filter(inWeek), ...workouts]).size,
    workouts: workouts.length,
    gain: biggestGain(lines, start, end),
  }
}

/** Last week in one plain sentence. */
export function recapText(t: Dictionary, { loggedDays, workouts, gain }: WeeklyRecap): string {
  if (loggedDays === 0) return t.progress.recapEmpty
  if (loggedDays === 1) return t.progress.recapLittle
  const change = gain && t.progress.change(gain.from, t.progress.amount(gain.to, gain.unit))
  return [t.progress.recap(loggedDays, workouts), change && t.progress.recapGain(gain!.name, change)]
    .filter(Boolean)
    .join(' ')
}
