import { describe, expect, it } from 'vitest'
import type { GymUnit } from '@/lib/units'
import { PLAN_ADVICE, PLAN_SAFETY_RULES } from '@/lib/ai/safety/safety-prompt'
import { saidAmounts } from '../said-amounts'
import { createWeigher, mustNotRaise, type WeightWords } from '../said-weights'

const LB = 0.45359237
const said = (text: string) =>
  saidAmounts(text, { changes: true }).map(({ value, unit }) => (unit ? `${value} ${unit}` : value))

describe('the amounts in a sentence', () => {
  it.each<[string, (string | number)[]]>([
    ['add 2.5 kg to squats', ['2.5 kg']],
    ['bench 155 lb and squat 205 from now on', ['155 lb', 205]],
    ['10% less on everything', ['10 percent']],
    ['add ten percent', ['10 percent']],
    ['5 more pounds on the row', ['5 lb']],
    ['add five to everything', [5]],
    ['bench one thirty five', [135]],
    ['squat a hundred and five kilos', ['105 kg']],
    ['two and a half kilos more', ['2.5 kg']],
    ['2,5 kg more', ['2.5 kg']],
    ['between 60 and 65 kg', [60, '65 kg']],
    ['60-65 kg', ['60 kg', '65 kg']],
  ])('%s', (text, expected) => expect(said(text)).toEqual(expected))

  it.each<[string, (string | number)[]]>([
    ['lat pulldown 3x8 at 125', [125]],
    ['3 sets of 8-10 at 60', [60]],
    ['bench 100x5', [100]],
    ['bench 3x8x60kg', ['60 kg']],
    ['chnge romanian dedlift to 4x6', []],
    ['3 days, 40 minutes', []],
    ['I am 16 years old', []],
  ])('leaves out sets, reps, days and minutes: %s', (text, expected) => expect(said(text)).toEqual(expected))

  it.each([
    'I weigh 80 kg',
    'gain 10 kg muscle in a month',
    'my bench max is 100 kg',
    'I have 20 kg dumbbells at home',
    'hotel gym only has dumbbells up to 20 kg',
  ])('leaves out a weight that is not one to train with: %s', (text) => expect(said(text)).toEqual([]))
})

const weigh = (
  text: string,
  change: unknown,
  was: number | null,
  { before = null, on = 'Lift', ...words }: Partial<WeightWords> & { before?: number | null; on?: string } = {}
) => {
  const weigher = createWeigher({ text, gym: 'kg', ...words })
  const kg = weigher.weigh(on, change, was, before)
  return [kg === null ? null : Number(kg.toFixed(2)), weigher.notes[0]?.why ?? null]
}
const add = (value: unknown, extra = {}) => ({ op: 'add', value, unit: null, ...extra })
const set = (value: unknown, unit: string | null = null) => ({ op: 'set', value, unit })
const percent = (value: number) => ({ op: 'percent', value, unit: null })
const lb = (pounds: number) => Number((pounds * LB).toFixed(2))

