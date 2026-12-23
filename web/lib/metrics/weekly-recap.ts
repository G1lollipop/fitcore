/** Last week in one sentence, worked out from the log by fixed rules. No AI. */

import type { Dictionary } from '@/lib/i18n'
import { buildStrength, shownAmount, STRENGTH_DAYS, type StrengthLine } from '@/lib/metrics/strength'
import type { StoredWorkout } from '@/lib/metrics/training-history'
import { isHeavier, type GymUnit } from '@/lib/units'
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
  /** Without entries that week: whether there are any from before it. */
  hasEarlier: boolean
}

/** The last full week, Monday to Sunday: this one is still going. */
export function lastWeekOf(today: string): { start: string; end: string } {
  const start = addDays(today, -weekdayIndex(today) - 7)
  return { start, end: addDays(start, 6) }
}

/**
 * The exercise that improved most that week: its best against the best of every
 * earlier day in `lines`, so a return from a light day is not called progress.
 * A weight goes before reps, and one that only differs by its rounding to lb is no gain. A week without a gain has none; a drop is never named.
 */
function biggestGain(lines: StrengthLine[], start: string): StrengthGain | null {
  const gains = lines.flatMap(({ name, unit, points }) => {
    const best = (some: typeof points) => Math.max(0, ...some.map((point) => point.value))
    const from = best(points.filter((point) => point.date < start))
    const to = best(points.filter((point) => point.date >= start))
    const more = unit === 'kg' ? isHeavier(to, from) : to > from
    return from > 0 && more ? [{ name, unit, from, to }] : []
  })
  gains.sort(
    (a, b) => Number(a.unit === 'reps') - Number(b.unit === 'reps') || b.to / b.from - a.to / a.from
  )
  return gains[0] ?? null
}

export function buildRecap(
  today: string,
  /** The date of every food entry; other weeks are ignored. */
  foodDates: string[],
  /** The workouts of the last {@link STRENGTH_DAYS} days. */
  workouts: StoredWorkout[],
  /** Whether there is any entry from before that week. Only asked for a week without entries. */
  hasEarlier: boolean
): WeeklyRecap {
  const { start, end } = lastWeekOf(today)
  const inWeek = (date: string) => date >= start && date <= end
  const trained = workouts.filter(({ date }) => inWeek(date))
  // The read reaches less far back each day. Compare only with what it still holds
  // on Sunday, and leave out this week, so the sentence stays the same all week.
  const from = addDays(start, 14 - STRENGTH_DAYS)
  const compared = workouts.filter(({ date }) => date >= from && date <= end)
  return {
    start,
    end,
    loggedDays: new Set([...foodDates, ...trained.map(({ date }) => date)].filter(inWeek)).size,
    workouts: trained.length,
    gain: biggestGain(buildStrength(compared), start),
    hasEarlier,
  }
}

/** Last week in one plain sentence. */
export function recapText(
  t: Dictionary,
  { loggedDays, workouts, gain, hasEarlier }: WeeklyRecap,
  gym: GymUnit
): string {
  if (loggedDays === 0) return hasEarlier ? t.progress.recapSkipped : t.progress.recapFirst
  if (loggedDays === 1) return t.progress.recapLittle
  const [from] = gain ? shownAmount(gain.from, gain.unit, gym) : [0]
  const [to, unit] = gain ? shownAmount(gain.to, gain.unit, gym) : [0, gym]
  // The unit stays on the line of its number.
  // A gain too small to see in this unit would read "from 132.5 to 132.5 lb".
  const change = from !== to && t.progress.change(from, t.progress.amount(to, unit).replace(' ', '\u00a0'))
  return [t.progress.recap(loggedDays, workouts), change && t.progress.recapGain(gain!.name, change)]
    .filter(Boolean)
    .join(' ')
}
