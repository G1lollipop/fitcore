import { describe, expect, it } from 'vitest'
import type { GymUnit } from '@/lib/units'
import { createWeigher, mustNotRaise, saidWeights, type WeightWords } from '../said-weights'

const LB = 0.45359237
const said = (text: string) => saidWeights(text).map(({ value, unit }) => (unit ? `${value} ${unit}` : value))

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
    ['深蹲加两公斤半', ['2.5 kg']],
    ['卧推六十公斤,深蹲一百二十斤', ['60 kg', '120 jin']],
    ['硬拉一百二', [120]],
    ['划船加十磅', ['10 lb']],
    ['全部减百分之十', ['10 percent']],
    ['深蹲加二点五千克', ['2.5 kg']],
    ['推举20，弯举10公斤', [20, '10 kg']],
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
    ['周六加一天有氧,30分钟', []],
    ['周二少做两组', []],
    ['I am 16 years old', []],
  ])('leaves out sets, reps, days and minutes: %s', (text, expected) => expect(said(text)).toEqual(expected))

  it.each([
    'I weigh 80 kg',
    'gain 10 kg muscle in a month',
    '我体重70公斤',
    'my bench max is 100 kg',
    'I have 20 kg dumbbells at home',
    'hotel gym only has dumbbells up to 20 kg',
    '哑铃最重20公斤',
  ])('leaves out a weight that is not one to train with: %s', (text) => expect(said(text)).toEqual([]))
})

const weigh = (
  text: string,
  change: unknown,
  was: number | null,
  { before = null, ...words }: Partial<WeightWords> & { before?: number | null } = {}
) => {
  const weigher = createWeigher({ text, gym: 'kg', ...words })
  const kg = weigher.weigh('Lift', change, was, before)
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
    ['卧推八十斤', set(80), 30, 'kg', 40],
    ['加五斤', add(5), 60, 'kg', 62.5],
    ['10% less', percent(-10), 70, 'kg', 62.5],
    ['10% more', percent(10), 14, 'kg', 15],
    ['10% less', percent(-10), lb(155) , 'lb', lb(140)],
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
    expect(weigh('make that 5', add(5, { instead: true }), 92.5, { before: 90 })).toEqual([95, null])
    expect(weigh('and 5 more', add(5), 92.5, { before: 90 })).toEqual([97.5, null])
  })

  it.each<[string, unknown, number | null, string]>([
    ['make bench lighter', add(-5), 70, 'notSaid'],
    ['add 2.5 kg', set(92.5), 90, 'notSaid'],
    ['add 2.5 kg', { op: 'double', value: 2.5 }, 90, 'notSaid'],
    ['lat pulldown 3x8', set(8), 55, 'notSaid'],
    ['bench 10%', set(10), 70, 'notSaid'],
    ['add 5', percent(5), 70, 'notSaid'],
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
    '膝盖疼,深蹲加5公斤',
    '腰拉伤了,硬拉加5公斤',
    "I'm pregnant, add 5 kg",
    'I am 15, add 5 kg',
  ])('never raise a weight: %s', (text) => {
    expect(weigh(text, add(5), 60)).toEqual([60, 'careful'])
    expect(weigh(text, set(5), null)).toEqual([null, 'careful'])
  })

  it('still let it go down', () => {
    expect(weigh('my knee hurts, take 10 kg off squats', add(-10), 90)).toEqual([80, null])
  })

  it('hold for the whole review, and a condition for as long as the plan names it', () => {
    const words: WeightWords = { text: 'add 5 kg to everything', gym: 'kg' }
    expect(mustNotRaise(words)).toBe(false)
    expect(mustNotRaise({ ...words, earlier: ['my shoulder hurts'] })).toBe(true)
    expect(mustNotRaise({ ...words, goal: '3 days, I am pregnant' })).toBe(true)
    expect(mustNotRaise({ ...words, planName: 'Check with your doctor first: Gentle week' })).toBe(true)
    // A sore knee months ago is over some time.
    expect(mustNotRaise({ ...words, goal: '3 days, my knee hurts' })).toBe(false)
  })

  it('do not hear pain in ordinary words', () => {
    for (const text of ['add 5 kg to the paint-can carry', '拉伸加5公斤', 'I want to train harder, add 5 kg']) {
      expect(mustNotRaise({ text, gym: 'kg' })).toBe(false)
    }
  })
})
