import { describe, expect, it } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import { tError } from '@/lib/i18n'
import {
  changePreferences,
  invalidDetail,
  PROFILE_LIMITS,
  unitsFromPreferences,
} from '@/lib/metrics/daily-targets'
import { buildStrength, shownAmount } from '@/lib/metrics/strength'
import { describeSets, isBestYet } from '@/lib/metrics/training-history'
import { recapText } from '@/lib/metrics/weekly-recap'
import {
  BODY_UNITS,
  BODY_WEIGHT,
  deviceBodyUnits,
  GYM_UNITS,
  gymUnitOf,
  HEIGHT,
  imperialLimits,
  LIFTED,
  liftedIn,
  measured,
  METRIC,
  metricOf,
  PLANNED,
  plannedIn,
  plannedLoad,
  textOf,
  typeInto,
  type BodyUnits,
  type GymUnit,
} from '../units'

/** Every value from `from` to `to`, without adding up rounding errors. */
const range = (from: number, to: number, step: number) =>
  Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => +(from + i * step).toFixed(3))
const wrong = <T>(values: T[], fine: (value: T) => boolean) => values.filter((v) => !fine(v))
const bodyOk = (part: { height?: number; weight?: number }) =>
  invalidDetail({ age: 30, height: 170, weight: 70, ...part }) === null

describe('converting', () => {
  it('uses the exact definitions', () => {
    expect(BODY_WEIGHT.read('100', 'imperial')).toBe(45.36)
    expect(BODY_WEIGHT.show(45.359237, 'imperial')).toBe('100')
    expect(PLANNED.read('100', 'lb')).toBeCloseTo(45.359237, 9)
    expect(HEIGHT.read("5'10", 'imperial')).toBe(178)
  })

  it('reads every typed body weight and height back as it was typed', () => {
    const { min, max } = imperialLimits(PROFILE_LIMITS).weight
    const back = (unit: BodyUnits) => (value: number) =>
      BODY_WEIGHT.show(BODY_WEIGHT.read(String(value), unit)!, unit) === String(value)
    expect(wrong(range(min, max, 0.1), back('imperial'))).toEqual([])
    expect(wrong(range(20, 400, 0.1), back('metric'))).toEqual([])
    const heights = range(20, 102, 1).map((inches) => `${Math.floor(inches / 12)}'${inches % 12}`)
    expect(
      wrong(heights, (text) => HEIGHT.show(HEIGHT.read(text, 'imperial')!, 'imperial') === text)
    ).toEqual([])
  })

  it('reads every typed lifted and planned weight back as it was typed', () => {
    // Up to the most the server stores for a set, 2,000 kg.
    expect(
      wrong(range(0, 4409, 0.5), (lb) => liftedIn(LIFTED.read(String(lb), 'lb')!, 'lb') === lb)
    ).toEqual([])
    expect(
      wrong(range(0, 4409, 0.25), (lb) => plannedIn(PLANNED.read(String(lb), 'lb')!, 'lb') === lb)
    ).toEqual([])
    expect(wrong(range(0, 500, 0.25), (kg) => LIFTED.show(kg, 'kg') === String(kg))).toEqual([])
    for (const read of [LIFTED, PLANNED]) expect(read.show(read.read('135', 'lb')!, 'lb')).toBe('135')
  })

  it('never shows a 12th inch', () => {
    const inches = range(50, 260, 0.1).map((cm) => Number(HEIGHT.show(cm, 'imperial').split("'")[1]))
    expect(Math.max(...inches)).toBe(11)
    expect(HEIGHT.show(182.5, 'imperial')).toBe("6'0")
  })

  it('shows planned kilos as pounds that can be loaded', () => {
    const shown = (kg: number) => plannedIn(kg, 'lb')
    expect([60, 100, 20, 8, 1, 0].map(shown)).toEqual([130, 220, 45, 17.5, 2.5, 0])
    // No plan in ordinary kilos is mistaken for pounds typed by hand.
    expect(
      wrong(range(9.5, 500, 0.25), (kg) => shown(kg) % (kg * 2.2046 < 20 ? 2.5 : 5) === 0)
    ).toEqual([])
    expect(liftedIn(60, 'lb')).toBe(132.5)
  })
})