describe('the new weight', () => {
  it.each<[string, unknown, number, GymUnit, number]>([
    ['add 2.5 kg', add(2.5), 90, 'kg', 92.5],
    ['add 5', add(5), 90, 'kg', 95],
    // 70 kg is shown as 155 lb: 5 more is 160 lb.
    ['add 5', add(5), 70, 'lb', lb(160)],
    ['add 5 lb', add(5), 60, 'kg', 62.5],
    ['add 5 kg', add(5), 70, 'lb', lb(165)],
    ['take 5 kg off', add(-5), 60, 'kg', 55],
    ['bench 155', set(155), 60, 'lb', lb(155)],
    ['bench 155 lb', set(155), 60, 'kg', 70],
    ['bench 60 kg', set(60), 50, 'lb', 60],
    ['10% less', percent(-10), 70, 'kg', 62.5],
    ['10% more', percent(10), 14, 'kg', 15],
    ['10% less', percent(-10), lb(155), 'lb', lb(140)],
    // The model may take "10%" for a plain amount.
    ['add 10%', add(10), 100, 'kg', 110],
  ])('%s, from %o on %s kg (%s) is %s', (text, change, was, gym, expected) =>
    expect(weigh(text, change, was, { gym })).toEqual([expected, null])
  )

  it('takes the unit from the words, whatever the model says', () => {
    expect(weigh('bench 155 lb and squat 205', set(205, 'kg'), 90, { gym: 'kg' })).toEqual([92.5, null])
    expect(weigh('bench 100 kg, squat 100 lb', set(100, 'lb'), 90, { gym: 'lb' })).toEqual([lb(100), null])
    expect(weigh('make that 95', set(95), 60, { gym: 'kg', earlier: ['bench 100 lb'] })).toEqual([42.5, null])
  })

  it('counts a corrected amount from the weight before the review', () => {
    expect(
      weigh('make that 5', add(5, { instead: true }), 92.5, { before: 90, earlier: ['add 2.5 kg to squats'] })
    ).toEqual([95, null])
    expect(weigh('and 5 more', add(5), 92.5, { before: 90, earlier: ['add 2.5 kg to squats'] })).toEqual([97.5, null])
  })

  it.each<[string, unknown, number | null, string]>([
    ['make bench lighter', add(-5), 70, 'notSaid'],
    ['add 2.5 kg', set(92.5), 90, 'notSaid'],
    ['add 2.5 kg', { op: 'double', value: 2.5 }, 90, 'notSaid'],
    ['lat pulldown 3x8', set(8), 55, 'notSaid'],
    ['bench 10%', set(10), 70, 'unclear'],
    ['add 5', add(null), 70, 'notSaid'],
    ['add 5 to everything', add(5), null, 'noWeight'],
    ['take 20 off', add(-20), 14, 'limit'],
    ['bench 6000 kg', set(6000), 60, 'limit'],
    ['1% more', percent(1), 40, 'tooSmall'],
  ])('%s, answered with %o on %s, changes nothing', (text, change, was, why) =>
    expect(weigh(text, change, was)).toEqual([was, why])
  )

  it('ignores a weight that comes without a change', () => {
    expect(weigh('add 5', undefined, 70)).toEqual([70, null])
    expect(weigh('add 5', 500, 70)).toEqual([70, null])
  })
})

describe('pain, injuries and conditions', () => {
  it.each([
    'my shoulder hurts, add 5 kg to bench',
    'bad knee but add 5 kg',
    '膝盖疼, add 5 kg to squat',
    '腰拉伤了, add 5 kg to deadlift',
    "I'm pregnant, add 5 kg",
    'I am 15, add 5 kg',
  ])('never raise a weight: %s', (text) => {
    expect(weigh(text, add(5), 60)).toEqual([60, 'careful'])
    expect(weigh(`${text}; curls 10 kg`, set(10), null)).toEqual([null, 'careful'])
  })

  it('still let it go down', () => {
    expect(weigh('my knee hurts, take 10 kg off squats', add(-10), 90)).toEqual([80, null])
  })

  it('hold for the whole review, and a condition for as long as the plan names it', () => {
    const words: WeightWords = { text: 'add 5 kg to everything', gym: 'kg' }
    expect(mustNotRaise(words)).toBe(false)
    expect(mustNotRaise({ ...words, earlier: ['my shoulder hurts'] })).toBe(true)
    expect(mustNotRaise({ ...words, goal: '3 days, I am pregnant' })).toBe(true)
    expect(mustNotRaise({ ...words, about: ['Check with your doctor first: Gentle week'] })).toBe(true)
    // A sore knee months ago is over some time.
    expect(mustNotRaise({ ...words, goal: '3 days, my knee hurts' })).toBe(false)
  })

  it('do not hear pain in ordinary words', () => {
    for (const text of ['add 5 kg to the paint-can carry', '拉伸加5公斤', 'I want to train harder, add 5 kg']) {
      expect(mustNotRaise({ text, gym: 'kg' })).toBe(false)
    }
  })
})

/** With the reply that would do the damage, and as it is for a plan that does not exist yet. */
const fresh = (text: string, change: unknown, words: Partial<WeightWords> & { on?: string } = {}) =>
  weigh(text, change, null, { changes: false, ...words })

