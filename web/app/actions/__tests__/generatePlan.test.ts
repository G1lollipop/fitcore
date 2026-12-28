// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const h = vi.hoisted(() => ({
  userId: 'user-1',
  plans: [] as Row[],
  settings: [] as Row[],
  /** Refuses this many updates of user_settings. */
  failActivation: 0,
  failPlanRead: false,
  /** Refuses every insert of a plan. */
  failPlanInsert: false,
  auth: vi.fn(),
  ask: vi.fn(),
  charge: vi.fn(),
  refund: vi.fn(),
}))

vi.mock('@/lib/ai/models/chat-completion', () => ({ createChatCompletion: h.ask }))
vi.mock('@/lib/auth/guest-ai-credit', () => ({ chargeGuestAiCredit: h.charge, refundGuestAiCredit: h.refund }))
vi.mock('@/lib/auth/require-user', () => ({
  authedUserId: h.auth,
}))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    /** Just enough of the query builder, with the primary key of workout_plans enforced. */
    from: (table: string) => {
      const rows = table === 'workout_plans' ? h.plans : h.settings
      const filters: Array<[string, unknown]> = []
      let write: { kind: 'insert' | 'update'; values: Row } | null = null
      const run = (): { data: Row | null; error: { code?: string; message: string } | null } => {
        if (write?.kind === 'insert') {
          const { values } = write
          if (h.failPlanInsert) return { data: null, error: { message: 'timeout' } }
          // Postgres cannot store this character.
          if (String(values.ai_prompt).includes('\u0000'))
            return { data: null, error: { code: '22P05', message: 'unsupported Unicode escape sequence' } }
          if (rows.some((row) => row.id !== undefined && row.id === values.id)) {
            return { data: null, error: { code: '23505', message: 'duplicate key' } }
          }
          rows.push({ ...values })
          return { data: { ...values }, error: null }
        }
        if (write && table === 'user_settings' && h.failActivation > 0) {
          h.failActivation--
          return { data: null, error: { message: 'connection reset' } }
        }
        if (!write && table === 'workout_plans' && h.failPlanRead) return { data: null, error: { message: 'timeout' } }
        const row = rows.find((r) => filters.every(([k, v]) => r[k] === v))
        if (row && write) Object.assign(row, write.values)
        return { data: row ? { ...row } : null, error: null }
      }
      const q = {
        select: () => q,
        insert: (values: Row) => ((write = { kind: 'insert', values }), q),
        update: (values: Row) => ((write = { kind: 'update', values }), q),
        eq: (k: string, v: unknown) => (filters.push([k, v]), q),
        maybeSingle: async () => run(),
        single: async () => {
          const result = run()
          return result.data || result.error ? result : { data: null, error: { code: 'PGRST116', message: 'none' } }
        },
        then: (resolve: (r: unknown) => unknown) => Promise.resolve(run()).then(resolve),
      }
      return q
    },
  },
}))

import { ActionError } from '@/lib/errors'
import { PLAN_REQUEST_MAX_LENGTH } from '@/lib/plans/adjust-plan'
import type { PlanDay, PlanPreviewPayload } from '@/lib/plans/types'
import { generateWorkoutPlan, previewWorkoutPlan } from '../generatePlan'
import { createCustomPlan } from '../plans'

const ID = '11111111-1111-4111-8111-111111111111'
const rest = { name: 'Rest', rest_day: true, exercises: [] }
const squat = { name: 'Squat', sets: 5, reps_min: 5, reps_max: 5, weight: 100 }
const bench = { name: 'Bench Press', sets: 3, reps_min: 8, reps_max: 12, weight: 60 }
const week: PlanDay[] = [
  { name: 'Legs', rest_day: false, exercises: [squat] },
  { name: 'Push', rest_day: false, exercises: [bench] },
  rest,
  rest,
  rest,
  rest,
  rest,
]
const reply = (plan: unknown): unknown => ({ choices: [{ message: { content: JSON.stringify(plan) } }] })
const aiPlan = (exercise = 'Deadlift') => ({
  name: 'Strong',
  goal: 'strength',
  days: [
    {
      day: 'Monday',
      name: 'Pull',
      rest_day: false,
      exercises: [{ name: exercise, sets: 3, reps_min: 5, reps_max: 5, weight: 500 }],
    },
  ],
})
const sent = () => {
  const { messages } = h.ask.mock.calls[0]![1] as { messages: { role: string; content: string }[] }
  // Google reads only the last system message, so there may be just the one.
  expect(messages.map((m) => m.role)).toEqual(['system', 'user'])
  return messages.map((m) => m.content)
}
const current = (): unknown => h.settings[0]!.current_plan_id

