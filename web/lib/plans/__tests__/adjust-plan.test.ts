import { describe, expect, it } from 'vitest'
import { adjustmentMessage, exerciseKey, reconcileWeek } from '../adjust-plan'
import { planChanges } from '../plan-changes'
import { fitsPlanLimits } from '../plan-limits'
import type { PlanDay, PlanExercise } from '../types'

const ex = (
  name: string,
  weight: number | null = null,
  sets: number | null = 3,
  min: number | null = 8,
  max: number | null = 12
): PlanExercise => ({
  name,
  sets,
  reps_min: min,
  reps_max: max,
  weight,
})
const train = (name: string, ...exercises: PlanExercise[]): PlanDay => ({ name, rest_day: false, exercises })
const rest = (): PlanDay => ({ name: 'Rest', rest_day: true, exercises: [] })

const week = (): PlanDay[] => [
  train('Push', ex('Bench Press', 60), ex('Overhead Press', 35), ex('Dips')),
  rest(),
  train('Legs', ex('Squat', 100, 5, 5, 5), ex('Leg Press', 140)),
  rest(),
  train('Full', ex('Squat', 80), ex('Row', 50)),
  rest(),
  rest(),
]

const LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
type ReplyExercise = {
  id?: string | null
  name?: string
  sets?: unknown
  reps_min?: unknown
  reps_max?: unknown
  weight?: number
}
type ReplyDay = { day?: string; name?: string; rest_day?: boolean; exercises?: ReplyExercise[] }

/** The reply a well-behaved model gives: the week as it was sent. */
const echo = (): ReplyDay[] =>
  week().map((day, d) => ({
    day: LABELS[d],
    name: day.name,
    rest_day: day.rest_day,
    exercises: day.exercises.map((e, i) => ({
      id: `${LABELS[d]!.slice(0, 3)}${i + 1}`,
      name: e.name,
      sets: e.sets,
      reps_min: e.reps_min,
      reps_max: e.reps_max,
    })),
  }))
const withoutIds = (days: ReplyDay[]): ReplyDay[] =>
  days.map((day) => ({ ...day, exercises: day.exercises?.map((e) => ({ ...e, id: undefined })) }))
const weights = (day: PlanDay) => day.exercises.map((e) => [e.name, e.weight])

describe('the message', () => {
  it('carries every day, exercise and weight, the original request and the new one', () => {
    const text = adjustmentMessage({ name: 'PPL', aiPrompt: 'get strong', days: week() }, 'swap leg day')!
    const sent = JSON.parse(text.split('\n')[0]!.replace('Current plan: ', ''))
    expect(sent.days).toHaveLength(7)
    expect(sent.days[2].exercises[0]).toEqual({
      id: 'Wed1',
      name: 'Squat',
      sets: 5,
      reps_min: 5,
      reps_max: 5,
      weight_kg: 100,
    })
    expect(text).toContain('Original request: get strong')
    expect(text).toContain('Adjustment request: swap leg day')
  })

  it('is refused when the week is far too long', () => {
    const days = week()
    days[0]!.exercises = Array.from({ length: 400 }, (_, i) => ex(`Exercise number ${i}`))
    expect(adjustmentMessage({ name: 'Huge', days }, 'less')).toBeNull()
  })
})