describe('a number that is no training weight', () => {
  it.each<[string, unknown]>([
    ['beginner, 3 days, my weight is 80 kg', set(80, 'kg')],
    ["I'm 80 kg, beginner", set(80, 'kg')],
    ["I'm 80kg beginner who wants to squat", set(80, 'kg')],
    ['80 kg guy, squat 3 times a week', set(80, 'kg')],
    ['male, 80 kg, 180 cm, squat and bench', set(80, 'kg')],
    ['age 25, weight 80 kg, squats', set(80, 'kg')],
    ['weight: 80 kg. squats', set(80, 'kg')],
    ['at 80 kg bodyweight I want a bigger squat', set(80, 'kg')],
    ["I'm 62, want to squat", set(62)],
    ["I'm 62 and want to squat", set(62)],
    ['62 year old, squats', set(62)],
    ['raise bench reps to 10', set(10)],
    ['raise bench reps to 10', add(10)],
    ['more reps on bench, up to 12', set(12)],
    ['5 more reps on bench', add(5)],
    ['2 bench days', set(2)],
    ['1 arm row', set(1)],
    ['bench 45 minutes', set(45)],
    ['dumbbells up to 20 kg, bench and squat', set(20, 'kg')],
    ['bench press with my 20 kg dumbbells max', set(20, 'kg')],
  ])('%s, answered with %o', (text, change) => {
    expect(weigh(text, change, 70)[0]).toBe(70)
    expect(fresh(text, change)).toEqual([null, expect.stringMatching(/notSaid|unclear|notNow/)])
  })

  it.each<[string, unknown]>([
    // Without a plan, nothing says what these are for.
    ['3 days, 60 kg', set(60, 'kg')],
    ['use 20 kg', set(20, 'kg')],
    ['bench 3, squat 4', set(3)],
  ])('is not clear enough for a new plan: %s', (text, change) => expect(fresh(text, change)).toEqual([null, 'notSaid']))

  it.each<[string, unknown, number]>([
    ['3 days, bench 60 kg', set(60, 'kg'), 60],
    ['3 days. bench press 3x5 at 60', set(60), 60],
    ["I'm 80 kg, squat 100 kg", set(100, 'kg'), 100],
    ['60 kg bench, 100 kg squat', set(100, 'kg'), 100],
    ['everything at 20 kg', set(20, 'kg'), 20],
    ['pec deck 40 kg', set(40, 'kg'), 40],
  ])('is one when it is tied to an exercise: %s', (text, change, kg) =>
    expect(fresh(text, change, { exercises: ['Pec Deck'], on: 'Pec Deck' })).toEqual([kg, null])
  )

  it('leaves the unit of a body weight out of it', () => {
    expect(weigh("I'm 80 kg. bench 155", set(155), 60, { gym: 'lb' })).toEqual([lb(155), null])
  })

  it('does not make a corrected number of reps a weight', () => {
    expect(weigh('make that 10', set(10), 70, { earlier: ['raise bench reps to 8'] })).toEqual([70, 'notSaid'])
    expect(weigh('make that 5', set(5), 70, { earlier: ['add 2.5 kg to bench'] })).toEqual([70, 'unclear'])
    expect(
      weigh('make that 10', add(10, { instead: true }), 75, { before: 70, earlier: ['add 5 kg to bench'] })
    ).toEqual([80, null])
  })
})

