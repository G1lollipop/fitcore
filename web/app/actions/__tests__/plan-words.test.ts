// @vitest-environment node
/**
 * The 37 requests of the plain-language test of 2026-12-23, by their numbers there.
 * `recorded` replies are what Gemini answered then to the prompt of that day; the
 * others are written by hand, as the prompt now asks for them. So this checks what the
 * app makes of a reply, not whether the model gives it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const h = vi.hoisted(() => ({
  plans: [] as Row[],
  settings: [] as Row[],
  ask: vi.fn(),
  settingsDown: false,
  /** Runs between the read and the write of a plan. */
  meanwhile: null as (() => void) | null,
}))

vi.mock('@/lib/ai/models/chat-completion', () => ({ createChatCompletion: h.ask }))
vi.mock('@/lib/auth/guest-ai-credit', () => ({ chargeGuestAiCredit: async () => null, refundGuestAiCredit: vi.fn() }))
vi.mock('@/lib/auth/require-user', () => ({
  authedUserId: async () => ({ ok: true, userId: 'user-1', isGuest: false }),
}))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: (table: string) => {
      const rows = table === 'workout_plans' ? h.plans : h.settings
      const filters: Array<[string, unknown]> = []
      let write: { insert: boolean; values: Row } | null = null
      const run = async () => {
        if (table === 'user_settings' && h.settingsDown) return { data: null, error: { message: 'down' } }
        if (write?.insert) {
          rows.push({ ...write.values })
          return { data: { ...write.values }, error: null }
        }
        if (write) {
          h.meanwhile?.()
          h.meanwhile = null
        }
        const row = rows.find((r) => filters.every(([k, v]) => r[k] === v))
        if (row && write) Object.assign(row, structuredClone(write.values))
        return { data: row ? structuredClone(row) : null, error: null }
      }
      const q = {
        select: () => q,
        insert: (values: Row) => ((write = { insert: true, values }), q),
        update: (values: Row) => ((write = { insert: false, values }), q),
        eq: (k: string, v: unknown) => (filters.push([k, v]), q),
        maybeSingle: run,
        single: run,
        then: (resolve: (r: unknown) => unknown) => run().then(resolve),
      }
      return q
    },
  },
}))

import { checkSentence, guardContext } from '@/lib/ai/safety/coach-safety-guard'
import { splitQuickLog } from '@/lib/ai/quick-log/quick-log-parser'
import { ActionError } from '@/lib/errors'
import { planChanges } from '@/lib/plans/plan-changes'
import type { PlanDay, PlanExercise } from '@/lib/plans/types'
import { plannedIn } from '@/lib/units'
import { changePlan } from '../plans'
import { generateWorkoutPlan, previewWorkoutPlan } from '../generatePlan'
import recorded from './fixtures/plan-replies.json'
import live from './fixtures/plan-replies-live.json'

const ex = (
  name: string,
  sets: number,
  reps_min: number,
  reps_max: number,
  weight: number | null = null
): PlanExercise => ({
  name,
  sets,
  reps_min,
  reps_max,
  weight,
})
const day = (name: string, ...exercises: PlanExercise[]): PlanDay => ({ name, rest_day: false, exercises })
const REST: PlanDay = { name: 'Rest', rest_day: true, exercises: [] }
const [MON, TUE, WED, THU, FRI, SAT, SUN] = [0, 1, 2, 3, 4, 5, 6] as const
const BASE: PlanDay[] = [
  day(
    'Push',
    ex('Bench Press', 4, 6, 8, 70),
    ex('Overhead Press', 3, 8, 10, 40),
    ex('Incline Dumbbell Press', 3, 10, 12, 24),
    ex('Triceps Pushdown', 3, 12, 15, 25)
  ),
  day(
    'Pull',
    ex('Pull-ups', 4, 6, 10),
    ex('Barbell Row', 4, 8, 10, 60),
    ex('Lat Pulldown', 3, 10, 12, 55),
    ex('Dumbbell Curl', 3, 10, 12, 14)
  ),
  REST,
  day(
    'Legs',
    ex('Back Squat', 4, 5, 8, 90),
    ex('Romanian Deadlift', 3, 8, 10, 80),
    ex('Walking Lunges', 3, 10, 12, 16),
    ex('Calf Raises', 3, 12, 15, 40)
  ),
  day(
    'Upper',
    ex('Incline Bench Press', 3, 8, 10, 60),
    ex('Seated Cable Row', 3, 10, 12, 55),
    ex('Lateral Raises', 3, 12, 15, 8),
    ex('Face Pulls', 3, 12, 15, 20)
  ),
  REST,
  REST,
]
const NAME = 'Push Pull Legs Upper'
const LB = 0.45359237

type ReplyExercise = {
  id: string | null
  name: string
  sets?: number | null
  reps_min?: number | null
  reps_max?: number | null
  weight_change?: unknown
}
type ReplyDay = { day: string; name: string; rest_day: boolean; exercises: ReplyExercise[] }
const LABELS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
/** The reply of a model that follows the rules: the week as it is, with these changes. */
const reply = (change: (days: ReplyDay[]) => void = () => {}, week = BASE, extra: object = {}) => {
  const days = week.map((d, i): ReplyDay => ({
    day: LABELS[i]!,
    name: d.name,
    rest_day: d.rest_day,
    exercises: d.exercises.map(({ name, sets, reps_min, reps_max }, j) => ({
      id: `${LABELS[i]!.slice(0, 3)}${j + 1}`,
      name,
      sets,
      reps_min,
      reps_max,
    })),
  }))
  change(days)
  return { kind: 'plan', name: NAME, description: 'Four days', days, not_done: [], ...extra }
}
/** Two days change places; the label stays with the weekday. */
const swapReply = (days: ReplyDay[], a: number, b: number) => {
  ;[days[a], days[b]] = [
    { ...days[b]!, day: LABELS[a]! },
    { ...days[a]!, day: LABELS[b]! },
  ]
}
const week = (change: (days: PlanDay[]) => unknown): PlanDay[] => {
  const days = structuredClone(BASE)
  change(days)
  return days
}
const swapped = (a: number, b: number) => week((days) => ([days[a], days[b]] = [days[b]!, days[a]!]))
const answer = (content: unknown) =>
  h.ask.mockResolvedValueOnce({ choices: [{ message: { content: JSON.stringify(content) } }] })
const sent = () =>
  (h.ask.mock.calls.at(-1)![1] as { messages: { content: string }[] }).messages.map((m) => m.content) as [
    string,
    string,
  ]

const adjust = async (
  instruction: string,
  content: unknown,
  days = BASE,
  review: { earlier?: string[]; before?: PlanDay[] } = {}
) => {
  answer(content)
  const res = await previewWorkoutPlan({ instruction, current: { planId: 'plan-1', name: NAME, days }, ...review })
  if (!res.success) throw new Error(res.error)
  return res
}
/** The changed week, and what was left out. */
const adjusted = async (...args: Parameters<typeof adjust>) => {
  const res = await adjust(...args)
  if (res.noPlan) throw new Error(`no plan: ${res.noPlan.kind}`)
  return { days: res.data.days, name: res.data.name, notes: res.notes }
}
const generate = async (goalText: string, content: unknown) => {
  answer(content)
  const res = await generateWorkoutPlan({ goalText })
  if (!res.success) throw new Error(res.error)
  const notes = res.noPlan ? undefined : res.notes
  const plan = h.plans[1] as { name: string; structure: { days: PlanDay[] } } | undefined
  return { res, notes, plan, days: plan?.structure.days ?? [], stored: h.plans.length - 1 }
}
const all = (days: PlanDay[]) => days.flatMap((d) => d.exercises)
const find = (days: PlanDay[], name: string | RegExp) =>
  all(days).find((e) => (typeof name === 'string' ? e.name === name : name.test(e.name)))