describe('matching the reply to the current week', () => {
  it.each([
    ['with ids', echo()],
    ['without ids', withoutIds(echo())],
  ])('returns an unchanged week exactly, %s', (_how, reply) => {
    expect(reconcileWeek(week(), reply)).toEqual(week())
  })

  it('keeps the weights around a replaced exercise, and gives the new one none', () => {
    const reply = echo()
    reply[0]!.exercises![1] = { id: null, name: 'Incline Press', sets: 4, reps_min: 6, reps_max: 8, weight: 77 }
    const result = reconcileWeek(week(), reply)!
    expect(weights(result[0]!)).toEqual([
      ['Bench Press', 60],
      ['Incline Press', null],
      ['Dips', null],
    ])
    expect(result.slice(1)).toEqual(week().slice(1))
  })

  it('ignores weights in the reply', () => {
    const reply = echo()
    reply[0]!.exercises!.forEach((e) => (e.weight = 999))
    expect(reconcileWeek(week(), reply)).toEqual(week())
  })

  it('renamed: respelling keeps the exercise and its weight, another name does not', () => {
    const reply = echo()
    reply[0]!.exercises![0]!.name = 'bench-press'
    reply[0]!.exercises![1]!.name = 'Dumbbell Shoulder Press' // still sent under Mon2
    expect(weights(reconcileWeek(week(), reply)![0]!)).toEqual([
      ['Bench Press', 60],
      ['Dumbbell Shoulder Press', null],
      ['Dips', null],
    ])
  })

  it.each([
    ['with ids', echo()],
    ['without ids', withoutIds(echo())],
  ])('reordered: weights follow their exercise, %s', (_how, reply) => {
    reply[0]!.exercises!.reverse()
    expect(weights(reconcileWeek(week(), reply)![0]!)).toEqual([
      ['Dips', null],
      ['Overhead Press', 35],
      ['Bench Press', 60],
    ])
  })

  it('reordered: two days that swap an exercise of the same name keep each weight, by id', () => {
    const reply = echo()
    const [wed, fri] = [reply[2]!.exercises!, reply[4]!.exercises!]
    ;[wed[0], fri[0]] = [fri[0]!, wed[0]!]
    const result = reconcileWeek(week(), reply)!
    expect(result[2]!.exercises[0]).toEqual(ex('Squat', 80))
    expect(result[4]!.exercises[0]).toEqual(ex('Squat', 100, 5, 5, 5))
  })

  it('moved to another day without ids: keeps the weight only when there is no doubt', () => {
    const reply = withoutIds(echo())
    const [squat, legPress] = reply[2]!.exercises!
    reply[2]!.exercises = []
    reply[4]!.exercises = []
    reply[1] = { day: 'Tuesday', name: 'Legs', rest_day: false, exercises: [{ ...squat, sets: 4 }, legPress!] }
    // Squat was 100 kg on one day and 80 kg on the other, and matches neither.
    expect(weights(reconcileWeek(week(), reply)![1]!)).toEqual([
      ['Squat', null],
      ['Leg Press', 140],
    ])
  })

  it('dropped: an exercise left out is gone, and nothing else changes', () => {
    const reply = echo()
    reply[0]!.exercises!.splice(0, 1)
    const result = reconcileWeek(week(), reply)!
    expect(weights(result[0]!)).toEqual([
      ['Overhead Press', 35],
      ['Dips', null],
    ])
    expect(result.slice(1)).toEqual(week().slice(1))
  })

  it('duplicated: a plain copy is dropped, one with other numbers stays without a weight', () => {
    const reply = echo()
    const bench = reply[0]!.exercises![0]!
    reply[0]!.exercises!.push({ ...bench }, { ...bench, id: null, sets: 2, reps_min: 15, reps_max: 20 })
    expect(reconcileWeek(week(), reply)![0]!.exercises).toEqual([
      ...week()[0]!.exercises,
      ex('Bench Press', null, 2, 15, 20),
    ])
  })

  it('duplicated: an id used again on another day does not copy the weight', () => {
    const reply = echo()
    reply[3] = { day: 'Thursday', name: 'Extra', rest_day: false, exercises: [{ ...reply[0]!.exercises![0]! }] }
    const result = reconcileWeek(week(), reply)!
    expect(weights(result[0]!)[0]).toEqual(['Bench Press', 60])
    expect(weights(result[3]!)).toEqual([['Bench Press', null]])
  })

  it('keeps two entries of one exercise in a day apart', () => {
    const current = week()
    current[0] = train('Push', ex('Bench Press', 80), ex('Bench Press', 60))
    const reply = withoutIds(echo())
    reply[0]!.exercises = current[0]!.exercises.map(({ name, sets, reps_min, reps_max }) => ({
      name,
      sets,
      reps_min,
      reps_max,
    })) as ReplyExercise[]
    expect(reconcileWeek(current, reply)).toEqual(current)
  })

  it('changes sets and reps when asked, and keeps unusual or missing numbers that were not', () => {
    const current = week()
    current[0] = train('Push', ex('Bench Press', 60), ex('Plank', null, 3, 60, 90), ex('Dips', null, null, null, null))
    const reply = echo()
    reply[0]!.exercises = [
      { id: 'Mon1', name: 'Bench Press', sets: 2, reps_min: 15 },
      { id: 'Mon2', name: 'Plank', sets: 3, reps_min: 60, reps_max: 90 },
      { id: 'Mon3', name: 'Dips', sets: null, reps_min: null, reps_max: null },
    ]
    expect(reconcileWeek(current, reply)![0]!.exercises).toEqual([
      ex('Bench Press', 60, 2, 15, 15),
      current[0]!.exercises[1],
      current[0]!.exercises[2],
    ])
  })

  it('does not cut a kept exercise down to the limits for new ones', () => {
    const current = week()
    current[0] = train('Core', ex('Plank', null, 3, 60, 90), ex('Push-up', null, 10, 60, 60))
    const reply = echo()
    reply[0]!.exercises = [
      { id: 'Mon1', name: 'Plank', sets: '3', reps_min: '60', reps_max: 120 },
      { id: 'Mon2', name: 'Push-up', sets: 12, reps_min: 9999, reps_max: 9999 },
    ]
    expect(reconcileWeek(current, reply)![0]!.exercises).toEqual([
      ex('Plank', null, 3, 60, 120),
      ex('Push-up', null, 12, 300, 300),
    ])
  })

  it('keeps exercises added to a rest day that is still marked as rest', () => {
    const reply = echo()
    reply[1] = {
      day: 'Tuesday',
      name: 'Rest',
      rest_day: true,
      exercises: [{ id: null, name: 'Plank', sets: 3, reps_min: 8, reps_max: 12 }],
    }
    const result = reconcileWeek(week(), reply)!
    expect(result[1]).toEqual(train('Training day 2', ex('Plank')))
    expect(result[2]).toEqual(week()[2])
  })

  it('makes a training day rest when the reply marks it so, also with its exercises still listed', () => {
    const reply = echo()
    reply[2] = { ...reply[2]!, name: 'Rest', rest_day: true }
    const result = reconcileWeek(week(), reply)!
    expect(result[2]).toEqual(rest())
    expect(planChanges(week(), result)[2]).toMatchObject({
      nowRest: true,
      changes: [
        { kind: 'removed', exercise: { name: 'Squat' } },
        { kind: 'removed', exercise: { name: 'Leg Press' } },
      ],
    })
  })

  it('takes a day marked as rest without a list as rest', () => {
    const reply = echo()
    reply[2] = { day: 'Wednesday', rest_day: true }
    expect(reconcileWeek(week(), reply)![2]).toEqual(rest())
  })

  it('keeps days the reply left out or did not finish', () => {
    const reply = echo().filter((_, i) => i === 0 || i === 2)
    reply[0]!.exercises!.pop()
    delete reply[1]!.exercises
    const result = reconcileWeek(week(), reply)!
    expect(result[0]!.exercises).toHaveLength(2)
    expect(result.slice(1)).toEqual(week().slice(1))
  })

  it('puts days in weekday order, whatever order they came in', () => {
    expect(reconcileWeek(week(), echo().reverse())).toEqual(week())
  })

  it.each<[string, unknown]>([
    ['no list', null],
    ['an empty list', []],
    [
      'five days without weekdays',
      echo()
        .slice(0, 5)
        .map((d) => ({ ...d, day: undefined })),
    ],
    ['one weekday twice', echo().map((d, i) => (i === 1 ? { ...d, day: 'Monday' } : d))],
    ['nothing to train', echo().map((d) => ({ ...d, rest_day: true, exercises: [] }))],
  ])('refuses a reply with %s', (_what, reply) => {
    expect(reconcileWeek(week(), reply)).toBeNull()
  })

  it('cuts names and lists that are too long to what can be stored', () => {
    const reply = echo()
    reply[0]!.name = 'Push and pull '.repeat(20)
    reply[0]!.exercises!.push({ name: 'Curl '.repeat(50) })
    reply[4]!.exercises!.push(...Array.from({ length: 120 }, (_, i) => ({ name: `Exercise ${i}` })))
    const now = reconcileWeek(week(), reply)!
    expect(fitsPlanLimits(now, week())).toBe(true)
    expect(now[0]!.exercises.map((e) => e.name.slice(0, 11))).toEqual([
      'Bench Press',
      'Overhead Pr',
      'Dips',
      'Curl Curl C',
    ])
    expect(now[4]!.exercises).toHaveLength(100)
    expect(weights(now[4]!).slice(0, 2)).toEqual([
      ['Squat', 80],
      ['Row', 50],
    ])
  })

  it('survives junk inside a reply', () => {
    const reply = echo() as unknown[]
    ;(reply[0] as ReplyDay).exercises = [null, 'Bench', { name: 7 }, { id: 'Mon1' }] as never
    expect(reconcileWeek(week(), reply)![0]!.exercises).toEqual([ex('Bench Press', 60)])
  })
})

it('tells exercises apart by letters and digits in any script', () => {
  expect(exerciseKey('Pull-Up')).toBe(exerciseKey('pullup'))
  expect(exerciseKey('深蹲')).not.toBe(exerciseKey('卧推'))
})