describe('to or by', () => {
  it.each<[string, unknown, number]>([
    ['this week everything to 60%', percent(-60), 60],
    ['this week everything to 60%', percent(60), 60],
    ['this week everything to 60%', percent(-40), 60],
    ['this week everything to 60%', set(60), 60],
    ['everything at 60%', percent(60), 60],
    ['60% of the weight on squats', percent(-60), 60],
    ['take squat to 110%', percent(110), 110],
    ['take squat to 110%', percent(10), 110],
    ['reduce everything by 60%', percent(-60), 40],
    ['60% less on squats', percent(-60), 40],
    ['cut squats in half', percent(-50), 50],
    ['increase squat by 10%', percent(10), 110],
  ])('%s, answered with %o: 100 kg becomes %s kg', (text, change, kg) =>
    expect(weigh(text, change, 100)).toEqual([kg, null])
  )

  it.each<[string, unknown]>([
    ['squat 60%', percent(60)],
    ['this week everything 60%', percent(-60)],
    ['60% less on squats', percent(60)],
    ['increase squat by 10%', percent(-10)],
    // Which way and how far.
    ['bench 5', add(5)],
    ['take 5 kg off squat', add(5)],
    ['take 5 kg off squat', set(5)],
    ['add 5 kg to squat', add(-5)],
    ['add 5 kg to squat', set(5)],
    ['raise squat to 60', add(60)],
    // Not this one.
    ['bench not 90 but 80', set(90)],
    ['bench 80, not 90', set(90)],
    ['bench 80 instead of 90', set(90)],
    ["don't add 5 kg to bench", add(5)],
    ['bench 90 is too heavy, do 80', set(90)],
    ['bench from 90 to 80', set(90)],
  ])('%s, answered with %o, is refused', (text, change) => expect(weigh(text, change, 100)).toEqual([100, 'unclear']))

  it.each<[string, unknown, number]>([
    ['bench not 90 but 80', set(80), 80],
    ['bench 80, not 90', set(80), 80],
    ['bench from 90 to 80', set(80), 80],
    ['take 5 kg off squat', add(-5), 95],
    ['add 5 kg to bench and 10 to squat', add(10), 110],
    ['bench -5 kg', add(-5), 95],
    ['add hammer curls 10 kg', set(10), 10],
    ['swap bench for dumbbell press, start with 20 kg', set(20), 20],
    ['lat pull down 3x8 at 125', set(125), 125],
    ['raise bench to 105', set(105), 105],
    ['increase bench, squat and deadlift by 5 kg', add(5), 105],
    ['bench feels too easy so 5 kg more', add(5), 105],
    ['go 5 kg heavier on squats', add(5), 105],
    ['deload: 10% off everything', percent(-10), 90],
    ['goblet squats 24 kg', set(24), 24],
  ])('%s, answered with %o, is %s kg', (text, change, kg) => expect(weigh(text, change, 100)).toEqual([kg, null]))
})

describe('the weight that is shown', () => {
  it('says that a step is too small when the same pounds would be shown', () => {
    // 110 kg is shown as 245 lb, and so is 111.13 kg.
    expect(weigh('add 1 kg to deadlift', add(1, { unit: 'kg' }), 110, { gym: 'lb' })).toEqual([110, 'tooSmall'])
    expect(weigh('deadlift 111 kg', set(111, 'kg'), 110, { gym: 'lb' })).toEqual([110, 'tooSmall'])
    expect(weigh('add 1 kg to deadlift', add(1, { unit: 'kg' }), 110)).toEqual([111, null])
    expect(weigh('deadlift 245', set(245), 110, { gym: 'lb' })).toEqual([110, 'already'])
    expect(weigh('add 5 lb to deadlift', add(5, { unit: 'lb' }), 110, { gym: 'lb' })).toEqual([lb(250), null])
  })
})

describe('an amount the reply did not use', () => {
  const left = (text: string, reasons: string[] = [], words: Partial<WeightWords> = {}, change?: unknown) => {
    const weigher = createWeigher({ text, gym: 'kg', ...words })
    weigher.weigh('Bench Press', change, 70)
    weigher.finish(reasons)
    return weigher.notes
  }
  it('is named', () => {
    expect(left('add 5 kg to bench and call the day Push A')).toEqual([{ exercise: '5 kg', why: 'unused' }])
    expect(left('add 5 kg to bench and 10 to squat', [], {}, add(5))).toEqual([{ exercise: '10', why: 'unused' }])
    expect(left('all weights down to 60%')).toEqual([{ exercise: '60%', why: 'unused' }])
    expect(left('3 days, bench 60-65 kg', [], { changes: false })).toEqual([{ exercise: '60 to 65 kg', why: 'notNow' }])
  })
  it('is named with the reason when it was not allowed', () => {
    expect(left('my shoulder hurts, add 5 kg to bench')).toEqual([{ exercise: '5 kg', why: 'careful' }])
  })
  it('is not named when it was used, was refused, is explained or is no training weight', () => {
    expect(left('add 5 kg to bench', [], {}, add(5))).toEqual([])
    expect(left('bench 60-65 kg', [], {}, set(65))).toEqual([])
    expect(left('take 5 kg off bench', [], {}, add(5))).toEqual([{ exercise: 'Bench Press', why: 'unclear' }])
    expect(left('add 5 kg to bench', ['5 kg more on bench'])).toEqual([])
    expect(left('not 90 on bench')).toEqual([])
    expect(left("I'm 80 kg, 3 days, 40 minutes, bench 3x8", [], { changes: false })).toEqual([])
  })
})

