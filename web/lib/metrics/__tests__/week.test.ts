import { describe, expect, it } from 'vitest'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import { averagedDays, buildWeek, streakOf } from '@/lib/metrics/week'

const goals = { calories: 2500, protein: 150, carbs: 300, fat: 80 }
const food = (calories: number, pending = false) =>
  ({
    id: `f${calories}`,
    food_name: 'x',
    calories,
    protein: 10,
    carbs: 20,
    fat: 5,
    logged_at: '',
    pending,
  }) as DietLogItem
const run = {
  id: 'w',
  workout_name: 'Run',
  sets: null,
  duration_minutes: 30,
  calories_burned: 250,
  logged_at: '',
} as WorkoutLogItem

describe('buildWeek', () => {
  it('returns seven days ending today, across a month boundary, and skips pending rows', () => {
    const week = buildWeek(
      '2026-07-02',
      { '2026-07-02': { goals, dietLogs: [food(300), food(200), food(999, true)] } },
      { '2026-07-01': [run] }
    )
    expect(week.map((d) => d.date)).toEqual([
      '2026-06-26',
      '2026-06-27',
      '2026-06-28',
      '2026-06-29',
      '2026-06-30',
      '2026-07-01',
      '2026-07-02',
    ])
    expect(week[6]).toMatchObject({ calories: 500, protein: 20, workouts: 0, logged: true })
    expect(week[5]).toMatchObject({ calories: 0, workouts: 1, minutes: 30, burned: 250, logged: true })
    expect(week[0].logged).toBe(false)
    expect(streakOf(week)).toBe(2)
  })

  it.each([
    ['2026-11-10', '2026-10-12'], // clocks went back on 1 November
    ['2026-03-20', '2026-02-19'], // clocks went forward on 8 March
  ])('returns each of the thirty days up to %s once', (today, first) => {
    const days = buildWeek(today, undefined, undefined, 30).map((d) => d.date)
    expect(new Set(days).size).toBe(30)
    expect([days[0], days[29]]).toEqual([first, today])
  })

  it('keeps a streak through a today without entries, until the day is over', () => {
    const logged = { '2026-06-30': [run], '2026-07-01': [run] }
    expect(streakOf(buildWeek('2026-07-02', undefined, logged))).toBe(2)
    // 2 July ended without an entry.
    expect(streakOf(buildWeek('2026-07-03', undefined, logged))).toBe(0)
    expect(streakOf(buildWeek('2026-07-02', undefined, { ...logged, '2026-07-02': [run] }))).toBe(3)
    expect(streakOf(buildWeek('2026-07-02', undefined, undefined))).toBe(0)
    expect(streakOf([])).toBe(0)
  })

  it('averages the days with food, without today', () => {
    const day = (calories: number) => ({ goals, dietLogs: [food(calories)] })
    const week = buildWeek(
      '2026-07-02',
      { '2026-06-29': day(1800), '2026-07-01': day(2000), '2026-07-02': day(300) },
      { '2026-06-30': [run] }
    )
    expect(averagedDays(week).map((d) => d.calories)).toEqual([1800, 2000])
  })
})
