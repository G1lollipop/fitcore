import { describe, expect, it } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import {
  calculateDailyTargets as suggest,
  calorieFloor,
  changePreferences,
  deficitBlock,
  goalFromPreferences,
  goalOnOffer,
  GOALS,
  hasCustomTargets,
  invalidDetail,
  isBelowFloor,
  profileFromSettings,
  type Goal,
  type TargetProfile,
} from '../daily-targets'

const person = (
  gender: TargetProfile['gender'],
  age: number,
  height: number,
  weight: number,
  activityLevel: TargetProfile['activityLevel']
): TargetProfile => ({ gender, age, height, weight, activityLevel })

/** For people who do get a suggestion. */
const calculateDailyTargets = (...of: Parameters<typeof suggest>) => suggest(...of)!

const man = person('male', 30, 180, 80, 'moderate')

// Section 5 of the research the owner approved, number by number.
const EXAMPLES: [string, TargetProfile, Goal, number, string, number, number[]][] = [
  [
    'A typical loss',
    person('female', 34, 165, 78, 'light'),
    'lose',
    2035,
    'percent',
    1730,
    [110, 48, 215],
  ],
  [
    'B large, active',
    person('male', 30, 190, 125, 'moderate'),
    'lose',
    3553,
    'cap',
    3060,
    [145, 85, 429],
  ],
  [
    'C small, older',
    person('female', 62, 155, 55, 'sedentary'),
    'lose',
    1257,
    'floor',
    1200,
    [90, 33, 136],
  ],
  [
    'D muscle gain',
    person('male', 26, 180, 72, 'moderate'),
    'gain',
    2666,
    'percent',
    2930,
    [115, 81, 435],
  ],
  [
    'E underweight',
    person('female', 22, 170, 52, 'light'),
    'lose',
    1803,
    'lowWeight',
    1800,
    [85, 50, 253],
  ],
]

describe('the worked examples', () => {
  it.each(EXAMPLES)('%s', (_name, profile, goal, maintenance, basis, calories, grams) => {
    const result = calculateDailyTargets(profile, goal)
    expect(result).toMatchObject({ maintenance, basis, calories })
    expect([result.protein, result.fat, result.carbs]).toEqual(grams)
  })

  it('never lifts someone with low needs above maintenance', () => {
    const result = calculateDailyTargets(person('female', 70, 150, 45, 'sedentary'), 'lose')
    expect(result).toMatchObject({
      maintenance: 1052,
      calories: 1050,
      basis: 'floorAboveMaintenance',
    })
    expect(en.goals.how(result)).toMatch(/already low \(1,052 kcal\).*keeping your calories steady/)
    // Also not by rounding: 1,058 would round to 1,060.
    const other = calculateDailyTargets(person('female', 69, 150, 45, 'sedentary'), 'lose')
    expect(other).toMatchObject({ maintenance: 1058, calories: 1050 })
  })

  it('gives no deficit at 17', () => {
    expect(calculateDailyTargets(person('male', 17, 175, 70, 'moderate'), 'lose')).toMatchObject({
      calories: 2660,
      basis: 'under18',
    })
  })

  it('caps a large surplus', () => {
    expect(calculateDailyTargets(person('male', 24, 188, 90, 'heavy'), 'gain')).toMatchObject({
      calories: 3680,
      basis: 'cap',
    })
  })
})

it('gives maintenance to the nearest 10 to keep weight, and without a goal', () => {
  expect(calculateDailyTargets(man, 'maintain')).toMatchObject({
    maintenance: 2759,
    calories: 2760,
  })
  const unset = calculateDailyTargets(man, null)
  expect(unset).toMatchObject({ calories: 2760, goal: null })
  expect(en.goals.how(unset)).toMatch(/^No goal is set/)
})

it('suggests nothing below what can be saved', () => {
  // The formula gives -430, 720 and, for the last one, exactly 800 kcal.
  for (const goal of [...GOALS, null]) {
    expect(suggest(person('female', 120, 50, 20, 'heavy'), goal)).toBeNull()
    expect(
      suggest(person('female', 95, 140, 36.3, 'sedentary'), goal)?.calories ?? 800
    ).toBeGreaterThanOrEqual(800)
  }
  expect(suggest(person('female', 95, 140, 36.3, 'sedentary'), 'maintain')).toBeNull()
  expect(suggest(person('female', 95, 140, 42.8, 'sedentary'), 'maintain')).toMatchObject({
    calories: 800,
  })
})

it('uses 1,200 for women and the more cautious 1,500 for anyone else', () => {
  expect(calorieFloor('female')).toBe(1200)
  for (const gender of ['male', 'other', '', null, undefined])
    expect(calorieFloor(gender)).toBe(1500)
  expect(calculateDailyTargets(person('male', 55, 165, 58, 'sedentary'), 'lose')).toMatchObject({
    calories: 1500,
    basis: 'floor',
  })
})

it('asks to confirm typed calories below the floor, not ones that cannot be saved', () => {
  expect([799, 800, 1199, 1200].map((kcal) => isBelowFloor(kcal, 'female'))).toEqual([
    false,
    true,
    true,
    false,
  ])
  expect(isBelowFloor(1499, 'male')).toBe(true)
})