describe('what holds after Apply', () => {
  const raise = { text: 'add 5 kg to overhead press', gym: 'kg' } as const
  it.each(Object.values(PLAN_ADVICE))('a plan named "%s" is not made heavier', (advice) => {
    expect(mustNotRaise({ ...raise, about: [`${advice}: Easy week`] })).toBe(true)
    // The name was changed since; the description still says it.
    expect(mustNotRaise({ ...raise, about: ['My week', `${advice.toUpperCase()}. Easy.`] })).toBe(true)
  })
  it('knows every advice that the rules put in a name', () => {
    const names = [...PLAN_SAFETY_RULES.matchAll(/start "name" with "([^"]+)"/g)].map((match) => match[1]!)
    expect(names).toHaveLength(5)
    for (const name of names) expect(mustNotRaise({ ...raise, about: [name] }), name).toBe(true)
  })
  it.each(['先看医生：轻松一周', 'See your physio first: Easy week'])('and other wordings: %s', (name) =>
    expect(mustNotRaise({ ...raise, about: [name] })).toBe(true)
  )
  it('holds for an age under 18 in the profile', () => {
    expect(mustNotRaise({ ...raise, minor: true })).toBe(true)
    expect(mustNotRaise({ ...raise, minor: false, about: ['Push Pull Legs', null] })).toBe(false)
  })
})

describe('more words for pain and age', () => {
  it.each([
    'my shoulder is sore',
    'slipped disc',
    'I pulled my hamstring',
    '肩膀不舒服',
    '腰椎间盘突出',
    "I'm 16, squat 100 kg",
    "I'm 16 squat 100 kg",
    '16 year old here',
    '16yo, bench 60',
    'age 15',
    '我16岁想练深蹲',
    '高中生',
    'still in high school',
  ])('%s', (text) => expect(mustNotRaise({ text, gym: 'kg' })).toBe(true))
  it.each([
    "I'm 16 weeks into this plan",
    'I am 15 kg heavier than last year',
    "I'm 62, bench 60",
    'pulled the pull day forward',
    "I'm 5'10",
    'bench 16 kg',
    "I've trained for 10 years",
    'I am 16-20 reps on curls',
  ])('not: %s', (text) => expect(mustNotRaise({ text, gym: 'kg' })).toBe(false))
})

it('reads the longest request in no time', () => {
  for (const part of ['bench to 60 kg ', 'add 5 to a the ', 'not to at by ', "i'm about only "]) {
    const started = performance.now()
    saidAmounts(part.repeat(1000).slice(0, 1000), { changes: true, exercises: ['Pec Deck'] })
    expect(performance.now() - started, part).toBeLessThan(500)
  }
})

/** A new plan, with a reply that sets every amount in the request as a weight. */
const asked = (text: string, values: number[], gym: GymUnit = 'kg') => {
  const weigher = createWeigher({ text, gym, changes: false })
  const weights = values.map((value, i) => weigher.weigh(`Lift ${i}`, set(value), null))
  weigher.finish()
  return { weights: weights.map((kg) => kg && Number(kg.toFixed(1))), notes: weigher.notes }
}