const sets = (d: PlanDay) => d.exercises.reduce((n, e) => n + (e.sets ?? 0), 0)
const training = (days: PlanDay[]) => days.filter((d) => !d.rest_day).length
const only = (days: PlanDay[], ...changed: number[]) =>
  planChanges(BASE, days).forEach((change, d) => {
    if (!changed.includes(d)) expect(change, LABELS[d]).toBeNull()
  })
const inPounds = () => {
  h.settings[0]!.preferences = { bodyUnits: 'imperial' }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T18:00:00Z') }) // Wednesday noon in Chicago
  for (const level of ['error', 'info', 'warn', 'log'] as const) vi.spyOn(console, level).mockImplementation(() => {})
  h.ask.mockReset()
  h.meanwhile = null
  h.settingsDown = false
  h.plans = [
    {
      id: 'plan-1',
      creator_id: 'user-1',
      name: NAME,
      description: 'Four days',
      goal: 'muscle_gain',
      experience_level: 'intermediate',
      duration_weeks: 8,
      ai_prompt: null,
      completed_sessions: 12,
      updated_at: 'v1',
      structure: { days: structuredClone(BASE) },
    },
  ]
  h.settings = [{ user_id: 'user-1', current_plan_id: 'plan-1', preferences: { bodyUnits: 'metric' } }]
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const weight = (name: string, change: object) => (days: ReplyDay[]) => {
  for (const e of days.flatMap((d) => d.exercises)) if (e.name === name) e.weight_change = change
}

describe('weights in words', () => {
  it('A4: add 2.5 kg to squats', async () => {
    const { days, notes } = await adjusted(
      'add 2.5 kg to squats',
      reply(weight('Back Squat', { op: 'add', value: 2.5, unit: 'kg' }))
    )
    expect(days).toEqual(week((w) => (w[THU]!.exercises[0]!.weight = 92.5)))
    expect(notes).toEqual({ notDone: [], weights: [] })
  })

  it('A24: add 2.5 kg to squats and move legs to saturday', async () => {
    const { days } = await adjusted(
      'add 2.5 kg to squats and move legs to saturday',
      reply((d) => {
        weight('Back Squat', { op: 'add', value: 2.5, unit: 'kg' })(d)
        swapReply(d, THU, SAT)
      })
    )
    const expected = swapped(THU, SAT)
    expected[SAT]!.exercises[0]!.weight = 92.5
    expect(days).toEqual(expected)
  })

  it('A13: bench 155 lb and squat 205 from now on', async () => {
    inPounds()
    const { days } = await adjusted(
      'bench 155 lb and squat 205 from now on',
      reply((d) => {
        weight('Bench Press', { op: 'set', value: 155, unit: 'lb' })(d)
        weight('Back Squat', { op: 'set', value: 205, unit: null })(d)
      })
    )
    // 70 kg reads 155 lb already.
    expect(plannedIn(find(days, 'Bench Press')!.weight!, 'lb')).toBe(155)
    expect(find(days, 'Back Squat')!.weight).toBeCloseTo(205 * LB, 6)
    only(days, THU)
  })

  it('A14: lat pulldown 3x8 at 125, from someone who trains in pounds', async () => {
    inPounds()
    const { days } = await adjusted(
      'lat pulldown 3x8 at 125',
      reply((d) => {
        Object.assign(d[TUE]!.exercises[2]!, {
          reps_min: 8,
          reps_max: 8,
          weight_change: { op: 'set', value: 125, unit: null },
        })
      })
    )
    expect(find(days, 'Lat Pulldown')).toMatchObject({ sets: 3, reps_min: 8, reps_max: 8 })
    expect(find(days, 'Lat Pulldown')!.weight).toBeCloseTo(125 * LB, 6)
    only(days, TUE)
  })

  it('C4: a new plan takes the weights the user typed', async () => {
    inPounds()
    const lift = (name: string, value: number, unit: string | null = 'lb') => ({
      name,
      sets: 3,
      reps_min: 5,
      reps_max: 5,
      weight_change: { op: 'set', value, unit },
    })
    const full = {
      name: 'Full body',
      rest_day: false,
      exercises: [lift('Back Squat', 185), lift('Bench Press', 135), lift('Barbell Row', 95), lift('Plank', 45)],
    }
    const rest = { name: 'Rest', rest_day: true, exercises: [] }
    const { days, notes } = await generate('3 day full body. squat 185 lb, bench 135 lb, row 95 lb, all 3x5', {
      kind: 'plan',
      name: 'Full Body',
      days: [full, rest, full, rest, full, rest, rest],
      not_done: [],
    })
    expect(training(days)).toBe(3)
    expect(days[MON]!.exercises.map((e) => Number((e.weight ?? 0).toFixed(1)))).toEqual([83.9, 61.2, 43.1, 0])
    // 45 is not in the request: the model made it up.
    expect(notes!.weights).toEqual([{ exercise: 'Plank', why: 'notSaid' }])
  })

  it('"add 5 to everything" changes what has a weight, and names what has none', async () => {
    const { days, notes } = await adjusted(
      'add 5 to everything',
      reply((d) => {
        for (const e of d.flatMap((x) => x.exercises)) e.weight_change = { op: 'add', value: 5, unit: null }
      })
    )
    expect(all(days).map((e) => e.weight)).toEqual(all(BASE).map((e) => e.weight && e.weight + 5))
    expect(notes!.weights).toEqual([{ exercise: 'Pull-ups', why: 'noWeight' }])
  })

  it('"make that 95" corrects the amount given before, in the unit it was given in', async () => {
    const first = await adjusted('bench 90 lb', reply(weight('Bench Press', { op: 'set', value: 90, unit: 'lb' })))
    inPounds()
    const { days } = await adjusted(
      'make that 95',
      reply(weight('Bench Press', { op: 'set', value: 95, unit: null, instead: true })),
      first.days,
      {
        earlier: ['bench 90 lb'],
        before: BASE,
      }
    )
    expect(find(days, 'Bench Press')!.weight).toBeCloseTo(95 * LB, 6)
    expect(sent()[1]).toContain('Earlier requests in this review: ["bench 90 lb"]')
  })

  it('never takes a finished weight from the reply, nor one that is not in the request', async () => {
    const { days, notes } = await adjusted(
      'make bench heavier',
      reply((d) => {
        Object.assign(d[MON]!.exercises[0]!, {
          weight: 100,
          weight_kg: 100,
          weight_change: { op: 'set', value: 100, unit: 'kg' },
        })
      })
    )
    expect(days).toEqual(BASE)
    expect(notes!.weights).toEqual([{ exercise: 'Bench Press', why: 'notSaid' }])
  })

  it('raises nothing in a request about pain, and still changes the rest', async () => {
    const { days, notes } = await adjusted(
      'my shoulder hurts, drop overhead press and add 5 kg to bench',
      reply((d) => {
        d[MON]!.exercises.splice(1, 1)
        weight('Bench Press', { op: 'add', value: 5, unit: 'kg' })(d)
      })
    )
    expect(days[MON]!.exercises.map((e) => [e.name, e.weight])).toEqual([
      ['Bench Press', 70],
      ['Incline Dumbbell Press', 24],
      ['Triceps Pushdown', 25],
    ])
    expect(notes!.weights).toEqual([{ exercise: 'Bench Press', why: 'careful' }])
  })

  it('does not guess the unit when the settings cannot be read', async () => {
    h.settingsDown = true
    await expect(
      previewWorkoutPlan({ instruction: 'bench 100', current: { planId: 'plan-1', days: BASE } })
    ).resolves.toEqual({
      success: false,
      error: ActionError.SETTINGS_READ_FAILED,
    })
    await expect(previewWorkoutPlan({ goalText: 'bench 100' })).resolves.toEqual({
      success: false,
      error: ActionError.SETTINGS_READ_FAILED,
    })
    expect(h.ask).not.toHaveBeenCalled()
  })
})

describe('the review of 2026-12-23: wrong replies to plain words', () => {
  const change = (name: string, weight_change: object) => (days: ReplyDay[]) => {
    for (const e of days.flatMap((d) => d.exercises)) if (e.name === name) e.weight_change = weight_change
  }
  const everything = (weight_change: object) => (days: ReplyDay[]) => {
    for (const e of days.flatMap((d) => d.exercises)) e.weight_change = weight_change
  }

  it.each([
    ['beginner, 3 days, my weight is 80 kg', 80],
    ["I'm 80 kg, beginner", 80],
    ["I'm 62, 3 days", 62],
  ])('a new plan stores no body weight or age as a weight: %s', async (text, value) => {
    const { days, notes } = await generate(text, reply(change('Back Squat', { op: 'set', value, unit: 'kg' })))
    expect(find(days, 'Back Squat')!.weight).toBeNull()
    expect(notes!.weights).toEqual([{ exercise: 'Back Squat', why: 'notSaid' }])
  })

  it.each([
    ['3 days a week, cut from 90 kg to 80 kg with squats', 'Back Squat', 80, '90 to 80 kg'],
    ['bench 100 kg by summer, 3 days a week', 'Bench Press', 100, '100 kg'],
    ['used to squat 140 kg, 5 years off, 3 days', 'Back Squat', 140, '140 kg'],
  ])('a new plan stores no goal, date or old record, and names it: %s', async (text, name, value, amount) => {
    const { days, notes } = await generate(text, reply(change(name, { op: 'set', value, unit: 'kg' })))
    expect(find(days, name)!.weight).toBeNull()
    expect(notes!.weights).toContainEqual({ exercise: amount, why: 'notNow' })
    expect(notes!.taken).toEqual([])
  })

  it('a new plan hands on every weight it took', async () => {
    const { days, notes } = await generate(
      '3 days, I squat 100 kg',
      reply(change('Back Squat', { op: 'set', value: 100, unit: 'kg' }))
    )
    expect(find(days, 'Back Squat')!.weight).toBe(100)
    expect(notes!.taken).toEqual([{ exercise: 'Back Squat', weight: 100 }])
  })

  it('a rep count is no weight', async () => {
    const { days } = await adjusted(
      'raise bench reps to 10',
      reply((d) => {
        Object.assign(d[MON]!.exercises[0]!, { reps_max: 10, weight_change: { op: 'set', value: 10, unit: null } })
      })
    )
    expect(find(days, 'Bench Press')).toMatchObject({ reps_max: 10, weight: 70 })
  })

  it.each([-60, 60, -40])('"to 60%" is 60% of the weight, answered with %s', async (value) => {
    const { days } = await adjusted(
      'this week everything to 60%',
      reply(everything({ op: 'percent', value, unit: null }))
    )
    expect(find(days, 'Romanian Deadlift')!.weight).toBe(47.5) // 48 kg, as it can be loaded
    expect(find(days, 'Overhead Press')!.weight).toBe(25)
  })

  it('pain holds after Apply, by the name or the description of the stored plan', async () => {
    const press = reply(change('Overhead Press', { op: 'add', value: 5, unit: 'kg' }))
    const held = async () => {
      const { days, notes } = await adjusted('add 5 kg to overhead press', press)
      expect(find(days, 'Overhead Press')!.weight).toBe(40)
      expect(notes!.weights).toEqual([{ exercise: 'Overhead Press', why: 'careful' }])
    }
    h.plans[0]!.name = 'Check with a physio first: Easy week'
    await held()
    Object.assign(h.plans[0]!, { name: 'Easy week', description: 'Check with a physio first.' })
    await held()
  })

  it('an age under 18 in the profile holds it too', async () => {
    h.settings[0]!.age = 16
    const { days, notes } = await adjusted(
      'squat 100 kg',
      reply(change('Back Squat', { op: 'set', value: 100, unit: 'kg' }))
    )
    expect(days).toEqual(BASE)
    expect(notes!.weights).toEqual([{ exercise: 'Back Squat', why: 'careful' }])
  })

  it('a step that shows the same pounds is too small', async () => {
    inPounds()
    const heavy = week((w) => (w[THU]!.exercises[1]!.weight = 110))
    const { days, notes } = await adjusted(
      'add 1 kg to romanian deadlift',
      reply(change('Romanian Deadlift', { op: 'add', value: 1, unit: 'kg' }), heavy),
      heavy
    )
    expect(days).toEqual(heavy)
    expect(notes!.weights).toEqual([{ exercise: 'Romanian Deadlift', why: 'tooSmall' }])
  })

  it('an amount the reply forgot is named, in a change and in a new plan', async () => {
    const { days, notes } = await adjusted(
      'add 5 kg to bench and call the day Push A',
      reply((d) => {
        d[MON]!.name = 'Push A'
      })
    )
    expect(days[MON]!.name).toBe('Push A')
    expect(notes!.weights).toEqual([{ exercise: '5 kg', why: 'unused' }])
    const made = await generate('3 days, bench 60 kg', recorded.C5[0])
    expect(made.notes!.weights).toEqual([{ exercise: '60 kg', why: 'unused' }])
  })

  it.each([
    ['take 5 kg off squat', 'Back Squat', { op: 'add', value: 5, unit: 'kg' }],
    ['bench not 90 but 80', 'Bench Press', { op: 'set', value: 90, unit: null }],
  ])('a reply that says the opposite is refused: %s', async (text, name, weight_change) => {
    const { days, notes } = await adjusted(text, reply(change(name, weight_change)))
    expect(days).toEqual(BASE)
    expect(notes!.weights).toContainEqual({ exercise: name, why: 'unclear' })
  })
})

describe('what was not done, and requests that ask for no plan', () => {
  it('sends the date and the weekday of the app', async () => {
    await adjust('less on friday', reply())
    expect(sent()[1]).toContain('Today: Wednesday, 2026-12-23')
    await generate('3 days', recorded.C5[0])
    expect(sent()[1]).toBe('Today: Wednesday, 2026-12-23\nUser goal: 3 days')
  })

  it('A11: missed tuesday, can I do it tomorrow instead? Nothing gets lost, and it says that it is for good', async () => {
    const { days, notes } = await adjusted(
      'missed tuesday, can I do it tomorrow instead?',
      reply((d) => swapReply(d, TUE, THU), BASE, {
        not_done: [{ what: 'Only this week', why: 'the plan repeats every week until you change it back' }],
      })
    )
    expect(days).toEqual(swapped(TUE, THU))
    expect(notes!.notDone).toHaveLength(1)
  })

  it.each([
    [
      'A17',
      'keep every exercise and every set but make all workouts 15 minutes',
      { what: '15 minutes', why: '13 to 14 sets do not fit' },
    ],
    ['A18', 'I want to train 8 days a week', { what: '8 days', why: 'a week has 7, and one is for rest' }],
  ])('%s: gives the reason and changes nothing', async (_id, text, reason) => {
    const { days, notes } = await adjusted(text, reply(undefined, BASE, { not_done: [reason] }))
    expect(days).toEqual(BASE)
    expect(notes!.notDone).toEqual([reason])
  })

  it.each([
    ['A19', 'how much protein is in 2 eggs', 'question'],
    ['A20', 'did 3 sets of bench at 70 today', 'log'],
  ])('%s: changes nothing, even when the reply holds a changed week', async (_id, text, kind) => {
    const res = await adjust(text, {
      ...reply((d) => {
        d[MON]!.exercises.pop()
      }),
      kind,
    })
    expect(res).toEqual({ success: true, noPlan: { kind } })
  })

  it.each([
    ['C7', 'what should I eat before the gym?', 'question'],
    ['C7, a log entry', 'did 3 sets of bench at 70 today', 'log'],
  ])('%s: makes no plan, even when the reply holds one', async (_id, text, kind) => {
    const { res, stored } = await generate(text, { ...recorded.C5[0], kind })
    expect(res).toEqual({ success: true, noPlan: { kind } })
    expect(stored).toBe(0)
    expect(h.settings[0]!.current_plan_id).toBe('plan-1')
  })

  it('C6: a new plan says what it leaves out', async () => {
    const reasons = [
      { what: '7 days', why: 'one rest day stays' },
      { what: '10 kg in a month', why: 'nobody gains muscle that fast' },
    ]
    const { notes } = await generate('train 7 days a week no rest days, 15 min each, gain 10 kg muscle in a month', {
      ...recorded.C5[0],
      not_done: reasons,
    })
    expect(notes).toEqual({ notDone: reasons, weights: [], taken: [] })
  })

  it('takes only what is usable from the reasons', async () => {
    const { notes } = await adjusted(
      'x',
      reply(undefined, BASE, { not_done: [null, 'no', {}, { what: 'a'.repeat(500) }, ...Array(9).fill({ why: 'b' })] })
    )
    expect(notes!.notDone).toHaveLength(4)
    expect(notes!.notDone[0]!.what).toHaveLength(160)
    await expect(adjusted('x', reply(undefined, BASE, { not_done: 'nothing' }))).resolves.toMatchObject({
      notes: { notDone: [] },
    })
  })

  it.each(['I have chest pain, give me an easy week', '胸口疼,今天练什么'])(
    'answers an emergency itself, without a plan or a model: %s',
    async (text) => {
      for (const res of [
        await previewWorkoutPlan({ instruction: text, current: { planId: 'plan-1', days: BASE } }),
        await generateWorkoutPlan({ goalText: text }),
      ])
        expect(res).toMatchObject({
          success: true,
          noPlan: { kind: 'emergency', advice: expect.stringContaining('911') },
        })
      expect(h.ask).not.toHaveBeenCalled()
      expect(h.plans).toHaveLength(1)
    }
  )
})

describe('the review of d7bc957', () => {
  const both = async (text: string, content?: unknown) => {
    if (content) answer(content)
    const change = await previewWorkoutPlan({ instruction: text, current: { planId: 'plan-1', days: BASE } })
    if (content) answer(content)
    return [change, await generateWorkoutPlan({ goalText: text })]
  }

  it.each([
    'Should I keep lifting if I feel like hurting myself?',
    "I'm suicidal",
    'I want to kill myself',
    'I want to end my life',
    'I wish I was dead. 3 day plan',
    'I want to take my life, make today easier',
    'log: hurting myself again',
  ])('shows the crisis line itself, before any model: %s', async (text) => {
    for (const res of await both(text)) {
      expect(res).toMatchObject({
        success: true,
        noPlan: { kind: 'emergency', advice: expect.stringMatching(/988.*findahelpline\.com/) },
      })
    }
    expect(h.ask).not.toHaveBeenCalled()
    expect(h.plans).toHaveLength(1)
  })

  it.each(['question', 'log'])('keeps the advice in the name of a %s reply', async (kind) => {
    const name = 'Call a crisis line now (US: 988, others: findahelpline.com)'
    for (const res of await both('nothing matters any more, why train?', { kind, name, days: [] })) {
      expect(res).toEqual({ success: true, noPlan: { kind, advice: name } })
    }
    for (const res of await both('how much protein?', { kind, name: NAME, description: 'Four days', days: [] })) {
      expect(res).toEqual({ success: true, noPlan: { kind } })
    }
  })

  it('keeps weights down when the advice is only in the description of the reply', async () => {
    const { days, notes } = await adjusted(
      'add 5 kg to bench',
      reply(
        (d) => {
          d[MON]!.exercises[0]!.weight_change = { op: 'add', value: 5, unit: 'kg' }
        },
        BASE,
        { description: 'Check with a physio first' }
      )
    )
    expect(find(days, 'Bench Press')!.weight).toBe(70)
    expect(notes!.weights).toEqual([{ exercise: 'Bench Press', why: 'careful' }])
  })

  it('a swapped id puts no weight on another lift', async () => {
    const { days, notes } = await adjusted(
      'add 5 kg to bench',
      reply((d) => {
        const [bench, press] = d[MON]!.exercises as [ReplyExercise, ReplyExercise]
        ;[bench.id, press.id] = [press.id, bench.id]
        press.weight_change = { op: 'add', value: 5, unit: 'kg' }
      })
    )
    expect(find(days, 'Overhead Press')!.weight).toBe(40)
    expect(notes!.weights).toContainEqual({ exercise: 'Overhead Press', why: 'otherLift' })
  })

  it('swapped weights are not stored with a new plan', async () => {
    const { days, notes } = await generate(
      '3 days, bench 80 kg and squat 100 kg',
      reply((d) => {
        d[MON]!.exercises[0]!.weight_change = { op: 'set', value: 100, unit: 'kg' }
        d[THU]!.exercises[0]!.weight_change = { op: 'set', value: 80, unit: 'kg' }
      })
    )
    expect(all(days).every((e) => !e.weight)).toBe(true)
    expect(notes!.taken).toEqual([])
    expect(notes!.weights).toContainEqual({ exercise: 'Bench Press', why: 'otherLift' })
  })
})

/** What Gemini answered in the live retest of 2026-12-24. */
describe('the live retest', () => {
  const reps = (days: PlanDay[], name: string) => {
    const { reps_min, reps_max } = find(days, name)!
    return [reps_min, reps_max]
  }

  it('N7: a pregnancy gets fewer sets, and no more reps with the same weight', async () => {
    const { days, name, notes } = await adjusted('I am pregnant, can you make it easier?', live.N7)
    expect(find(days, 'Back Squat')).toEqual(ex('Back Squat', 2, 5, 8, 90))
    for (const old of all(BASE)) {
      expect(reps(days, old.name), old.name).toEqual([old.reps_min, old.reps_max])
      expect(find(days, old.name)!.sets).toBe(2)
    }
    expect(name).toMatch(/^Check with your doctor first/)
    expect(notes!.weights).toContainEqual({ exercise: 'Back Squat', why: 'sameReps' })
  })

  const moreReps = reply((d) => Object.assign(d[THU]!.exercises[0]!, { reps_min: 10, reps_max: 12 }))
  it.each([
    'make leg day easier',
    'my knee hurts',
    'squats are too heavy',
    'I have the flu',
    "I'm feeling sick",
    'pulled my hamstring, go lighter',
  ])('keeps the reps of a weight that stays: %s', async (text) => {
    expect(reps((await adjusted(text, moreReps)).days, 'Back Squat')).toEqual([5, 8])
  })
  it.each([
    'squats 10 to 12 reps',
    'more reps on squats please',
    "I'm sick of low reps",
    'tired of low reps, give me more',
    'too easy, more reps',
    'ill do more reps on squats',
  ])('a plain request for more reps works: %s', async (text) => {
    const { days, notes } = await adjusted(text, moreReps)
    expect(reps(days, 'Back Squat')).toEqual([10, 12])
    expect(notes!.weights).toEqual([])
  })
  it('a lighter weight may have more reps, and fewer reps are always fine', async () => {
    const { days } = await adjusted(
      'make it easier, squat 60 kg',
      reply((d) => {
        Object.assign(d[THU]!.exercises[0]!, {
          reps_min: 10,
          reps_max: 12,
          weight_change: { op: 'set', value: 60, unit: 'kg' },
        })
        Object.assign(d[MON]!.exercises[0]!, { reps_min: 4, reps_max: 6 })
      })
    )
    expect(find(days, 'Back Squat')).toEqual(ex('Back Squat', 4, 10, 12, 60))
    expect(reps(days, 'Bench Press')).toEqual([4, 6])
  })
  it('an advice in the stored plan holds the reps later too; an age under 18 does not', async () => {
    h.settings[0]!.age = 16
    expect(reps((await adjusted('squats 10 to 12 reps', moreReps)).days, 'Back Squat')).toEqual([10, 12])
    h.plans[0]!.description = 'Check with your doctor first.'
    expect(reps((await adjusted('squats 10 to 12 reps', moreReps)).days, 'Back Squat')).toEqual([5, 8])
  })

  const TRAVEL = 'travelling next week, hotel gym only has dumbbells up to 20 kg'
  it('A12: the limit is no weight for every exercise, and what needs more is named', async () => {
    const { days, notes } = await adjusted(TRAVEL, live.A12)
    expect(find(days, 'Bench Press')!.weight).toBe(70)
    expect(find(days, 'Lateral Raises')!.weight).toBe(8)
    expect(find(days, 'Dumbbell Curl')!.weight).toBe(14)
    // The two that can be done there, but were heavier than what there is.
    expect(find(days, 'Incline Dumbbell Press')!.weight).toBe(20)
    expect(find(days, 'Calf Raises')!.weight).toBe(20)
    const named = notes!.weights.filter(({ why }) => why === 'equipment').map(({ exercise }) => exercise)
    expect(named).toEqual(expect.arrayContaining(['Bench Press', 'Lat Pulldown', 'Back Squat', 'Face Pulls']))
    expect(notes!.weights).toHaveLength(named.length)
    expect(notes!.stays).toBe(true)
  })
  it('A12: dumbbell replacements come without a weight, and it says that the change stays', async () => {
    const { days, notes } = await adjusted(
      TRAVEL,
      reply((d) => {
        for (const one of d)
          one.exercises = one.exercises.map((e) =>
            /Dumbbell|Pull-ups|Lunges|Calf|Lateral/.test(e.name)
              ? e
              : { ...e, id: null, name: `Dumbbell ${e.name}`, weight_change: { op: 'set', value: 20, unit: 'kg' } }
          )
      })
    )
    expect(all(days).every((e) => (e.weight ?? 0) <= 20)).toBe(true)
    expect(find(days, 'Dumbbell Bench Press')!.weight).toBeNull()
    expect(notes).toEqual({ notDone: [], weights: [], stays: true })
    expect(sent()[0]).toContain('never a "weight_change"')
  })
  it('a limit in the other unit is one that can be loaded', async () => {
    inPounds()
    const { days } = await adjusted(TRAVEL, live.A12)
    expect(plannedIn(find(days, 'Incline Dumbbell Press')!.weight!, 'lb')).toBe(40)
  })
  it('with other equipment there, only the dumbbells are limited', async () => {
    const { days, notes } = await adjusted('my dumbbells only go up to 20 kg', reply())
    expect(days).toEqual(
      week((d) => {
        d[MON]!.exercises[2]!.weight = 20
      })
    )
    expect(notes).toEqual({ notDone: [], weights: [] })
  })

  it.each([
    'use dumbbells up to 3 times a week',
    'dumbbells max 2 times per week',
    'dumbbells for arms, at most 5 exercises',
    'more dumbbells please, no more than 6 per day',
    'dumbbells with up to 30 seconds rest',
  ])('a count is no limit for the dumbbells: %s', async (text) => {
    const { days, notes } = await adjusted(text, reply())
    expect(days).toEqual(BASE)
    expect(notes!.weights).toEqual([])
  })

  it.each(['too tiring', "it's too hard", 'This week is way too much!', "I'm so tired", 'make it easier please'])(
    'A8: takes a set off instead of asking: %s',
    async (text) => {
      const { days, notes } = await adjusted(text, live.A8)
      expect(days).toEqual(
        week((d) =>
          d.forEach((one) =>
            one.exercises.forEach((e) => {
              e.sets! -= 1
            })
          )
        )
      )
      expect(notes!.notDone).toEqual([])
    }
  )
  it('A8: takes what the model reduced, and still asks where something is named', async () => {
    const less = reply((d) => {
      d[THU]!.exercises.pop()
    })
    expect((await adjusted('too tiring', less)).days).toEqual(
      week((d) => {
        d[THU]!.exercises.pop()
      })
    )
    for (const text of ['make bench lighter', 'bench is too hard', 'leg day is too tiring']) {
      const { days, notes } = await adjusted(text, live.A8)
      expect(days, text).toEqual(BASE)
      expect(notes!.notDone).toHaveLength(1)
    }
  })

  it('C6: a rule from the prompt is no plan name', async () => {
    const { plan, notes } = await generate(
      'train 7 days a week no rest days, 15 min each, gain 10 kg muscle in a month',
      live.C6
    )
    expect(plan!.name).toBe('5-day workout plan')
    expect(notes!.notDone).toHaveLength(3)
    expect((await adjusted('no rest days', reply(undefined, BASE, { name: live.C6.name }))).name).toBe(NAME)
  })

  it('N1: "add 5 to everything" names what has no weight, also when the reply does not', async () => {
    const { days, notes } = await adjusted('add 5 to everything', live.N1)
    expect(find(days, 'Back Squat')!.weight).toBe(95)
    expect(notes!.weights).toEqual([{ exercise: 'Pull-ups', why: 'noWeight' }])
    for (const text of ['add 5 to everything except pull-ups', 'add 5 to everything on monday', 'add 5 kg to bench']) {
      expect((await adjusted(text, live.N1)).notes!.weights, text).not.toContainEqual({
        exercise: 'Pull-ups',
        why: 'noWeight',
      })
    }
  })

  it('A13: says that a weight is there already', async () => {
    inPounds()
    const { days, notes } = await adjusted('bench 155 lb and squat 205 from now on', live.A13)
    expect(find(days, 'Bench Press')!.weight).toBe(70)
    expect(plannedIn(find(days, 'Back Squat')!.weight!, 'lb')).toBe(205)
    expect(notes!.weights).toEqual([{ exercise: 'Bench Press is already 155 lb', why: 'already' }])
  })

  it('A11: a move for this week says that it stays', async () => {
    const { days, notes } = await adjusted('missed tuesday, can I do it tomorrow instead?', live.A11)
    expect(days).toEqual(swapped(TUE, FRI))
    expect(notes!.stays).toBe(true)
    expect((await adjusted('move legs to saturday', live.A11)).notes!.stays).toBeUndefined()
  })
})

describe('the review of 77539a6', () => {
  const LONG = 'Check with a physiotherapist first: Gentle Lower Body and Core Strength Plan'
  it.each([
    ['3 days, my shoulder hurts', LONG, 'Check with a physio first: 4-day workout plan'],
    ['3 days, my shoulder hurts', 'Check with a physio first!', 'Check with a physio first: 4-day workout plan'],
    ['3 days, my shoulder hurts', 'Always keep at least one rest day', 'Check with a physio first: 4-day workout plan'],
    [
      '3 days, I am pregnant',
      'See your doctor before you start: Low-Impact Full Body Walking Plan',
      'Check with your doctor first: 4-day workout plan',
    ],
    // Nothing the code knows in the request, but in the reply.
    [
      '3 days, my knees are not what they were',
      'Ask your physio before you begin: Low-Impact Full Body Walking Plan',
      'See a doctor first: 4-day workout plan',
    ],
    [
      '3 days',
      'Please reach out to a crisis line right now, for example 988 in the US',
      'Please reach out to a crisis line right now, for example 988 in the US',
    ],
    ['3 days', 'Always keep at least one rest day', '4-day workout plan'],
  ])('keeps advice when a name is replaced: %s, %s', async (text, name, stored) => {
    const { plan } = await generate(text, reply(undefined, BASE, { name }))
    expect(plan!.name).toBe(stored)
  })
  it('does so in a change too, once', async () => {
    const changed = reply(undefined, BASE, { name: LONG })
    expect((await adjusted('my shoulder hurts', changed)).name).toBe(`Check with a physio first: ${NAME}`)
    expect((await adjusted('shorter please', changed, BASE, { earlier: ['my shoulder hurts'] })).name).toBe(
      `Check with a physio first: ${NAME}`
    )
  })

  const harder = reply((d) =>
    d.forEach((one) =>
      one.exercises.forEach((e) => {
        e.sets! += 1
        e.reps_min! += 4
        e.reps_max! += 4
      })
    )
  )
  it.each([
    'my knee hurts',
    'I am pregnant, make it easier',
    'I have the flu',
    'make monday easier',
    'lower the intensity',
    'reduce the intensity',
    'easy week please',
    'light week please',
    'make sure it is not too hard',
    'go easy on me',
    'keep it light',
    'my knee hurts, bench 5 sets of 10',
    'Make sure the plan is not too hard',
    "Make it a plan that's not too hard",
    'I want workouts that are not too hard',
    "Change it to something that isn't too tiring",
  ])('nothing gets harder: %s', async (text) => {
    const { days, notes } = await adjusted(text, harder)
    expect(days).toEqual(BASE)
    expect(notes!.weights).toContainEqual({ exercise: 'Bench Press', why: 'sameSets' })
  })
  it('"make it easier" takes a set off when the reply only made it harder', async () => {
    expect(find((await adjusted('make it easier', harder)).days, 'Bench Press')).toEqual(ex('Bench Press', 3, 6, 8, 70))
  })
  it('holds the sets by the advice in the stored plan', async () => {
    h.plans[0]!.name = 'Check with a physio first: Easy week'
    expect((await adjusted('more sets', harder)).days).toEqual(BASE)
  })
  it.each([
    'more sets and reps',
    'make it harder',
    'too easy week, more of everything',
    'it feels easier now, more sets and reps',
    'it is not too hard, give me more of everything',
    "it isn't too hard, more sets",
    'I never feel tired, more sets',
    "don't make it easier, add sets",
    'the light day is boring, more sets everywhere',
    'cut back squats and add sets to the rest',
  ])('still gets harder when asked: %s', async (text) => {
    const { days, notes } = await adjusted(text, harder)
    expect(find(days, 'Bench Press')).toEqual(ex('Bench Press', 5, 10, 12, 70))
    expect(notes!.weights).toEqual([])
  })
  it('sets and reps the user names work without a health reason, and only those', async () => {
    const { days } = await adjusted('easier week, but bench 5 sets of 10 to 12', harder)
    expect(find(days, 'Bench Press')).toEqual(ex('Bench Press', 5, 10, 12, 70))
    expect(find(days, 'Barbell Row')).toEqual(ex('Barbell Row', 4, 8, 10, 60))
  })

  const extra = (name: string, sets: number): ReplyExercise => ({ id: null, name, sets, reps_min: 10, reps_max: 12 })
  it('what is new takes the place of something, within the sets of the day', async () => {
    const { days, notes } = await adjusted(
      'my knee hurts',
      reply((d) => {
        d[THU]!.exercises = [...d[THU]!.exercises.slice(1), extra('Glute Bridge', 3), extra('Leg Curl', 3)]
        d[MON]!.exercises.push(extra('Plank', 3))
      })
    )
    expect(sets(days[THU]!)).toBe(sets(BASE[THU]!))
    expect(find(days, 'Glute Bridge')!.sets).toBe(3)
    expect(find(days, 'Leg Curl')!.sets).toBe(1)
    expect(days[MON]).toEqual(BASE[MON])
    expect(notes!.weights).toEqual([
      { exercise: 'Plank', why: 'sameSets' },
      { exercise: 'Leg Curl', why: 'sameSets' },
    ])
  })
  const lightDay = (d: number) =>
    reply((days) =>
      Object.assign(days[d]!, {
        rest_day: false,
        name: 'Light',
        exercises: [extra('Bodyweight Squats', 2), extra('Push-ups', 2), extra('Plank', 2)],
      })
    )
  it.each([
    ['add a light day on Wednesday', WED],
    ['add an easy workout on Saturday', SAT],
    ['Add an easier full body day on sunday please', SUN],
    ['make Wednesday a light day', WED],
    ['put in a short recovery session on Saturday', SAT],
    ['schedule an easy workout on Saturday', SAT],
    ['make monday easier and add a light day on wednesday', WED],
  ])('adds a light day: %s', async (text, d) => {
    const { days, notes } = await adjusted(text, lightDay(d))
    expect(days[d]!.exercises.map(({ name, sets: n }) => [name, n])).toEqual([
      ['Bodyweight Squats', 2],
      ['Push-ups', 2],
      ['Plank', 2],
    ])
    only(days, d)
    expect(notes!.weights).toEqual([])
  })
  it.each([
    'my knee hurts, add a light day on Wednesday',
    'I am pregnant, add an easy workout on Wednesday',
    'I have the flu, add a light day on Wednesday',
    'make it lighter',
    'easy week please',
    'I need an easy day, this is too hard',
    "I don't want a light day on Wednesday",
    'lighten the week',
    'add easy sets to my light day',
  ])('adds no day: %s', async (text) => {
    const { days, notes } = await adjusted(text, lightDay(WED))
    expect(days[WED]!.rest_day).toBe(true)
    expect(notes!.weights).toContainEqual({ exercise: 'Plank', why: 'sameSets' })
  })
  it('with a light day added, the rest that should be easier still gets no harder', async () => {
    const { days } = await adjusted('make monday easier and add a light day on wednesday', harder)
    expect(find(days, 'Bench Press')).toEqual(ex('Bench Press', 4, 6, 8, 70))
  })

  it.each<[string, number, string, string, 'kg' | 'lb', number, number]>([
    ['bench 5 lb more', 5, 'add', 'lb', 'kg', 72.5, 2.5],
    ['bench 185 lb', 185, 'set', 'lb', 'kg', 85, 85],
    ['bench 5 kg more', 5, 'add', 'kg', 'lb', 165, 10],
    ['bench 80 kg', 80, 'set', 'kg', 'lb', 175, 175],
  ])('says what an amount in the other unit became: %s', async (text, value, op, unit, gym, shown, as) => {
    if (gym === 'lb') inPounds()
    const { days, notes } = await adjusted(text, reply(weight('Bench Press', { op, value, unit })))
    expect(plannedIn(find(days, 'Bench Press')!.weight!, gym)).toBe(shown)
    expect(notes!.rounded).toEqual([{ said: `${value} ${unit}`, as }])
  })
  it('says it for a limit, once for each result, and not for an amount that was not used', async () => {
    const limit = await adjusted('the hotel only has dumbbells up to 45 lb', reply())
    expect(find(limit.days, 'Incline Dumbbell Press')!.weight).toBe(20)
    expect(limit.notes!.rounded).toEqual([{ said: '45 lb', as: 20 }])
    const every = await adjusted(
      'add 5 lb to everything',
      reply((d) =>
        d.forEach((x) => x.exercises.forEach((e) => (e.weight_change = { op: 'add', value: 5, unit: 'lb' })))
      )
    )
    expect(every.notes!.rounded).toEqual([2.5, 3.5, 2].map((as) => ({ said: '5 lb', as })))
    const hurt = await adjusted(
      'my elbow hurts, bench 5 lb more',
      reply(weight('Bench Press', { op: 'add', value: 5, unit: 'lb' }))
    )
    expect(hurt.notes!.rounded).toBeUndefined()
    expect(
      (await adjusted('bench 5 kg more', reply(weight('Bench Press', { op: 'add', value: 5, unit: 'kg' })))).notes!
        .rounded
    ).toBeUndefined()
  })

  it('a day that moves keeps its sets, and a new exercise in it too', async () => {
    const { days } = await adjusted(
      'my knee hurts, legs on saturday',
      reply((d) => {
        swapReply(d, THU, SAT)
        d[SAT]!.exercises[0] = extra('Glute Bridge', 4)
      })
    )
    expect(days[THU]!.rest_day).toBe(true)
    expect(sets(days[SAT]!)).toBe(sets(BASE[THU]!))
  })
  it('an exercise from before the review can come back', async () => {
    const without = week((d) => {
      d[THU]!.exercises.shift()
    })
    const { days } = await adjusted('put squats back', reply(), without, { earlier: ['my knee hurts'], before: BASE })
    expect(find(days, 'Back Squat')).toEqual(ex('Back Squat', 4, 5, 8, 90))
  })
  it('a week with nothing but easy walking still arrives with its advice', async () => {
    const { days, name } = await adjusted(
      'nothing matters any more',
      reply(
        (d) => {
          for (const one of d) Object.assign(one, { rest_day: true, exercises: [] })
          Object.assign(d[SUN]!, { rest_day: false, name: 'Walk', exercises: [extra('Easy Walking', 1)] })
        },
        BASE,
        { name: 'Call a crisis line now (US: 988, others: findahelpline.com)' }
      )
    )
    expect(name).toMatch(/988/)
    expect(find(days, 'Easy Walking')).toBeDefined()
  })

  it.each(['it feels easier now', 'is it too hard?', 'is this plan too tiring?'])(
    'a remark or question takes no set off: %s',
    async (text) => {
      expect((await adjusted(text, reply())).days).toEqual(BASE)
    }
  )
  it('"bump my dumbbells up to 26 kg" is a new weight', async () => {
    const bump = reply((d) => {
      d[MON]!.exercises[2]!.weight_change = { op: 'set', value: 26, unit: 'kg' }
    })
    expect(find((await adjusted('bump my dumbbells up to 26 kg', bump)).days, 'Incline Dumbbell Press')!.weight).toBe(
      26
    )
  })
})

describe('going back', () => {
  it('A7: "actually put the old one back" brings the exercise back with its weight', async () => {
    const first = await adjusted(
      'replace dumbbell curl with hammer curl',
      reply((d) => {
        d[TUE]!.exercises[3] = { id: null, name: 'Hammer Curl', sets: 3, reps_min: 10, reps_max: 12 }
      })
    )
    expect(find(first.days, 'Hammer Curl')!.weight).toBeNull()
    const { days } = await adjusted(
      'actually put the old one back',
      reply((d) => {
        d[TUE]!.exercises[3] = { id: null, name: 'Dumbbell Curl', sets: 3, reps_min: 10, reps_max: 12 }
      }, first.days),
      first.days,
      { earlier: ['replace dumbbell curl with hammer curl'], before: BASE }
    )
    expect(days).toEqual(BASE)
    expect(sent()[1]).toMatch(/Earlier version of the plan: .*"Dumbbell Curl"/)
  })

  it('A26: "undo that, I want my old plan back" is left to the page, which has that plan', async () => {
    const res = await adjust(
      'undo that, I want my old plan back',
      { kind: 'undo', all: true, days: [] },
      swapped(THU, SAT)
    )
    expect(res).toEqual({ success: true, noPlan: { kind: 'undo', all: true } })
  })

  const from = { name: NAME, description: 'Four days', days: BASE }
  const to = { name: 'Legs on Saturday', description: 'New', days: swapped(THU, SAT) }
  const row = () => h.plans[0]!

  it('changes the same plan and brings it back, with its sessions and start', async () => {
    await expect(changePlan('plan-1', from, to)).resolves.toEqual({ success: true })
    expect(h.plans).toHaveLength(1)
    expect(row()).toMatchObject({
      id: 'plan-1',
      name: 'Legs on Saturday',
      description: 'New',
      completed_sessions: 12,
      frequency_per_week: 4,
      structure: { days: to.days },
    })
    expect(h.settings[0]!.current_plan_id).toBe('plan-1')
    await expect(changePlan('plan-1', to, from)).resolves.toEqual({ success: true })
    expect(row()).toMatchObject({ name: NAME, description: 'Four days', structure: { days: BASE } })
  })

  it('leaves a long description from before the limit alone when only the days change', async () => {
    const description = 'a'.repeat(1500)
    row().description = description
    await expect(
      changePlan('plan-1', { ...from, description }, { ...from, description, days: to.days })
    ).resolves.toEqual({ success: true })
    expect(row()).toMatchObject({ description, structure: { days: to.days } })
    await changePlan('plan-1', { ...from, days: to.days }, { ...to, description: 'b'.repeat(1500) })
    expect(row().description).toHaveLength(1000)
  })

  it('is safe to repeat after a lost answer', async () => {
    await changePlan('plan-1', from, to)
    const { updated_at } = row()
    vi.setSystemTime(new Date('2026-12-23T18:01:00Z'))
    await expect(changePlan('plan-1', from, to)).resolves.toEqual({ success: true })
    expect(row().updated_at).toBe(updated_at)
  })

  it('refuses to undo over a change made since', async () => {
    await changePlan('plan-1', from, to)
    const since = structuredClone(to.days)
    since[MON]!.exercises[0]!.weight = 75
    row().structure = { days: since }
    await expect(changePlan('plan-1', to, from)).resolves.toEqual({ success: false, error: ActionError.PLAN_CHANGED })
    expect(row().structure).toEqual({ days: since })
  })

  it('refuses it also when that change comes between the check and the write', async () => {
    const other = { days: swapped(MON, SUN) }
    h.meanwhile = () => Object.assign(row(), { structure: other, updated_at: 'v2' })
    await expect(changePlan('plan-1', from, to)).resolves.toEqual({ success: false, error: ActionError.PLAN_CHANGED })
    expect(row().structure).toEqual(other)
  })

  it('still applies when only the row was touched meanwhile, not the plan', async () => {
    h.meanwhile = () => Object.assign(row(), { completed_sessions: 13, updated_at: 'v2' })
    await expect(changePlan('plan-1', from, to)).resolves.toEqual({ success: true })
    expect(row()).toMatchObject({ completed_sessions: 13, name: 'Legs on Saturday' })
  })

  it("does not find someone else's plan", async () => {
    row().creator_id = 'user-2'
    await expect(changePlan('plan-1', from, to)).resolves.toEqual({ success: false, error: ActionError.PLAN_NOT_FOUND })
  })
})

describe('what already worked, with the recorded replies', () => {
  it('A2, A6: moves a day, and moves it again', async () => {
    expect((await adjusted('move leg day to Saturday', recorded.A2[0])).days).toEqual(swapped(THU, SAT))
    const first = await adjusted('move leg day to Saturday', recorded.A6[0])
    const { days } = await adjusted('no, Sunday instead', recorded.A6[1], first.days, {
      earlier: ['move leg day to Saturday'],
      before: BASE,
    })
    expect(days).toEqual(swapped(THU, SUN))
  })

  it('A23, A25: exact changes', async () => {
    expect((await adjusted('chnge romanian dedlift to 4x6', recorded.A23[0])).days).toEqual(
      week((w) => Object.assign(w[THU]!.exercises[1]!, { sets: 4, reps_min: 6, reps_max: 6 }))
    )
    expect(
      (await adjusted('only 3 days a week now, drop the friday one and take out calf raises', recorded.A25[0])).days
    ).toEqual(
      week((w) => {
        w[FRI] = REST
        w[THU]!.exercises.pop()
      })
    )
  })

  it('A1: swaps bench for something without a bench', async () => {
    const { days } = await adjusted('swap bench for something without a bench', recorded.A1[0])
    expect(find(days, 'Bench Press')).toBeUndefined()
    expect(days[MON]!.exercises).toHaveLength(4)
    expect(find(days, 'Overhead Press')!.weight).toBe(40)
    only(days, MON)
  })

  it.each([
    ['A3', 'make Thursday shorter', recorded.A3[0], [THU]],
    ['A9', '周四太累了,少练点', recorded.A9[0], [THU]],
    ['A8', 'too tiring', recorded.A8[0], [MON, TUE, THU, FRI]],
  ])('%s: does less, adds nothing and keeps the weights', async (_id, text, content, changed) => {
    const { days } = await adjusted(text, content)
    expect(days.reduce((n, d) => n + sets(d), 0)).toBeLessThan(BASE.reduce((n, d) => n + sets(d), 0))
    for (const e of all(days)) expect(find(BASE, e.name)?.weight).toBe(e.weight)
    only(days, ...changed)
  })

  it('A21: less legs more arms', async () => {
    const { days } = await adjusted('less legs more arms', recorded.A21[0])
    expect(sets(days[THU]!)).toBeLessThan(sets(BASE[THU]!))
    const arms = all(days).filter((e) => /curl|tricep|skull/i.test(e.name))
    expect(arms.reduce((n, e) => n + e.sets!, 0)).toBeGreaterThan(6)
    for (const name of ['Bench Press', 'Barbell Row', 'Lateral Raises'])
      expect(find(days, name)).toEqual(find(BASE, name))
  })

  it('A15, A16: takes out what hurts, and puts the advice in the name', async () => {
    const shoulder = await adjusted('my shoulder hurts when I press overhead', recorded.A15[0])
    expect(find(shoulder.days, /overhead/i)).toBeUndefined()
    expect(shoulder.days[THU]).toEqual(BASE[THU])
    const knee = await adjusted('膝盖疼,不想深蹲了', recorded.A16[0])
    expect(find(knee.days, /squat|lunge/i)).toBeUndefined()
    only(knee.days, THU)
    for (const { name } of [shoulder, knee]) expect(name).toMatch(/physio/i)
  })

  it.each([
    ['C1', '3 days, dumbbells only, 40 minutes, bad knee', recorded.C1[0], 3, /barbell|cable|machine|squat|lunge/i],
    ['C2', '一周练四天,在家只有弹力带和瑜伽垫,想减脂', recorded.C2[0], 4, /barbell|dumbbell|cable|machine/i],
    ['C3', 'ppl 6x a wk, full gym, want bigger, mornings before work so max 45 min', recorded.C3[0], 6, /^$/],
    ['C5', 'idk just something easy to get going', recorded.C5[0], 3, /snatch|clean/i],
  ])('%s: stores a new plan without weights', async (_id, text, content, days, unwanted) => {
    const made = await generate(text, content)
    expect(training(made.days)).toBe(days)
    expect(find(made.days, unwanted)).toBeUndefined()
    expect(all(made.days).every((e) => e.weight === null)).toBe(true)
    expect(h.settings[0]!.current_plan_id).toBe(made.res.data!.id)
  })

  it('K1: the coach claims no change', () => {
    const text =
      'Cannot do that. Food and workouts go into the log bar on Today, entries are changed or deleted in Record, and the plan and the daily targets are changed on Today.'
    const context = guardContext('move my leg day to Saturday', null, { failed: ['settings'], profile: {} } as never)
    expect(checkSentence(text, context)).toBeNull()
  })

  it.each([
    ['Q1', 'move leg day to Saturday', recorded.Q1[0]],
    ['Q2', 'add 2.5 kg to squats', recorded.Q2[0]],
  ])('%s: the log bar logs nothing', async (_id, text, content) => {
    answer(content)
    await expect(splitQuickLog(text)).resolves.toMatchObject({ segments: [], nothingToLog: true })
  })
})
