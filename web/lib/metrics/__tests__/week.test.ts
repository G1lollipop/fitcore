import { describe, expect, it } from 'vitest'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import { buildWeek, streakOf } from '@/lib/metrics/week'

const goals = { calories: 2500, protein: 150, carbs: 300, fat: 80 }
const food = (calories: number, pending = false) =>
  ({ id: `f${calories}`, food_name: 'x', calories, protein: 10, carbs: 20, fat: 5, logged_at: '', pending }) as DietLogItem
const run = { id: 'w', workout_name: 'Run', sets: null, duration_minutes: 30, calories_burned: 250, logged_at: '' } as WorkoutLogItem

describe('buildWeek', () => {
  it('returns seven days ending today, across a month boundary, and skips pending rows', () => {
    const week = buildWeek(
      '2026-07-02',
      { '2026-07-02': { goals, dietLogs: [food(300), food(200), food(999, true)] } },
      { '2026-07-01': [run] }
    )
    expect(week.map((d) => d.date)).toEqual([
      '2026-06-26', '2026-06-27', '2026-06-28', '2026-06-29', '2026-06-30', '2026-07-01', '2026-07-02',
    ])
    expect(week[6]).toMatchObject({ calories: 500, protein: 20, workouts: 0, logged: true })
    expect(week[5]).toMatchObject({ calories: 0, workouts: 1, minutes: 30, burned: 250, logged: true })
    expect(week[0].logged).toBe(false)
    expect(streakOf(week)).toBe(2)
  })

  it('has no streak without an entry today, and works before data arrives', () => {
    expect(streakOf(buildWeek('2026-07-02', undefined, undefined))).toBe(0)
    expect(streakOf(buildWeek('2026-07-02', undefined, { '2026-07-01': [run] }))).toBe(0)
  })
})