describe('a new plan takes only a weight that is lifted now', () => {
  it.each<[string, number, string]>([
    ['3 days a week, cut from 90 kg to 80 kg with squats', 80, '90 to 80 kg'],
    ['bench 100 kg by summer, 3 days a week', 100, '100 kg'],
    ['used to squat 140 kg, 5 years off, 3 days', 140, '140 kg'],
    ['get down to 75 kg with squats and rows', 75, '75 kg'],
    ['bulk to 85 kg with bench and squats', 85, '85 kg'],
    ['my brother squats 140 kg', 140, '140 kg'],
    // The same, spread over the sentence.
    ['squat 140 kg, 5 years off', 140, '140 kg'],
    ['bench 100 kg, by summer', 100, '100 kg'],
    ['by summer, bench 100 kg', 100, '100 kg'],
    ['I want to bench 100 kg and squat 140 kg', 140, '140 kg'],
    ['goals: bench 100 kg, squat 140 kg', 140, '140 kg'],
    ['My goals:\nbench 100 kg\nsquat 140 kg', 140, '140 kg'],
    ['my brother is strong, squats 140 kg', 140, '140 kg'],
    ['two years ago, squat 140 kg', 140, '140 kg'],
    ['goal: bench 100 kg', 100, '100 kg'],
    ['I can squat 100 kg', 100, '100 kg'],
    ['80 kg with squats', 80, '80 kg'],
    // Words that no list knows.
    ['dreaming of a 100 kg bench', 100, '100 kg'],
    ['bench 100 kg before my wedding', 100, '100 kg'],
    ['squat 140 kg back in college', 140, '140 kg'],
    ['3 days, squat 100 kg back then', 100, '100 kg'],
    ['back then, squat 100 kg', 100, '100 kg'],
    ['bench 100 kg in 8 weeks', 100, '100 kg'],
    ['train for a 100 kg bench', 100, '100 kg'],
    ['squat 100 kg?', 100, '100 kg'],
    ['bench between 60 and 65 kg', 60, '60'],
    ['bench 60-65 kg', 65, '60 to 65 kg'],
    ['squat from 60 to 80 kg', 80, '60 to 80 kg'],
    ['bench max 100 kg', 100, '100 kg'],
  ])('%s', (text, value, name) => {
    const { weights, notes } = asked(text, [value])
    expect(weights).toEqual([null])
    // By the amount, once, and also when the reply leaves it out.
    expect(notes).toContainEqual({ exercise: name, why: 'notNow' })
    expect(notes.filter((note) => note.exercise === name)).toHaveLength(1)
    expect(notes.map((note) => note.why)).not.toContain('notSaid')
    expect(asked(text, []).notes).toContainEqual({ exercise: name, why: 'notNow' })
  })

  it.each<[string, number[]]>([
    ['I squat 100 kg', [100]],
    ['squat 80 kg', [80]],
    ['I weigh 80 kg and squat 100 kg', [100]],
    ['60 kg bench, 100 kg squat', [60, 100]],
    ['Current lifts: squat 100 kg, bench 60 kg, row 50 kg', [100, 60, 50]],
    ['my bench is 60 kg and my squat is at 100 kg', [60, 100]],
    ["I'm currently squatting 100 kg for 5 reps", [100]],
    ['I usually bench 60 kg for 3x8', [60]],
    ['build muscle, 4 days a week, bench 60 kg, squat 90 kg, deadlift 120 kg', [60, 90, 120]],
    ['I want to build muscle. I bench 60 kg', [60]],
    ['3 day plan with bench at 60 kg', [60]],
    ['I want a 3 day plan with bench 60 kg', [60]],
    ['make a plan with 100 kg squats', [100]],
    ['bench: 60 kg\nsquat: 100 kg\nrow: 50 kg', [60, 100, 50]],
    ['- bench 60 kg\n- squat 100 kg', [60, 100]],
    ['lose 5 kg, 3 days, squat 60 kg', [60]],
    ['bench 3 sets of 8 with 60 kg', [60]],
    ['dumbbell press 20 kg per hand', [20]],
    ['everything at 20 kg', [20]],
    ['start with squats at 60 kg', [60]],
    ['all lifts 40 kg', [40]],
    ['beginner bench 40 kg', [40]],
    ['strength plan with squat 100 kg and deadlift 140 kg', [100, 140]],
    ['use 60 kg for bench and 80 kg for squat', [60, 80]],
    ['train for 45 minutes once a week, bench 60 kg', [60]],
    // What is said to be now holds beside a goal or the past.
    ['I squat 100 kg, want to squat 140 kg by summer', [100]],
    ['used to squat 140 kg, now squat 90 kg', [90]],
  ])('%s', (text, values) => expect(asked(text, values).weights).toEqual(values))

  it('takes pounds as they are typed', () => {
    const { weights, notes } = asked(
      '3 day full body. squat 185 lb, bench 135 lb, row 95, all 3x5',
      [185, 135, 95],
      'lb'
    )
    expect(weights).toEqual([83.9, 61.2, 43.1])
    expect(notes).toEqual([])
  })

  it.each(['I weigh 80 kg, 3 days with squats', "I'm 80 kg, beginner", 'lose 10 kg, 3 days'])(
    'says nothing about a body weight that nothing came of: %s',
    (text) => expect(asked(text, []).notes).toEqual([])
  )
})

