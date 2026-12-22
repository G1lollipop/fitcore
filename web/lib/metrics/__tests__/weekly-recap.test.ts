import { describe, expect, it } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import type { StrengthLine } from '@/lib/metrics/strength'
import { buildRecap, lastWeekOf, recapText } from '@/lib/metrics/weekly-recap'

/** A Tuesday; last week is Monday 14 to Sunday 20 December. */
const TODAY = '2026-12-22'
const line = (name: string, unit: 'kg' | 'reps', ...points: [string, number][]): StrengthLine => ({
  key: name.toLowerCase(), name, unit, points: points.map(([date, value]) => ({ date, value })),
})
const say = (food: string[], workouts: string[], lines: StrengthLine[] = []) =>
  recapText(en, buildRecap(TODAY, food, workouts, lines))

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
  const squat = line('Squat', 'kg', ['2026-12-08', 70], ['2026-12-15', 72.5], ['2026-12-18', 75])

  it('counts days with food or a workout once, and only last week', () => {
    expect(
      say(
        ['2026-12-13', '2026-12-14', '2026-12-14', '2026-12-16', '2026-12-17', '2026-12-21'],
        ['2026-12-15', '2026-12-16', '2026-12-20', '2026-12-22'],
        [squat]
      )
    ).toBe('You logged 5 days and trained 3 times. Squat went from 70 to 75 kg.')
  })

  it('does not mention training that did not happen', () => {
    expect(say(['2026-12-14', '2026-12-15'], [])).toBe('You logged 2 days.')
    expect(say(['2026-12-14'], ['2026-12-15'])).toBe('You logged 2 days and trained once.')
  })

  it('says when there is too little to sum up', () => {
    expect(say([], [])).toBe(en.progress.recapEmpty)
    expect(say(['2026-12-21'], [])).toBe(en.progress.recapEmpty)
    expect(say(['2026-12-14'], ['2026-12-14'], [squat])).toBe(en.progress.recapLittle)
  })

  const two = ['2026-12-15', '2026-12-18']
  const gain = (...lines: StrengthLine[]) => buildRecap(TODAY, [], two, lines).gain

  it('never names a drop, a return to an old best or a first session', () => {
    expect(gain(line('Row', 'kg', ['2026-12-08', 70], ['2026-12-15', 60]))).toBeNull()
    expect(gain(line('Row', 'kg', ['2026-11-20', 80], ['2026-12-08', 50], ['2026-12-15', 80]))).toBeNull()
    expect(gain(line('Row', 'kg', ['2026-12-15', 60], ['2026-12-18', 65]))).toBeNull()
    // This week's progress is for next Monday.
    expect(gain(line('Row', 'kg', ['2026-12-08', 70], ['2026-12-15', 70], ['2026-12-22', 90]))).toBeNull()
  })

  it('names the biggest gain, a weight before reps', () => {
    const pullUps = line('Pull-ups', 'reps', ['2026-12-08', 5], ['2026-12-15', 10])
    const press = line('Press', 'kg', ['2026-12-08', 40], ['2026-12-15', 45])
    expect(gain(pullUps, squat, press)?.name).toBe('Press')
    expect(gain(pullUps)).toEqual({ name: 'Pull-ups', unit: 'reps', from: 5, to: 10 })
  })
})
