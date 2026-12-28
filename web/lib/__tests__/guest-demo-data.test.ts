import { describe, expect, it } from 'vitest'
import { buildGuestDemoData } from '@/lib/demo/guest-demo-data'
import { calculateDailyTargets } from '@/lib/metrics/daily-targets'
import { buildStrength } from '@/lib/metrics/strength'
import { buildExerciseHistory, isBestYet, type StoredWorkout } from '@/lib/metrics/training-history'
import { buildRecap } from '@/lib/metrics/weekly-recap'
import { calculateTodayWorkout } from '@/lib/plans/today-workout'
import { addsUpTo } from '@/lib/metrics/stored-meal'
import { addDays, minutesOfDay, weekdayIndex } from '@/lib/utils/date'
import { storedMealSchema } from '@/lib/validation/stored-meal'

const NOON = 12 * 60
const EARLY = 7 * 60
const HISTORY_DAYS = 21

/** The workouts as the training screen and Trends read them back. */
const asStored = (data: ReturnType<typeof buildGuestDemoData>): StoredWorkout[] =>
  data.workouts.map(({ date, loggedAt, sets }) => ({ date, logged_at: loggedAt, workout_set_logs: sets }))

describe('buildGuestDemoData', () => {
  // Every weekday, including both sides of the November DST change.
  const days = [
    '2026-11-30',
    '2026-12-01',
    '2026-12-02',
    '2026-12-03',
    '2026-12-04',
    '2026-12-05',
    '2026-12-06',
    '2026-11-03',
  ]

  it.each(days)('makes %s a training day in the plan', (today) => {
    const data = buildGuestDemoData(today, NOON)
    const day = data.plan.structure.days[weekdayIndex(today)]
    expect(day.rest_day).toBe(false)
    expect(day.exercises.length).toBeGreaterThan(0)
    expect(data.plan.structure.days).toHaveLength(7)
    expect(data.plan.structure.days.filter((d) => !d.rest_day)).toHaveLength(data.plan.frequency_per_week)
    // Same answer through the app's single source of truth.
    const workout = calculateTodayWorkout(data.plan.structure, weekdayIndex(today))
    expect(workout?.isRestDay).toBe(false)
    expect(workout?.todayDay?.name).toBe(day.name)
  })

  it.each(days)('logs the past three weeks on %s, workouts matching the plan', (today) => {
    const data = buildGuestDemoData(today, NOON)
    for (let back = 1; back <= HISTORY_DAYS; back++) {
      const date = addDays(today, -back)
      expect(data.foods.filter((f) => f.date === date).length).toBeGreaterThanOrEqual(3)
      const planDay = data.plan.structure.days[weekdayIndex(date)]
      const workouts = data.workouts.filter((w) => w.date === date)
      expect(workouts).toHaveLength(planDay.rest_day ? 0 : 1)
      if (!planDay.rest_day) expect(workouts[0].workout_name).toBe(planDay.name)
    }
    expect(data.workouts.some((w) => w.date === today)).toBe(false)
  })

  it.each(days)("has a last time for every exercise of %s, and today's plan would beat it", (today) => {
    const data = buildGuestDemoData(today, NOON)
    const planned = data.plan.structure.days[weekdayIndex(today)].exercises
    const history = buildExerciseHistory(
      planned.map((exercise) => exercise.name),
      asStored(data),
      true
    )
    expect(history).toHaveLength(planned.length)
    history.forEach(({ lastDate, bests }, i) => {
      expect(lastDate).toBe(addDays(today, -7))
      expect(isBestYet({ weightKg: planned[i].weight!, reps: planned[i].reps_min! }, bests!)).toBe(true)
    })
  })

  it.each(days)('gives every exercise a rising strength line on %s', (today) => {
    const data = buildGuestDemoData(today, NOON)
    const lines = buildStrength(asStored(data))
    const planned = data.plan.structure.days.flatMap((day) => day.exercises.map(({ name }) => name))
    expect(lines.map((line) => line.name).sort()).toEqual([...planned].sort())
    for (const { unit, points } of lines) {
      const values = points.map((point) => point.value)
      expect(values).toHaveLength(3)
      expect(values).toEqual([...values].sort((a, b) => a - b))
      expect(values[2]).toBeGreaterThan(values[0])
      // A believable step, not a jump.
      if (unit === 'kg') expect(values[2] / values[0]).toBeLessThan(1.2)
    }
  })

  it.each(days)('fills the last full week for the sentence in Trends on %s', (today) => {
    const data = buildGuestDemoData(today, NOON)
    const recap = buildRecap(
      today,
      data.foods.map((food) => food.date),
      asStored(data),
      false
    )
    expect(recap).toMatchObject({ loggedDays: 7, workouts: 5 })
    expect(recap.gain).not.toBeNull()
  })

  it('has a goal, with the targets the app suggests for it and meals that fit them', () => {
    const { profile, goal, targets, plan, foods } = buildGuestDemoData('2026-12-02', EARLY)
    expect(goal).toBe('gain')
    expect(plan.goal).toBe('muscle_gain')
    expect(targets).toEqual(calculateDailyTargets(profile, goal))

    const perDay = (key: 'calories' | 'protein') => foods.reduce((sum, food) => sum + food[key], 0) / HISTORY_DAYS
    expect(Math.abs(perDay('calories') / targets.calories - 1)).toBeLessThan(0.06)
    expect(perDay('protein')).toBeGreaterThan(targets.protein)
    // Each meal's calories are those of its macros.
    for (const { calories, protein, carbs, fat } of foods) {
      expect(Math.abs(protein * 4 + carbs * 4 + fat * 9 - calories)).toBeLessThan(15)
    }
  })

  it('puts every entry on its own calendar day at a daytime clock time', () => {
    const data = buildGuestDemoData('2026-11-03', NOON)
    for (const entry of [...data.foods, ...data.workouts]) {
      const minutes = minutesOfDay(entry.loggedAt)
      expect(minutes).toBeGreaterThanOrEqual(7 * 60)
      expect(minutes).toBeLessThanOrEqual(21 * 60)
      expect(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date(entry.loggedAt))).toBe(
        entry.date
      )
    }
  })

  it('adds today’s breakfast only once it is past breakfast time', () => {
    const today = '2026-12-02'
    expect(buildGuestDemoData(today, EARLY).foods.some((f) => f.date === today)).toBe(false)
    expect(buildGuestDemoData(today, NOON).foods.filter((f) => f.date === today)).toHaveLength(1)
  })

  it('starts the plan on the first day of history', () => {
    expect(buildGuestDemoData('2026-12-02', NOON).plan.startDate).toBe('2026-11-11')
  })
})

it('has photographed meals whose foods add up to them, within the last week too', () => {
  const { foods } = buildGuestDemoData('2026-12-23', NOON)
  const meals = foods.filter((food) => food.meal)
  expect(new Set(meals.map((food) => food.food_name)).size).toBe(2)
  expect(meals.some((food) => food.date >= '2026-12-17')).toBe(true)
  for (const food of meals) {
    expect(storedMealSchema.safeParse(food.meal).success).toBe(true)
    expect(addsUpTo(food.meal!, food)).toBe(true)
  }
})