// Only English is read. Nothing is guessed: not the unit, and not the pounds of who trains in lb.
describe('an amount in another language', () => {
  it.each<[string, unknown]>([
    ['深蹲80公斤', set(80, 'kg')],
    ['bench 80公斤', set(80, 'kg')],
    ['bench 80 кг', set(80)],
    ['所有重量降到60%', percent(60)],
    ['深蹲加5 kg', add(5)],
  ])('is never stored: %s', (text, change) => {
    expect(weigh(text, change, 100, { gym: 'lb', exercises: ['深蹲'] })).toEqual([100, 'notSaid'])
    expect(fresh(text, change, { gym: 'lb', exercises: ['深蹲'] })[0]).toBeNull()
  })
})

describe('pain: a part of the body and what is wrong with it', () => {
  it.each([
    'knee problems',
    'I have a bad back',
    'my lower back is messed up',
    'threw my back out',
    'shoulder impingement',
    'trouble with my left knee',
    'torn meniscus',
    'issues with my hip',
    'my knee swelled up',
    'I broke my wrist',
    'dislocated shoulder',
    'I have a hernia',
  ])('%s', (text) => {
    expect(mustNotRaise({ text: `${text}, add 5 kg to squat`, gym: 'kg' })).toBe(true)
  })

  it.each([
    'add 5 kg to back squat',
    'back squat is no problem, add 5 kg',
    'go back to 60 kg on bench',
    'stiff leg deadlift 5 kg more',
    'I broke my back squat PR, add 5 kg',
    'bad leg day, add 5 kg to squat',
    'swap back day and leg day',
    "I'm ten weeks in, add 5 kg",
  ])('nothing wrong: %s', (text) => expect(mustNotRaise({ text, gym: 'kg' })).toBe(false))
})