beforeEach(() => {
  vi.resetAllMocks()
  for (const level of ['error', 'info', 'warn', 'log'] as const) vi.spyOn(console, level).mockImplementation(() => {})
  h.charge.mockResolvedValue(null)
  h.ask.mockImplementation(async () => reply(aiPlan()))
  h.userId = 'user-1'
  h.failActivation = 0
  h.failPlanRead = false
  h.failPlanInsert = false
  h.auth.mockImplementation(async () => ({ ok: true, userId: h.userId, isGuest: true }))
  h.plans = [
    {
      id: 'plan-1',
      creator_id: 'user-1',
      name: 'PPL',
      goal: 'strength',
      experience_level: 'advanced',
      duration_weeks: 8,
      description: 'Heavy',
      ai_prompt: 'get strong',
      structure: { days: week },
    },
  ]
  h.settings = [{ user_id: 'user-1', current_plan_id: 'plan-1' }]
})

describe('adjusting the current plan', () => {
  const adjust = (instruction = 'more push', extra: Partial<PlanPreviewPayload> = {}) =>
    previewWorkoutPlan({ instruction, current: { ...extra, planId: 'plan-1', name: 'PPL', days: week } })

  it('sends the week and returns what was not asked about as it was', async () => {
    h.ask.mockResolvedValue(
      reply({
        days: [
          {
            day: 'Monday',
            name: 'Legs',
            rest_day: false,
            exercises: [{ id: 'Mon1', name: 'Squat', sets: 5, reps_min: 5, reps_max: 5 }],
          },
          {
            day: 'Tuesday',
            name: 'Push',
            rest_day: false,
            exercises: [
              { id: 'Tue1', name: 'Bench Press', sets: 4 },
              { id: null, name: 'Dips', sets: 3, reps_min: 8, reps_max: 12, weight: 20 },
            ],
          },
        ],
      })
    )
    const res = await adjust()

    expect(sent()[1]).toContain('"name":"Squat","sets":5,"reps_min":5,"reps_max":5,"weight_kg":100')
    expect(sent()[1]).toContain('Original request: get strong')
    expect(res).toMatchObject({
      success: true,
      data: {
        name: 'PPL',
        goal: 'strength',
        experience_level: 'advanced',
        duration_weeks: 8,
        description: 'Heavy',
        aiPrompt: 'get strong',
        frequency_per_week: 2,
        days: [
          week[0],
          {
            name: 'Push',
            exercises: [
              { ...bench, sets: 4 },
              { name: 'Dips', weight: null },
            ],
          },
          rest,
          rest,
          rest,
          rest,
          rest,
        ],
      },
    })
    expect(h.plans).toHaveLength(1)
  })

  it('keeps everything the plan prompt says, so its safety rules also apply here', async () => {
    await previewWorkoutPlan({ goalText: 'x' })
    const planPrompt = sent()[0]!
    h.ask.mockClear()
    await adjust()
    expect(sent()[0]!.startsWith(planPrompt)).toBe(true)
  })

  it('keeps what the review does not show, and takes the description only along with a new name', async () => {
    const unseen = {
      goal: 'fat_loss',
      experience_level: 'beginner',
      duration_weeks: 4,
      description: 'Check with a physio first',
    }
    const kept = { goal: 'strength', experience_level: 'advanced', duration_weeks: 8 }
    h.ask.mockResolvedValueOnce(reply({ ...aiPlan(), ...unseen, name: 'PPL' }))
    await expect(adjust()).resolves.toMatchObject({ data: { ...kept, name: 'PPL', description: 'Heavy' } })
    h.ask.mockResolvedValueOnce(reply({ ...aiPlan(), ...unseen, name: 'Check with a physio first: PPL' }))
    await expect(adjust()).resolves.toMatchObject({
      data: { ...kept, name: 'Check with a physio first: PPL', description: 'Check with a physio first' },
    })
  })

  it('tells the AI to leave a request about weights without an amount undone', async () => {
    await adjust('make bench lighter')
    expect(sent()[0]).toMatch(/names no amount[^\n]*leave that part undone: do not change names, sets, reps/)
  })

  it('keeps the original goal text, and makes none up for a plan made by hand', async () => {
    await expect(adjust()).resolves.toMatchObject({ data: { aiPrompt: 'get strong' } })
    h.plans[0]!.ai_prompt = null
    await expect(adjust()).resolves.toMatchObject({ data: { aiPrompt: null } })
  })

  it.each([
    [
      'cannot be read',
      () => {
        h.failPlanRead = true
      },
      ActionError.PLAN_READ_FAILED,
    ],
    [
      'is gone',
      () => {
        h.plans = []
      },
      ActionError.PLAN_NOT_FOUND,
    ],
    [
      "is someone else's",
      () => {
        h.userId = 'user-2'
      },
      ActionError.PLAN_NOT_FOUND,
    ],
  ])('does not make up a new plan when the current one %s', async (_what, setUp, error) => {
    setUp()
    await expect(adjust()).resolves.toEqual({ success: false, error })
    expect(h.ask).not.toHaveBeenCalled()
    expect(h.charge).not.toHaveBeenCalled()
  })

  it('refuses a reply that cannot be lined up with the week', async () => {
    h.ask.mockResolvedValue(reply({ days: [{ exercises: [] }, { exercises: [] }] }))
    await expect(adjust()).resolves.toEqual({ success: false, error: ActionError.AI_PARSE_EMPTY })
  })
})

