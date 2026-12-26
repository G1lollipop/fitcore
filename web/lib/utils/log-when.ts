import { ActionError } from '@/lib/errors'
import { getTodayDate, isDateStr, zonedWallTime } from './date'

/** A day and a clock time the user chose for an entry, in the app time zone. */
export interface LogWhen {
  /** `YYYY-MM-DD` */
  date: string
  /** `HH:MM`, 24 hours, as `<input type="time">` gives it. */
  time: string
  /**
   * Milliseconds into that minute, for an entry that keeps its place among others of the
   * same time, such as the foods of one sentence.
   */
  within?: number
}

const MINUTE_MS = 60_000

/** Where in its minute an entry is; see `within`. */
export const withinMinute = (loggedAt: string) => Date.parse(loggedAt) % MINUTE_MS

/** The items of one sentence are a millisecond apart, so that every list keeps their order. */
export const itemLoggedAt = (loggedAt: string, index: number) =>
  new Date(Date.parse(loggedAt) + index).toISOString()

/** Giving a stored entry another day or time. `from` is the day it was shown on. */
export interface LogMove extends LogWhen {
  from: string
}

/** The time offered for an earlier day until the user picks one. */
export const EARLIER_DAY_TIME = '12:00'

/** Long before the app existed; a half-typed year ("0202") is before it too. */
const FIRST_DAY = '2000-01-01'

export type ResolvedWhen =
  | { ok: true; date: string; loggedAt: string }
  | { ok: false; error: 'LOG_TIME_INVALID' | 'LOG_TIME_FUTURE' }

/**
 * The `date` and `logged_at` to store for a chosen day and time. Forms and server
 * actions share it, so the page shows what is stored. Unlike `resolveLogTimestamp`
 * it never falls back to today: a day or time that is not real, or still to come,
 * is an error.
 */
export function resolveLogWhen({ date, time, within = 0 }: LogWhen): ResolvedWhen {
  const clock = typeof time === 'string' ? /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time) : null
  const inMinute = Number.isInteger(within) && within >= 0 && within < MINUTE_MS
  if (!clock || !inMinute || !isDateStr(date) || date < FIRST_DAY) {
    return { ok: false, error: ActionError.LOG_TIME_INVALID }
  }
  const instant = zonedWallTime(date, Number(clock[1]), Number(clock[2]))
  if (date > getTodayDate() || instant.getTime() > Date.now()) {
    return { ok: false, error: ActionError.LOG_TIME_FUTURE }
  }
  return { ok: true, date, loggedAt: new Date(instant.getTime() + within).toISOString() }
}