describe('limits', () => {
  const limits = imperialLimits(PROFILE_LIMITS)

  it('are named in the units of the user', () => {
    expect(tError(en, 'WEIGHT_INVALID')).toBe('Weight must be between 20 and 400 kg')
    expect(tError(en, 'WEIGHT_INVALID', 'imperial')).toBe('Weight must be between 44.1 and 881.8 lb')
    expect(tError(en, 'HEIGHT_INVALID', 'imperial')).toBe('Height must be between 1 ft 8 in and 8 ft 6 in')
    expect(tError(en, 'AGE_INVALID', 'imperial')).toBe(en.errors.AGE_INVALID)
  })

  it('accept exactly what they name', () => {
    const weight = (lb: number) => bodyOk({ weight: BODY_WEIGHT.read(lb.toFixed(1), 'imperial')! })
    const { min, max } = limits.weight
    expect([min - 0.1, min, max, max + 0.1].map(weight)).toEqual([false, true, true, false])
    const height = (text: string) => bodyOk({ height: HEIGHT.read(text, 'imperial')! })
    expect(["1'7", "1'8", "8'6", "8'7"].map(height)).toEqual([false, true, true, false])
  })

  it('accept a stored value at the edge typed in again as it is shown', () => {
    for (const kg of [20, 400]) {
      expect(bodyOk({ weight: BODY_WEIGHT.read(BODY_WEIGHT.show(kg, 'imperial'), 'imperial')! })).toBe(true)
    }
    for (const cm of [50, 260]) {
      expect(bodyOk({ height: HEIGHT.read(HEIGHT.show(cm, 'imperial'), 'imperial')! })).toBe(true)
    }
  })
})

describe('a field', () => {
  it('sends a stored value back exactly, in either unit', () => {
    for (const kg of [72.5, 61.23496995, 78, 0.1 + 0.2]) {
      const field = measured<BodyUnits>(kg)
      for (const unit of BODY_UNITS) textOf(BODY_WEIGHT, field, unit)
      expect(metricOf(BODY_WEIGHT, field)).toBe(kg)
      // Also when it was changed and changed back.
      for (const unit of BODY_UNITS) {
        const shown = textOf(BODY_WEIGHT, field, unit)
        const changed = typeInto(BODY_WEIGHT, field, `${shown}1`, unit)
        expect(metricOf(BODY_WEIGHT, typeInto(BODY_WEIGHT, changed, shown, unit))).toBe(kg)
      }
    }
    expect(metricOf(HEIGHT, typeInto(HEIGHT, measured(170), "5'7", 'imperial'))).toBe(170)
  })

  it.each(['', '1', '13.', '135', '.'])('keeps "%s" as typed when units go back and forth', (text) => {
    const field = typeInto(BODY_WEIGHT, measured<BodyUnits>(80), text, 'imperial')
    const before = metricOf(BODY_WEIGHT, field)
    textOf(BODY_WEIGHT, field, 'metric')
    expect(textOf(BODY_WEIGHT, field, 'imperial')).toBe(text)
    expect(metricOf(BODY_WEIGHT, field)).toBe(before)
  })

  it('waits for the feet, but not for the inches', () => {
    expect(HEIGHT.read("5'", 'imperial')).toBe(152)
    expect(HEIGHT.read("'11", 'imperial')).toBeNull()
    expect(HEIGHT.read('', 'imperial')).toBeNull()
  })

  it('takes parts of an inch, and refuses 12 inches and parts of a foot', () => {
    expect(["5'1.5", "5'2.5", "5'0.5", "5'11.9", "5'1."].map((text) => HEIGHT.read(text, 'imperial'))).toEqual([
      156, 159, 154, 183, 155,
    ])
    expect(["5'12", "5'15", "5.11'", "5.5'6"].map((text) => HEIGHT.read(text, 'imperial'))).toEqual([
      null, null, null, null,
    ])
  })
})

describe('the units chosen', () => {
  it('are metric until chosen, and the gym follows the body until it is set', () => {
    for (const none of [null, {}, 'lb', { bodyUnits: 'stone', gymUnit: 1 }, { goal: 'lose' }]) {
      expect(unitsFromPreferences(none)).toEqual(METRIC)
    }
    const gym = (preferences: unknown) => gymUnitOf(unitsFromPreferences(preferences))
    expect(gym({})).toBe('kg')
    expect(gym({ bodyUnits: 'imperial' })).toBe('lb')
    expect(gym({ bodyUnits: 'imperial', gymUnit: 'kg' })).toBe('kg')
    expect(gym({ bodyUnits: 'metric', gymUnit: 'lb' })).toBe('lb')
  })

  it('are stored next to everything else', () => {
    const stored = { goal: 'lose', customTargets: true, other: 1 }
    const body = changePreferences(stored, { bodyUnits: 'imperial' })
    expect(body).toEqual({ ...stored, bodyUnits: 'imperial' })
    expect(changePreferences(body, { gymUnit: 'kg' })).toEqual({ ...stored, bodyUnits: 'imperial', gymUnit: 'kg' })
    expect(changePreferences(body, { bodyUnits: 'imperial' })).toBeUndefined()
  })

  it.each([
    ['America/Chicago', 'imperial'],
    ['America/New_York', 'imperial'],
    ['America/Indiana/Knox', 'imperial'],
    ['Pacific/Honolulu', 'imperial'],
    ['EST5EDT', 'imperial'],
    ['CST6CDT', 'imperial'],
    ['MST7MDT', 'imperial'],
    ['PST8PDT', 'imperial'],
    ['US/Eastern', 'imperial'],
    ['US/Samoa', 'metric'],
    ['America/Puerto_Rico', 'metric'],
    ['Pacific/Guam', 'metric'],
    ['America/Toronto', 'metric'],
    ['America/Mexico_City', 'metric'],
    ['Europe/London', 'metric'],
    ['Asia/Shanghai', 'metric'],
    ['UTC', 'metric'],
  ])('start from where the device is: %s', (zone, units) => {
    expect(deviceBodyUnits(zone)).toBe(units)
  })
})

