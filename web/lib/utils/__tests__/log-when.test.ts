import { afterEach, describe, expect, it, vi } from 'vitest'
import { minutesOfDay, toLocalDateStr, zonedWallTime } from '../date'
import { resolveLogWhen } from '../log-when'

// Clock changes in Chicago: 8 March 2026 02:00 → 03:00, 1 November 2026 02:00 → 01:00.

const at = (iso: string) => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(iso))
}
afterEach(() => {
  vi.useRealTimers()
})

describe('zonedWallTime', () => {
  it.each(['2026-03-07', '2026-03-08', '2026-03-09', '2026-10-31', '2026-11-01', '2026-11-02'])(
    'reads back as the same day and time for every quarter of an hour on %s',
    (date) => {
      for (let minutes = 0; minutes < 24 * 60; minutes += 15) {
        if (date === '2026-03-08' && minutes >= 120 && minutes < 180) continue
        const instant = zonedWallTime(date, Math.floor(minutes / 60), minutes % 60)
        expect(toLocalDateStr(instant)).toBe(date)
        expect(minutesOfDay(instant)).toBe(minutes)
      }
    }
  )

  it('moves a skipped time on by an hour, and takes the first of a repeated one', () => {
    expect(zonedWallTime('2026-03-08', 2, 30).toISOString()).toBe('2026-03-08T08:30:00.000Z') // 03:30 CDT
    expect(zonedWallTime('2026-11-01', 1, 30).toISOString()).toBe('2026-11-01T06:30:00.000Z') // CDT
  })

  it('works in a zone ahead of UTC', () => {
    expect(zonedWallTime('2026-07-08', 1, 0, 'Asia/Shanghai').toISOString()).toBe('2026-07-07T17:00:00.000Z')
  })
})

describe('resolveLogWhen', () => {
  it('allows today up to the current minute and nothing after it', () => {
    at('2026-07-08T04:58:30Z') // 23:58:30 on the 7th
    expect(resolveLogWhen({ date: '2026-07-07', time: '23:58' })).toEqual({
      ok: true,
      date: '2026-07-07',
      loggedAt: '2026-07-08T04:58:00.000Z',
    })
    expect(resolveLogWhen({ date: '2026-07-07', time: '23:59' })).toEqual({ ok: false, error: 'LOG_TIME_FUTURE' })
    // Already the 8th in UTC, but not in the app.
    expect(resolveLogWhen({ date: '2026-07-08', time: '00:00' })).toEqual({ ok: false, error: 'LOG_TIME_FUTURE' })
    at('2026-07-08T05:00:00Z')
    expect(resolveLogWhen({ date: '2026-07-08', time: '00:00' })).toMatchObject({ ok: true })
  })

  it.each([
    ['', '12:00'],
    ['0202-12-21', '12:00'],
    ['2026-02-29', '12:00'],
    ['2026-07-01', ''],
    ['2026-07-01', '12:60'],
    ['2026-07-01', '7:00'],
  ])('refuses %j at %j', (date, time) => {
    at('2026-12-01T18:00:00Z')
    expect(resolveLogWhen({ date, time })).toEqual({ ok: false, error: 'LOG_TIME_INVALID' })
  })
})
