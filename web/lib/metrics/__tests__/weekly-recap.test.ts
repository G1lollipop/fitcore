import { describe, expect, it } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import { STRENGTH_DAYS } from '@/lib/metrics/strength'
import type { StoredWorkout } from '@/lib/metrics/training-history'
import { buildRecap, lastWeekOf, recapText } from '@/lib/metrics/weekly-recap'
import { addDays } from '@/lib/utils/date'

/** A Tuesday; last week is Monday 14 to Sunday 20 December. */
const TODAY = '2026-12-22'
type Point = [date: string, value: number]
/** One workout per point, with one set of the exercise. */
const lift = (name: string, unit: 'kg' | 'reps', ...points: Point[]): StoredWorkout[] =>
  points.map(([date, value]) => ({
    date,
    logged_at: `${date}T18:00:00Z`,
    workout_set_logs: [
      { exercise_name: name, set_number: 1, weight_kg: unit === 'kg' ? value : null, reps: unit === 'kg' ? 5 : value },
    ],
  }))
/** Workouts typed in by hand: they have no sets. */
const typed = (...dates: string[]): StoredWorkout[] =>
  dates.map((date) => ({ date, logged_at: `${date}T18:00:00Z`, workout_set_logs: [] }))
const say = (food: string[], workouts: StoredWorkout[], hasEarlier = true) =>
  recapText(en, buildRecap(TODAY, food, workouts, hasEarlier), 'kg')

describe('lastWeekOf', () => {
  it.each([
    ['2026-12-21', '2026-12-14', '2026-12-20'], // Monday
    ['2026-12-27', '2026-12-14', '2026-12-20'], // Sunday: this week is not over
    ['2027-01-04', '2026-12-28', '2027-01-03'], // across the year
    ['2026-11-03', '2026-10-26', '2026-11-01'], // clocks went back on Sunday 1 November
    ['2026-03-10', '2026-03-02', '2026-03-08'], // clocks went forward on Sunday 8 March
  ])('on %s it is %s to %s', (today, start, end) => {
    expect(lastWeekOf(today)).toEqual({ start, end })
  })
})

describe('the sentence', () => {
  const squat = lift('Squat', 'kg', ['2026-12-08', 70], ['2026-12-15', 72.5], ['2026-12-18', 75])

  it('counts days with food or a workout once, and only last week', () => {
    expect(
      say(
        ['2026-12-13', '2026-12-14', '2026-12-14', '2026-12-16', '2026-12-21'],
        [...squat, ...typed('2026-12-16', '2026-12-20', '2026-12-22')]
      )
    ).toBe('You logged 5 days and trained 4 times. Squat went from 70 to 75\u00a0kg.')
  })

  it('does not mention training that did not happen', () => {
    expect(say(['2026-12-14', '2026-12-15'], [])).toBe('You logged 2 days.')
    expect(say(['2026-12-14'], typed('2026-12-15'))).toBe('You logged 2 days and trained once.')
  })

  it('promises a first summary only to someone who has not had one', () => {
    expect(say(['2026-12-21'], [], false)).toBe(
      'Your first weekly summary appears after a full week, Monday to Sunday.'
    )
    expect(say(['2026-12-21'], [], true)).toBe(en.progress.recapSkipped)
  })

  it('says when one day is too little to sum up', () => {
    expect(say(['2026-12-15'], squat.slice(0, 2))).toBe(en.progress.recapLittle)
  })

  const gain = (workouts: StoredWorkout[], today = TODAY) => buildRecap(today, [], workouts, true).gain

  it('never names a drop, a return to an old best or a first session', () => {
    expect(gain(lift('Row', 'kg', ['2026-12-08', 70], ['2026-12-15', 60]))).toBeNull()
    expect(gain(lift('Row', 'kg', ['2026-11-20', 80], ['2026-12-08', 50], ['2026-12-15', 80]))).toBeNull()
    expect(gain(lift('Row', 'kg', ['2026-12-15', 60], ['2026-12-18', 65]))).toBeNull()
    // This week's progress is for next Monday.
    expect(gain(lift('Row', 'kg', ['2026-12-08', 70], ['2026-12-15', 70], ['2026-12-22', 90]))).toBeNull()
  })

  it('names the biggest gain, a weight before reps', () => {
    const pullUps = lift('Pull-ups', 'reps', ['2026-12-08', 5], ['2026-12-15', 10])
    const press = lift('Press', 'kg', ['2026-12-08', 40], ['2026-12-15', 45])
    expect(gain([...pullUps, ...squat, ...press])?.name).toBe('Press')
    expect(gain(pullUps)).toEqual({ name: 'Pull-ups', unit: 'reps', from: 5, to: 10 })
  })

  it('does not take 60 kg typed as the 132.5 lb it reads for a gain, which would hide a real one', () => {
    const retyped = lift('Press', 'kg', ['2026-12-08', 60], ['2026-12-15', 60.1])
    const pullUps = lift('Pull-ups', 'reps', ['2026-12-08', 8], ['2026-12-15', 9])
    expect(gain(retyped)).toBeNull()
    expect(gain([...retyped, ...pullUps])?.name).toBe('Pull-ups')
    expect(gain(lift('Press', 'kg', ['2026-12-08', 60], ['2026-12-15', 60.25]))?.to).toBe(60.25)
  })

  describe('says the same about a week from Monday to Sunday', () => {
    const MONDAY = '2026-12-21'
    const SUNDAY = '2026-12-27'
    /** What the read brings on that day: 84 days, today included. */
    const readOn = (today: string, all: StoredWorkout[]) =>
      gain(
        all.filter(({ date }) => date >= addDays(today, 1 - STRENGTH_DAYS) && date <= today),
        today
      )

    it.each([
      // 80 kg on 4 October is read on Monday, but no longer on Sunday.
      [
        'an old best drops out of the read',
        lift('Row', 'kg', ['2026-10-04', 80], ['2026-12-08', 70], ['2026-12-15', 75]),
        70,
      ],
      // 5 October is the last day still read on Sunday.
      [
        'an old best is just inside it',
        lift('Row', 'kg', ['2026-10-05', 72], ['2026-12-08', 70], ['2026-12-15', 75]),
        72,
      ],
      [
        'this week adds a weight to an exercise done without one',
        [
          ...lift('Dip', 'reps', ['2026-12-08', 8], ['2026-12-15', 10]),
          ...lift('Dip', 'kg', ['2026-12-23', 5], ['2026-12-25', 5]),
        ],
        8,
      ],
    ])('when %s', (_what, all, from) => {
      expect(readOn(MONDAY, all)).toMatchObject({ from })
      expect(readOn(SUNDAY, all)).toEqual(readOn(MONDAY, all))
    })
  })
})
