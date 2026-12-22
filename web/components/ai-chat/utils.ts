import { clockLabel } from '@/lib/metrics/day-line'
import { formatCalendarDate, getTodayDate, minutesOfDay, toLocalDateStr } from '@/lib/utils/date'

/** Current wall-clock in the app time zone, written like every other time in the app. */
export function nowLabel(): string {
  return clockLabel(minutesOfDay(new Date()))
}

/** Quick http(s)-URL test used to decide whether to render a citation source as a link. */
export function isHttpUrl(s: string): boolean {
  return /^https?:\/\//i.test(s.trim())
}

/**
 * When a conversation was last used, on the app's calendar and clock:
 * `Dec 18, 2:30 pm`, with the year once it is not this one.
 */
export function conversationTimeLabel(lastAt: string, locale: string): string {
  const instant = new Date(lastAt)
  if (Number.isNaN(instant.getTime())) return ''
  const date = toLocalDateStr(instant)
  const day = formatCalendarDate(date, locale, {
    month: 'short',
    day: 'numeric',
    ...(date.slice(0, 4) === getTodayDate().slice(0, 4) ? {} : { year: 'numeric' }),
  })
  return `${day}, ${clockLabel(minutesOfDay(instant))}`
}