describe('over-long requests', () => {
  const long = 'x'.repeat(PLAN_REQUEST_MAX_LENGTH + 1)
  it('are refused before anything is asked, charged or stored', async () => {
    const refused = { success: false, error: ActionError.PLAN_REQUEST_TOO_LONG }
    await expect(generateWorkoutPlan({ goalText: long, id: ID })).resolves.toEqual(refused)
    await expect(previewWorkoutPlan({ goalText: long })).resolves.toEqual(refused)
    await expect(previewWorkoutPlan({ instruction: long, current: { planId: 'plan-1', days: week } })).resolves.toEqual(
      refused
    )
    expect(h.ask).not.toHaveBeenCalled()
    expect(h.charge).not.toHaveBeenCalled()
  })
  it('are allowed up to the limit', async () => {
    await expect(previewWorkoutPlan({ goalText: long.slice(1) })).resolves.toMatchObject({ success: true })
  })
})

describe('generating a plan', () => {
  it('takes no weight from the AI', async () => {
    await generateWorkoutPlan({ goalText: 'pull', id: ID })
    expect(h.plans[1]).toMatchObject({
      id: ID,
      ai_prompt: 'pull',
      structure: { days: [{ exercises: [{ name: 'Deadlift', weight: null }] }, {}, {}, {}, {}, {}, {}] },
    })
    expect(current()).toBe(ID)
  })

  it('stores a plan with names and lists that are too long, cut to what can be stored', async () => {
    const exercises = Array.from({ length: 120 }, (_, i) => ({ name: `${i} ${'long '.repeat(60)}` }))
    h.ask.mockResolvedValue(reply({ name: 'Strong', days: [{ name: `${'x'.repeat(199)}💪`, exercises }] }))
    expect(await generateWorkoutPlan({ goalText: 'pull', id: ID })).toMatchObject({ success: true })
    const [day] = (h.plans[1]!.structure as { days: PlanDay[] }).days
    // Never half an emoji: the database refuses that.
    expect(day!.name).toBe('x'.repeat(199))
    expect(day!.exercises).toHaveLength(100)
    expect(day!.exercises.every((ex) => ex.name.length <= 200)).toBe(true)
  })

  it('uses the stored plan when the answer was lost, without asking the AI again', async () => {
    const first = await generateWorkoutPlan({ goalText: 'pull', id: ID })
    const again = await generateWorkoutPlan({ goalText: 'pull', id: ID })
    // What it left out is gone with the first answer; the weights are read from the plan.
    expect(again).toEqual({
      success: true,
      data: first.success && first.data,
      notes: { notDone: [], weights: [], taken: [] },
    })
    expect(h.ask).toHaveBeenCalledTimes(1)
    expect(h.plans).toHaveLength(2)
  })

  it('says when the plan is not active, and only activates it on the next try', async () => {
    h.failActivation = 1
    await expect(generateWorkoutPlan({ goalText: 'pull', id: ID })).resolves.toEqual({
      success: false,
      error: ActionError.PLAN_NOT_ACTIVE,
    })
    expect(current()).toBe('plan-1')
    await expect(generateWorkoutPlan({ goalText: 'pull', id: ID })).resolves.toMatchObject({
      success: true,
      data: { id: ID },
    })
    expect(current()).toBe(ID)
    expect(h.ask).toHaveBeenCalledTimes(1)
  })

  it('replaces the stored plan when the goal was changed before trying again', async () => {
    await generateWorkoutPlan({ goalText: 'pull', id: ID })
    h.ask.mockResolvedValue(reply(aiPlan('Lunge')))
    await generateWorkoutPlan({ goalText: 'legs', id: ID })
    expect(h.plans).toHaveLength(2)
    expect(h.plans[1]).toMatchObject({
      ai_prompt: 'legs',
      structure: { days: [{ exercises: [{ name: 'Lunge' }] }, {}, {}, {}, {}, {}, {}] },
    })
  })

  it('keeps the plan of a first try that finished while the second was asking', async () => {
    h.ask.mockImplementationOnce(async (): Promise<unknown> => {
      h.plans.push({ id: ID, creator_id: 'user-1', name: 'First', ai_prompt: 'pull', frequency_per_week: 1 })
      return reply(aiPlan())
    })
    await expect(generateWorkoutPlan({ goalText: 'pull', id: ID })).resolves.toMatchObject({ data: { name: 'First' } })
    expect(h.plans).toHaveLength(2)
  })

  const OTHER = '22222222-2222-4222-8222-222222222222'
  /** While the AI works on this request, the one with the other goal finishes. */
  const otherFinishesFirst = () =>
    h.ask.mockImplementationOnce(async (): Promise<unknown> => {
      await generateWorkoutPlan({ goalText: 'legs', id: OTHER })
      return reply(aiPlan())
    })

  it('does not let a slow first answer take the place of a later plan for another goal', async () => {
    otherFinishesFirst()
    await expect(generateWorkoutPlan({ goalText: 'pull', id: ID })).resolves.toEqual({
      success: false,
      error: ActionError.PLAN_SUPERSEDED,
    })
    expect(current()).toBe(OTHER)
    expect(h.plans.map((p) => p.id)).toEqual(['plan-1', OTHER])
  })

  it('lets the later request win when the earlier one finishes first', async () => {
    otherFinishesFirst()
    await expect(generateWorkoutPlan({ goalText: 'pull', id: ID, replaces: [OTHER] })).resolves.toMatchObject({
      success: true,
    })
    expect(current()).toBe(ID)
  })

  it('gives a guest the AI action back only when no model answered', async () => {
    h.ask.mockRejectedValueOnce(Object.assign(new Error('503'), { status: 503 }))
    await expect(generateWorkoutPlan({ goalText: 'pull', id: ID })).resolves.toEqual({
      success: false,
      error: ActionError.AI_PARSE_FAILED,
    })
    expect(h.refund).toHaveBeenCalledTimes(1)
    h.ask.mockResolvedValueOnce(reply({ days: [] }))
    await expect(generateWorkoutPlan({ goalText: 'pull', id: ID })).resolves.toEqual({
      success: false,
      error: ActionError.AI_PARSE_EMPTY,
    })
    expect(h.refund).toHaveBeenCalledTimes(1)
  })
})