describe('a set started from the plan', () => {
  it('logs the weight that is shown, and keeps one that already reads the same', () => {
    expect(plannedLoad(60, 'kg')).toBe(60)
    expect(LIFTED.show(plannedLoad(60, 'lb'), 'lb')).toBe('130')
    expect(plannedLoad(25, 'lb')).toBe(25)
    expect(
      wrong(range(0, 500, 0.25), (kg) => liftedIn(plannedLoad(kg, 'lb'), 'lb') === plannedIn(kg, 'lb'))
    ).toEqual([])
  })

  it('is the same kilos as those pounds typed by hand, so it is no false record', () => {
    const typed = LIFTED.read('135', 'lb')!
    for (const unit of GYM_UNITS) {
      expect(plannedLoad(PLANNED.read('135', 'lb')!, unit)).toBe(typed)
    }
    expect(isBestYet({ weightKg: typed, reps: 8 }, [{ weightKg: typed, reps: 8 }])).toBe(false)
  })
})

describe('history', () => {
  const workout = (date: string, weight_kg: number) => ({
    date,
    logged_at: `${date}T12:00:00Z`,
    workout_set_logs: [{ exercise_name: 'Squat', set_number: 1, weight_kg, reps: 5 }],
  })

  it('takes a shown weight typed in again for the same one, at every weight', () => {
    const typedAgain = (kg: number) => LIFTED.read(LIFTED.show(kg, 'lb'), 'lb')!
    expect(typedAgain(60)).toBe(60.1)
    const best = (from: number, to: number, reps = 8) =>
      isBestYet({ weightKg: to, reps }, [{ weightKg: from, reps: 8 }])
    const kilos = range(1, 500, 0.25)
    expect(wrong(kilos, (kg) => !best(kg, typedAgain(kg)) && !best(typedAgain(kg), kg))).toEqual([])
    // One rep more at that weight counts, and so does the smallest real step.
    expect(wrong(kilos, (kg) => best(kg, typedAgain(kg), 9) && best(typedAgain(kg), kg, 9))).toEqual([])
    expect(wrong(kilos, (kg) => best(kg, kg + 0.25))).toEqual([])
  })

  it('draws what is stored: 60 and 60.1 kg both read 132.5 lb', () => {
    expect([60, 60.1].map((kg) => liftedIn(kg, 'lb'))).toEqual([132.5, 132.5])
    const [line] = buildStrength([workout('2026-12-01', 60), workout('2026-12-08', 60.1)])
    expect(line!.points.map(({ value }) => value)).toEqual([60, 60.1])
  })

  it('writes sets and progress in the gym unit', () => {
    const sets = [60, 60.1, 100, null].map((weightKg) => ({ weightKg, reps: 5 }))
    expect(describeSets(sets, 'kg')).toBe('60kg × 5 · 60.1kg × 5 · 100kg × 5 · 5 reps')
    expect(describeSets(sets, 'lb')).toBe('132.5lb × 5, 5 · 220.5lb × 5 · 5 reps')
    const amount = (gym: GymUnit) => en.progress.amount(...shownAmount(100, 'kg', gym))
    expect([amount('kg'), amount('lb')]).toEqual(['100 kg', '220.5 lb'])
    expect(shownAmount(12, 'reps', 'lb')).toEqual([12, 'reps'])
  })

  it('names a gain in the gym unit, unless it is too small to see there', () => {
    const recap = (from: number, to: number) => ({
      start: '2026-12-07', end: '2026-12-13', loggedDays: 5, workouts: 1, hasEarlier: true,
      gain: { name: 'Squat', unit: 'kg' as const, from, to },
    })
    expect(recapText(en, recap(60, 70), 'kg')).toContain('Squat went from 60 to 70\u00a0kg.')
    expect(recapText(en, recap(60, 70), 'lb')).toContain('Squat went from 132.5 to 154.5\u00a0lb.')
    expect(recapText(en, recap(60, 60.1), 'lb')).not.toContain('Squat')
  })
})
