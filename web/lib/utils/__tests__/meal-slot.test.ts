import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatClock, minutesOfDay, zonedWallTime } from '../date'
import { MEAL_ORDER, groupByMealSlot, mealSlotOf, type MealSlot } from '../meal-slot'

function pretendDeviceClockIn(timeZone: string) {
  const local = (date: Date, type: 'hour' | 'minute') =>
    Number(
      new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        hour: 'numeric',
        minute: 'numeric',
      })
        .formatToParts(date)
        .find((part) => part.type === type)?.value
    )
  vi.spyOn(Date.prototype, 'getHours').mockImplementation(function (this: Date) {
    return local(this, 'hour')
  })
  vi.spyOn(Date.prototype, 'getMinutes').mockImplementation(function (this: Date) {
    return local(this, 'minute')
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

const BOUNDARIES: Array<[hour: number, minute: number, expected: MealSlot]> = [
  [0, 0, 'lateNight'],
  [0, 1, 'lateNight'],
  [3, 59, 'lateNight'],
  [4, 0, 'breakfast'],
  [10, 15, 'breakfast'],
  [10, 29, 'breakfast'],
  [10, 30, 'lunch'],
  [13, 0, 'lunch'],
  [14, 29, 'lunch'],
  [14, 30, 'snack'],
  [16, 10, 'snack'],
  [16, 59, 'snack'],
  [17, 0, 'dinner'],
  [21, 0, 'dinner'],
  [21, 29, 'dinner'],
  [21, 30, 'lateNight'],
  [23, 59, 'lateNight'],
]

describe('mealSlotOf', () => {
  it.each(BOUNDARIES)(
    'classifies %02i:%02i CST (winter) as %s',
    (hour, minute, expected) => {
      // 2026-01-15 is CST (UTC-6), so UTC hour = hour + 6
      const instant = new Date(Date.UTC(2026, 0, 15, hour + 6, minute))
      expect(minutesOfDay(instant)).toBe(hour * 60 + minute)
      expect(mealSlotOf(instant.toISOString())).toBe(expected)
      expect(formatClock(instant)).toBe(
        `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
      )
    }
  )

  it.each(BOUNDARIES)(
    'classifies %02i:%02i CDT (summer) as %s',
    (hour, minute, expected) => {
      // 2026-07-15 is CDT (UTC-5), so UTC hour = hour + 5
      const instant = new Date(Date.UTC(2026, 6, 15, hour + 5, minute))
      expect(minutesOfDay(instant)).toBe(hour * 60 + minute)
      expect(mealSlotOf(instant.toISOString())).toBe(expected)
      expect(formatClock(instant)).toBe(
        `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
      )
    }
  )

  it('handles spring-forward and fall-back DST Sundays in America/Chicago', () => {
    // 2026-03-08: spring forward (02:00 CST -> 03:00 CDT)
    expect(mealSlotOf('2026-03-08T07:59:00Z')).toBe('lateNight') // 01:59 CST
    expect(mealSlotOf('2026-03-08T08:00:00Z')).toBe('lateNight') // 03:00 CDT
    expect(mealSlotOf('2026-03-08T08:59:00Z')).toBe('lateNight') // 03:59 CDT
    expect(mealSlotOf('2026-03-08T09:00:00Z')).toBe('breakfast') // 04:00 CDT
    expect(mealSlotOf('2026-03-08T15:15:00Z')).toBe('breakfast') // 10:15 CDT
    expect(mealSlotOf('2026-03-08T15:30:00Z')).toBe('lunch') // 10:30 CDT

    // 2026-11-01: fall back (02:00 CDT -> 01:00 CST)
    expect(mealSlotOf('2026-11-01T06:30:00Z')).toBe('lateNight') // first 01:30 CDT
    expect(mealSlotOf('2026-11-01T07:30:00Z')).toBe('lateNight') // second 01:30 CST
    expect(mealSlotOf('2026-11-01T09:59:00Z')).toBe('lateNight') // 03:59 CST
    expect(mealSlotOf('2026-11-01T10:00:00Z')).toBe('breakfast') // 04:00 CST
    expect(mealSlotOf('2026-11-01T16:15:00Z')).toBe('breakfast') // 10:15 CST
    expect(mealSlotOf('2026-11-01T16:30:00Z')).toBe('lunch') // 10:30 CST
  })

  it.each(['UTC', 'Asia/Shanghai', 'America/Los_Angeles', 'Europe/London', 'Pacific/Auckland'])(
    'ignores device time zone %s when classifying meals',
    (deviceZone) => {
      pretendDeviceClockIn(deviceZone)
      const tenFifteen = zonedWallTime('2026-07-15', 10, 15).toISOString()
      const earlyLateNight = new Date(Date.UTC(2026, 6, 15, 7, 30)).toISOString() // 02:30 CDT
      expect(mealSlotOf(tenFifteen)).toBe('breakfast')
      expect(mealSlotOf(earlyLateNight)).toBe('lateNight')
    }
  )

  it('orders groups canonically, sorts chronologically per slot, and preserves stored timestamps', () => {
    const logs = [
      { id: 'b2', logged_at: '2026-07-15T15:15:00.000Z' }, // 10:15 CDT -> breakfast
      { id: 'l1', logged_at: '2026-07-15T18:00:00.000Z' }, // 13:00 CDT -> lunch
      { id: 'b1', logged_at: '2026-07-15T09:00:00.000Z' }, // 04:00 CDT -> breakfast
      { id: 'ln2', logged_at: '2026-07-16T02:30:00.000Z' }, // 21:30 CDT -> lateNight
      { id: 'ln1', logged_at: '2026-07-15T05:00:00.000Z' }, // 00:00 CDT -> lateNight
    ]

    const grouped = groupByMealSlot(logs)
    expect(MEAL_ORDER).toEqual(['breakfast', 'lunch', 'snack', 'dinner', 'lateNight'])
    expect(grouped.breakfast.map((x) => x.id)).toEqual(['b1', 'b2'])
    expect(grouped.lunch.map((x) => x.id)).toEqual(['l1'])
    expect(grouped.snack).toEqual([])
    expect(grouped.dinner).toEqual([])
    expect(grouped.lateNight.map((x) => x.id)).toEqual(['ln1', 'ln2'])
    expect(grouped.lateNight[0].logged_at).toBe('2026-07-15T05:00:00.000Z')
  })
})