describe('a guest whose plan could not be saved', () => {
  it.each([
    ['a goal that the database refuses', 'pull\u0000'],
    ["the id of someone else's plan", 'pull'],
  ])('pays each time for %s, which could be sent on purpose', async (_, goalText) => {
    const theirs = { id: ID, creator_id: 'user-2', name: 'Theirs', ai_prompt: 'run' }
    if (goalText === 'pull') h.plans.push({ ...theirs })
    const before = structuredClone(h.plans)
    for (const charges of [1, 2]) {
      await expect(generateWorkoutPlan({ goalText, id: ID })).resolves.toEqual({
        success: false,
        error: ActionError.DB_INSERT_FAILED,
      })
      expect(h.ask).toHaveBeenCalledTimes(charges)
      expect(h.charge).toHaveBeenCalledTimes(charges)
    }
    expect(h.refund).not.toHaveBeenCalled()
    expect(h.plans).toEqual(before)
  })

  it('pays for it, and another try asks again', async () => {
    h.failPlanInsert = true
    await expect(generateWorkoutPlan({ goalText: 'pull', id: ID })).resolves.toEqual({
      success: false,
      error: ActionError.DB_INSERT_FAILED,
    })
    expect(current()).toBe('plan-1')
    h.failPlanInsert = false
    await expect(generateWorkoutPlan({ goalText: 'pull', id: ID })).resolves.toMatchObject({ success: true })
    expect(h.charge).toHaveBeenCalledTimes(2)
    expect(h.refund).not.toHaveBeenCalled()
  })

  it('pays for one that is stored but not active yet, which another try finds', async () => {
    h.failActivation = 1
    await generateWorkoutPlan({ goalText: 'pull', id: ID })
    await expect(generateWorkoutPlan({ goalText: 'pull', id: ID })).resolves.toMatchObject({ success: true })
    expect(h.charge).toHaveBeenCalledTimes(1)
    expect(h.refund).not.toHaveBeenCalled()
  })

  it('is checked once, so that sign-in cannot fail after the AI action was charged', async () => {
    h.auth
      .mockResolvedValueOnce({ ok: true, userId: 'user-1', isGuest: true })
      .mockRejectedValue(new Error('auth is down'))
    await expect(generateWorkoutPlan({ goalText: 'pull', id: ID })).resolves.toMatchObject({
      success: true,
      data: { id: ID },
    })
    expect(h.auth).toHaveBeenCalledTimes(1)
  })
})

describe('storing under one id', () => {
  it('creates one plan when the save is repeated, with the latest content', async () => {
    const plan = { name: 'Mine', frequency_per_week: 2, days: week }
    await createCustomPlan(plan, ID)
    await expect(createCustomPlan({ ...plan, name: 'Mine, edited' }, ID)).resolves.toMatchObject({
      success: true,
      data: { id: ID },
    })
    expect(h.plans.map((p) => p.name)).toEqual(['PPL', 'Mine, edited'])
  })

  it("never touches someone else's plan", async () => {
    h.plans.push({ id: ID, creator_id: 'user-2', name: 'Theirs' })
    await expect(createCustomPlan({ name: 'New', frequency_per_week: 2, days: week }, ID)).resolves.toEqual({
      success: false,
      error: ActionError.DB_INSERT_FAILED,
    })
    expect(h.plans[1]).toEqual({ id: ID, creator_id: 'user-2', name: 'Theirs' })
    expect(current()).toBe('plan-1')
  })

  it('refuses an id that is not one', async () => {
    await expect(createCustomPlan({ name: 'x', frequency_per_week: 1, days: week }, 'plan')).resolves.toMatchObject({
      success: false,
    })
    expect(h.plans).toHaveLength(1)
  })
})