describe('who is not offered a deficit', () => {
  it('nobody under 18', () => {
    expect(deficitBlock({ ...man, age: 17 })).toBe('under18')
    expect(deficitBlock({ ...man, age: 18 })).toBeNull()
    expect(calculateDailyTargets({ ...man, age: 18 }, 'lose').basis).toBe('percent')
  })

  it('nobody with a BMI below 18.5', () => {
    // 2 m tall: 74 kg is exactly 18.5.
    expect(deficitBlock({ ...man, height: 200, weight: 74 })).toBeNull()
    expect(deficitBlock({ ...man, height: 200, weight: 73.9 })).toBe('lowWeight')
  })

  it('and their goal is stored as keeping their weight', () => {
    expect(goalOnOffer('lose', { ...man, age: 17 })).toBe('maintain')
    expect(goalOnOffer('lose', man)).toBe('lose')
    expect(goalOnOffer('gain', { ...man, age: 17 })).toBe('gain')
    expect(goalOnOffer(null, { ...man, age: 17 })).toBeNull()
  })
})

describe('macros', () => {
  it('do not move protein with the goal', () => {
    expect(new Set(GOALS.map((goal) => calculateDailyTargets(man, goal).protein))).toEqual(
      new Set([130])
    )
  })

  it('stop protein at 35% of the calories', () => {
    const { calories, protein } = calculateDailyTargets(
      person('female', 80, 190, 90, 'sedentary'),
      'lose'
    )
    // 1.6 g for each of 90 kg would be 145 g.
    expect(calories).toBe(1560)
    expect(protein).toBe(135)
    expect(protein * 4).toBeLessThanOrEqual(calories * 0.35)
  })

  it('add up to the calories', () => {
    for (const weight of [40, 60, 90, 150, 250]) {
      for (const goal of GOALS) {
        const { calories, protein, carbs, fat } = calculateDailyTargets({ ...man, weight }, goal)
        expect(Math.abs(protein * 4 + carbs * 4 + fat * 9 - calories)).toBeLessThanOrEqual(2)
        expect(Math.min(protein, carbs, fat)).toBeGreaterThan(0)
      }
    }
  })
})

it.each([
  [EXAMPLES[0]!, 'About 15% below your estimated maintenance of 2,035.'],
  [
    EXAMPLES[1]!,
    'About 500 kcal below your estimated maintenance of 3,553. We suggest no more than that.',
  ],
  [
    EXAMPLES[2]!,
    'We stopped at 1,200 kcal, 57 below your estimated maintenance of 1,257. Below that it is hard to get enough nutrients without professional help.',
  ],
  [EXAMPLES[3]!, 'About 10% above your estimated maintenance of 2,666.'],
  [
    EXAMPLES[4]!,
    'This target keeps your weight steady, at about your estimated maintenance of 1,803.',
  ],
])('explains the number: %s', ([, profile, goal], sentence) => {
  expect(en.goals.how(calculateDailyTargets(profile, goal))).toBe(sentence)
})

it('knows which details the server refuses', () => {
  expect(invalidDetail(man)).toBeNull()
  for (const bad of [{ age: 12 }, { age: 30.5 }, { height: 0 }, { weight: NaN }, { weight: 401 }]) {
    expect(invalidDetail({ ...man, ...bad })).toBe(Object.keys(bad)[0])
  }
})

it('works from a stored profile only when it is complete', () => {
  const row = { gender: 'male', age: 30, height: 180, weight: 80, activity_level: 'moderate' }
  expect(profileFromSettings(row)).toEqual(man)
  for (const bad of [
    { gender: null },
    { gender: 'other' },
    { age: null },
    { activity_level: 'toString' },
  ]) {
    expect(profileFromSettings({ ...row, ...bad })).toBeNull()
  }
  expect(profileFromSettings(null)).toBeNull()
})

describe('the preferences', () => {
  it('count as not chosen and not custom when missing or malformed', () => {
    for (const stored of [
      null,
      undefined,
      {},
      [],
      'lose',
      '{"goal":"lose"}',
      3,
      { goal: 'LOSE', customTargets: 'yes' },
      { goal: { lose: true } },
    ]) {
      expect(goalFromPreferences(stored)).toBeNull()
      expect(hasCustomTargets(stored)).toBe(false)
    }
    expect(goalFromPreferences({ goal: 'lose', units: 'lb' })).toBe('lose')
  })

  it('change without touching the other keys', () => {
    const stored = { units: 'lb', nested: { a: [1] }, goal: 'gain', customTargets: true }
    expect(changePreferences(stored, { goal: 'lose' })).toEqual({ ...stored, goal: 'lose' })
    expect(changePreferences(stored, { goal: null, customTargets: false })).toEqual({
      units: 'lb',
      nested: { a: [1] },
    })
    expect(stored.goal).toBe('gain')
    for (const malformed of [null, 'x', [1]]) {
      expect(changePreferences(malformed, { goal: 'lose' })).toEqual({ goal: 'lose' })
    }
  })

  it('are not written when nothing changes', () => {
    expect(changePreferences(null, { goal: null, customTargets: false })).toBeUndefined()
    expect(changePreferences({ goal: 'lose' }, { goal: 'lose' })).toBeUndefined()
    expect(changePreferences({ goal: 'lose' }, {})).toBeUndefined()
  })
})
