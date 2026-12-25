/**
 * The one time zone the app keeps its calendar in. A log's `date`, the
 * timestamp given to a back-dated entry, the hour used to sort a meal into
 * breakfast/lunch/dinner and every time shown on screen must all be read in
 * this zone — never the server's or the browser's — or an entry stored for one
 * day/meal is shown under another.
 *
 * Instants are always stored in UTC (`toISOString()`); only the reading of
 * them changes with this constant. The zone observes daylight saving time, so
 * never hard-code its UTC offset: derive wall-clock values with `Intl` (as the
 * helpers below do) and do day arithmetic on `YYYY-MM-DD` strings.
 */
export const APP_TIME_ZONE = 'America/Chicago';

/**
 * Today's date as `YYYY-MM-DD` in the given IANA time zone (default: the app
 * time zone).
 *
 * Deliberately NOT `new Date().toISOString()` — that returns the UTC date, so
 * on a UTC server (e.g. Vercel) any log written in the evening (after 18:00
 * or 19:00 app time, depending on daylight saving) would land on the next
 * day's row. `en-CA` formats as `YYYY-MM-DD`.
 */
export function getTodayDate(timeZone = APP_TIME_ZONE): string {
  return toLocalDateStr(new Date(), timeZone);
}

/**
 * Format an arbitrary `Date` as `YYYY-MM-DD` in the given IANA time zone
 * (default: the app time zone).
 *
 * Use this instead of `date.toISOString().split('T')[0]` anywhere a log's
 * calendar day is derived: `toISOString()` returns the UTC date, which drifts
 * a day away from the write path (which uses `getTodayDate`) around local
 * midnight and hides just-logged entries. Sharing this helper keeps the
 * read-date and write-date in the same time zone so they always agree.
 */
export function toLocalDateStr(date: Date, timeZone = APP_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone }).format(date);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** True for a `YYYY-MM-DD` string of a day that exists: not for 30 February. */
export function isDateStr(value: unknown): value is string {
  // `addDays` turns a day that does not exist into one that does.
  return typeof value === 'string' && DATE_RE.test(value) && addDays(value, 0) === value;
}

/**
 * Shift a `YYYY-MM-DD` calendar date by whole days. Pure calendar arithmetic
 * (done in UTC), so the result never depends on the server's or browser's
 * local time zone.
 */
export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Monday-first weekday index (0 = Mon … 6 = Sun) of a `YYYY-MM-DD` date. */
export function weekdayIndex(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

/**
 * Minutes past midnight (0–1439) shown by a wall clock in `timeZone` at the
 * given instant. Use this — not `Date#getHours()`, which reads the browser's
 * zone — to decide which meal a `logged_at` belongs to, so grouping agrees with
 * the zone the entry's `date` and back-dated noon were written in.
 */
export function minutesOfDay(instant: Date | string, timeZone = APP_TIME_ZONE): number {
  let formatter = clockFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      hour: 'numeric',
      minute: 'numeric',
    });
    clockFormatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);
  return part('hour') * 60 + part('minute');
}

/**
 * Wall-clock time as `HH:MM` (24h, zero-padded) in `timeZone` at the given
 * instant (default: now, in the app time zone). For times shown on screen;
 * `Date#getHours()` would show the browser's clock instead.
 */
export function formatClock(
  instant: Date | string = new Date(),
  timeZone = APP_TIME_ZONE
): string {
  const minutes = minutesOfDay(instant, timeZone);
  const pad = (n: number) => n.toString().padStart(2, '0');
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/**
 * Format a `YYYY-MM-DD` calendar date for display (weekday, month, day…).
 *
 * A calendar date has no time zone, so it must read the same in every
 * browser. `new Date(dateStr).toLocaleDateString()` does not: it turns the
 * date into an instant and reads it back in the browser's zone, which shows
 * the previous day west of UTC. The date is pinned to UTC on both sides here.
 */
export function formatCalendarDate(
  dateStr: string,
  locale: string | undefined,
  options: Intl.DateTimeFormatOptions
): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(
    new Date(Date.UTC(y, m - 1, d, 12))
  );
}

/** "Mon, Dec 21", with the year only when it is not this one. */
export function formatDayLabel(dateStr: string, locale: string | undefined): string {
  return formatCalendarDate(dateStr, locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: dateStr.slice(0, 4) === getTodayDate().slice(0, 4) ? undefined : 'numeric',
  });
}

/** How far the wall clock in `timeZone` is ahead of UTC at an instant, in ms. */
function zoneOffset(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value);
  const wallAsUtc = Date.UTC(
    part('year'),
    part('month') - 1,
    part('day'),
    part('hour'),
    part('minute'),
    part('second')
  );
  return wallAsUtc - Math.floor(instant / 1000) * 1000;
}

const DAY_MS = 24 * 60 * 60_000;

/**
 * The instant at which a wall clock in `timeZone` shows `hour:minute` on
 * `dateStr`, also on the days the clocks change: a time that comes twice in
 * autumn is the first of the two, and one that is skipped in spring moves on by
 * the hour that was skipped (02:30 → 03:30).
 *
 * Not `new Date(`${dateStr}T12:00:00`)`: that parses in the runtime's own zone,
 * so on a UTC server noon lands at 06:00 or 07:00 app time.
 */
export function zonedWallTime(
  dateStr: string,
  hour: number,
  minute = 0,
  timeZone = APP_TIME_ZONE
): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, hour, minute);
  // The offset is one of the two in force around that day. The earlier one gives
  // the first of two instants, and moves a skipped time forward.
  const before = zoneOffset(wall - DAY_MS, timeZone);
  const after = zoneOffset(wall + DAY_MS, timeZone);
  const isRight = (offset: number) => zoneOffset(wall - offset, timeZone) === offset;
  return new Date(wall - (!isRight(before) && isRight(after) ? after : before));
}

/**
 * Resolve the `date` column + `logged_at` timestamp for a log write, allowing
 * back-dated entries (historical-day editing).
 *
 * - No / invalid / future `dateStr` falls back to today.
 * - For today, `loggedAt` is the precise current time.
 * - For a past day, `loggedAt` is noon (in `timeZone`) of that day, so the
 *   entry sorts into a neutral "lunch" bucket in the meal timeline rather than
 *   inheriting the current wall-clock time on the wrong date. The timelines
 *   read the hour back with {@link minutesOfDay} in the same zone.
 */
export function resolveLogTimestamp(
  dateStr: string | undefined,
  timeZone = APP_TIME_ZONE
): { date: string; loggedAt: string } {
  const today = getTodayDate(timeZone);
  const date = isDateStr(dateStr) && dateStr <= today ? dateStr : today;
  const loggedAt =
    date === today ? new Date().toISOString() : zonedWallTime(date, 12, 0, timeZone).toISOString();
  return { date, loggedAt };
}