describe('a weight stays on the lift it was named for', () => {
  const NAMES = [
    'Bench Press',
    'Incline Bench Press',
    'Incline Dumbbell Press',
    'Overhead Press',
    'Barbell Row',
    'Pull-ups',
    'Lat Pulldown',
    'Dumbbell Curl',
    'Back Squat',
    'Romanian Deadlift',
    'Calf Raises',
    'Lateral Raises',
    'Triceps Pushdown',
  ]
  /** What becomes of an amount on each of these exercises: whether it lands there. */
  const lands = (text: string, change: Record<string, unknown>, exercises = NAMES, changes = true) => {
    const weigher = createWeigher({ text, gym: 'kg', exercises, changes })
    return exercises.filter((name) => weigher.weigh(name, change, changes ? 50 : null) !== (changes ? 50 : null))
  }

  it.each<[string, Record<string, unknown>, string[]]>([
    ['add 2.5 kg to squats', add(2.5), ['Back Squat']],
    ['add 5 kg to bench', add(5), ['Bench Press', 'Incline Bench Press', 'Incline Dumbbell Press']],
    ['bench 80 and squat 100', set(80), ['Bench Press', 'Incline Bench Press', 'Incline Dumbbell Press']],
    ['bench 80 and squat 100', set(100), ['Back Squat']],
    ['bench 80 squat 100', set(80), ['Bench Press', 'Incline Bench Press', 'Incline Dumbbell Press']],
    ['80 kg bench 100 kg squat', set(100), ['Back Squat']],
    ['bench 80, incline bench 60', set(80), ['Bench Press']],
    ['bench 80, incline bench 60', set(60), ['Incline Bench Press', 'Incline Dumbbell Press']],
    ['overhead press 40', set(40), ['Overhead Press']],
    ['ohp 40', set(40), ['Overhead Press']],
    ['rdl 90', set(90), ['Romanian Deadlift']],
    ['barbell squat 90', set(90), ['Back Squat']],
    ['pull ups with 10 kg', set(10), ['Pull-ups']],
    ['calf raises 60 kg, lateral raises 10 kg', set(10), ['Lateral Raises']],
    [
      'add 5 kg to bench, squat and rows',
      add(5),
      ['Bench Press', 'Incline Bench Press', 'Incline Dumbbell Press', 'Barbell Row', 'Back Squat'],
    ],
    ['increase squat and row by 5 kg', add(5), ['Barbell Row', 'Back Squat']],
    ['add 5 kg to row and squat 100', set(100), ['Back Squat']],
    ['add 5 kg to row and squat 100', add(5), ['Barbell Row']],
    ['squat not 90 but 80', set(80), ['Back Squat']],
    ['take squat from 50 to 60 kg', set(60), ['Back Squat']],
    ['take 5 kg off squat', add(-5), ['Back Squat']],
    // No exercise has this name, but one is for the same muscle.
    ['tricep extensions 25', set(25), ['Triceps Pushdown']],
  ])('%s, with %o on every exercise', (text, change, names) => expect(lands(text, change)).toEqual(names))

  it.each<[string, Record<string, unknown>]>([
    ['add 5 kg to everything', add(5)],
    ['raise everything but bench by 5 kg', add(5)],
    ['add 5 kg to all lifts', add(5)],
    ['add 5 kg to legs', add(5)],
    ['add 5 kg', add(5)],
    ['5 kg more', add(5)],
    // Not known for certain here: the preview shows it.
    ['add 5 kg to snatches', add(5)],
  ])('no one lift is named: %s', (text, change) => expect(lands(text, change)).toEqual(NAMES))

  it('holds for a correction, too', () => {
    const weigher = createWeigher({ text: 'make that 85', earlier: ['bench 90 kg'], gym: 'kg', exercises: NAMES })
    expect(weigher.weigh('Back Squat', set(85), 50)).toBe(50)
    expect(weigher.weigh('Bench Press', set(85), 90)).toBe(85)
  })

  it('names what was refused, in a new plan as well', () => {
    const names = ['Bench Press', 'Back Squat']
    for (const changes of [true, false]) {
      const weigher = createWeigher({ text: 'bench 80 kg and squat 100 kg', gym: 'kg', exercises: names, changes })
      expect(weigher.weigh('Bench Press', set(100, 'kg'), null)).toBeNull()
      expect(weigher.weigh('Back Squat', set(80, 'kg'), null)).toBeNull()
      weigher.finish()
      expect(weigher.notes).toEqual([
        { exercise: 'Bench Press', why: 'otherLift' },
        { exercise: 'Back Squat', why: 'otherLift' },
        { exercise: '80 kg', why: 'unused' },
        { exercise: '100 kg', why: 'unused' },
      ])
    }
  })
})

describe('numbers and words of the third review', () => {
  it.each<[string, unknown, number]>([
    ['calf raise to 45 kg', set(45, 'kg'), 45],
    ['lateral raise 45', set(45), 45],
    ['raise calf raise to 45', set(45), 45],
    ['reduce lateral raise by 5 kg', add(-5), 95],
    ['make leg day heavier by 5 kg', add(5), 105],
    ['leg day 5 kg heavier', add(5), 105],
  ])('"raise" in a name is not heavier, and a leg day is for the legs: %s', (text, change, kg) =>
    expect(weigh(text, change, 100)).toEqual([kg, null])
  )

  it.each<[string, unknown]>([
    ['calf raises 3x40', set(40)],
    ['plank 1x60', set(60)],
    ['squat at 180 lb bw', set(180, 'lb')],
  ])('is no weight: %s', (text, change) => {
    expect(weigh(text, change, 70)[0]).toBe(70)
    expect(fresh(text, change)[0]).toBeNull()
  })

  it('still reads a weight after sets and reps', () => {
    expect(weigh('bench 3x8x60', set(60), 70)).toEqual([60, null])
    expect(weigh('bench 100x5', set(100), 70)).toEqual([100, null])
  })
})
