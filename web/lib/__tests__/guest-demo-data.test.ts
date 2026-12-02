import { describe, expect, it } from 'vitest'
import { buildGuestDemoData } from '@/lib/demo/guest-demo-data'
import { calculateTodayWorkout } from '@/lib/plans/today-workout'
import { addDays, minutesOfDay, weekdayIndex } from '@/lib/utils/date'

const NOON = 12 * 60
const EARLY = 7 * 60

describe('buildGuestDemoData', () => {
  // Every weekday, including both sides of the November DST change.
  const days = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-11-03']

  it.each(days)('makes %s a training day in the plan', (today) => {
    const data = buildGuestDemoData(today, NOON)
    const day = data.plan.structure.days[weekdayIndex(today)]
    expect(day.rest_day).toBe(false)
    expect(day.exercises.length).toBeGreaterThan(0)
    expect(data.plan.structure.days).toHaveLength(7)
    expect(data.plan.structure.days.filter((d) => !d.rest_day)).toHaveLength(
      data.plan.frequency_per_week
    )
    // Same answer through the app's single source of truth.
    const workout = calculateTodayWorkout(data.plan.structure, weekdayIndex(today))
    expect(workout?.isRestDay).toBe(false)
    expect(workout?.todayDay?.name).toBe(day.name)
  })

  it.each(days)('logs the past six days on %s, workouts matching the plan', (today) => {
    const data = buildGuestDemoData(today, NOON)
    for (let back = 1; back <= 6; back++) {
      const date = addDays(today, -back)
      expect(data.dates).toContain(date)
      expect(data.foods.filter((f) => f.date === date).length).toBeGreaterThanOrEqual(3)
      const planDay = data.plan.structure.days[weekdayIndex(date)]
      const workouts = data.workouts.filter((w) => w.date === date)
      expect(workouts).toHaveLength(planDay.rest_day ? 0 : 1)
      if (!planDay.rest_day) expect(workouts[0].workout_name).toBe(planDay.name)
    }
    expect(data.workouts.some((w) => w.date === today)).toBe(false)
  })

  it('puts every entry on its own calendar day at a daytime clock time', () => {
    const data = buildGuestDemoData('2026-11-03', NOON)
    for (const entry of [...data.foods, ...data.workouts]) {
      const minutes = minutesOfDay(entry.loggedAt)
      expect(minutes).toBeGreaterThanOrEqual(7 * 60)
      expect(minutes).toBeLessThanOrEqual(20 * 60)
      expect(
        new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(
          new Date(entry.loggedAt)
        )
      ).toBe(entry.date)
    }
  })

  it('adds today’s breakfast only once it is past breakfast time', () => {
    const today = '2026-12-02'
    expect(buildGuestDemoData(today, EARLY).foods.some((f) => f.date === today)).toBe(false)
    expect(buildGuestDemoData(today, EARLY).dates).not.toContain(today)
    expect(buildGuestDemoData(today, NOON).foods.filter((f) => f.date === today)).toHaveLength(1)
  })

  it('starts the plan on the first day of history', () => {
    expect(buildGuestDemoData('2026-12-02', NOON).plan.startDate).toBe('2026-11-26')
  })
})
