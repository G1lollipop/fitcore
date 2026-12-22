import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ read: vi.fn(), upsert: vi.fn(), ai: vi.fn(), charge: vi.fn(), refund: vi.fn() }))
vi.mock('@/lib/auth/require-user', () => ({
  authedUserId: async () => ({ ok: true, userId: 'user-1', isGuest: true }),
  getUserIdOrNull: vi.fn(),
}))
vi.mock('@/lib/auth/guest-ai-credit', () => ({ chargeGuestAiCredit: mocks.charge, refundGuestAiCredit: mocks.refund }))
vi.mock('@/lib/ai/chat-completion', () => ({ createChatCompletion: mocks.ai }))
vi.mock('@/lib/supabaseClient', () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mocks.read }) }),
      upsert: mocks.upsert,
    }),
  },
}))

import { calculateDailyTargets } from '@/lib/metrics/daily-targets'
import { getNutritionTip, saveOnboardingData, type OnboardingData } from '../onboarding'

const person = {
  gender: 'male',
  age: 30,
  height: 180,
  weight: 80,
  activityLevel: 'moderate',
  goal: 'lose',
} satisfies OnboardingData
const suggest = (of: OnboardingData) => {
  const { calories, protein, carbs, fat } = calculateDailyTargets(of, of.goal ?? null)
  return { calories, protein, carbs, fat }
}
const refused = (error: string) => ({ success: false, error })

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.charge.mockResolvedValue(null)
  mocks.ai.mockResolvedValue({ choices: [{ message: { content: 'Eat well.' } }] })
  mocks.read.mockResolvedValue({ data: null, error: null })
  mocks.upsert.mockResolvedValue({ error: null })
})

it('asks the AI for a tip without telling it the goal', async () => {
  expect(await getNutritionTip(person)).toEqual({ success: true, tip: 'Eat well.' })
  await getNutritionTip({ ...person, goal: 'gain' })
  const [first, second] = mocks.ai.mock.calls.map(([, request]) => request.messages[0].content)
  expect(first).toBe(second)
  expect(first).toContain('- TDEE: 2759 kcal')
})

it('says so when there is no tip, and does not ask the AI for a guest without credit', async () => {
  mocks.ai.mockRejectedValueOnce(Object.assign(new Error('busy'), { status: 503 }))
  expect(await getNutritionTip(person)).toEqual(refused('AI_UNAVAILABLE'))
  expect(mocks.refund).toHaveBeenCalledWith('user-1', true)
  mocks.ai.mockClear()
  mocks.charge.mockResolvedValue('DEMO_LIMIT_REACHED')
  expect(await getNutritionTip(person)).toEqual(refused('DEMO_LIMIT_REACHED'))
  expect(mocks.ai).not.toHaveBeenCalled()
})

it('stores goal, profile and targets together, for a new user and beside other preferences', async () => {
  expect(await saveOnboardingData(person, suggest(person))).toEqual({ success: true })
  expect(mocks.upsert.mock.calls[0]![0]).toMatchObject({
    user_id: 'user-1',
    weight: 80,
    preferences: { goal: 'lose' },
    target_calories: 2350,
  })

  mocks.read.mockResolvedValue({
    data: { preferences: { units: 'lb', customTargets: true } },
    error: null,
  })
  await saveOnboardingData(person, suggest(person))
  expect(mocks.upsert.mock.calls[1]![0].preferences).toEqual({ units: 'lb', goal: 'lose' })
})

it('marks adjusted targets as custom, within the limits for typed ones', async () => {
  const typed = { ...suggest(person), calories: 2100 }
  expect(await saveOnboardingData(person, typed, { custom: true })).toEqual({ success: true })
  expect(mocks.upsert.mock.calls[0]![0]).toMatchObject({
    preferences: { goal: 'lose', customTargets: true },
    target_calories: 2100,
  })
  expect(await saveOnboardingData(person, { ...typed, calories: 799 }, { custom: true })).toEqual(
    refused('CALORIE_TARGET_INVALID')
  )
  expect(mocks.upsert).toHaveBeenCalledTimes(1)
})

it('refuses numbers that are not the suggested ones, and a goal that is not on offer', async () => {
  expect(await saveOnboardingData(person, { ...suggest(person), calories: 900 })).toEqual(
    refused('TARGETS_OUTDATED')
  )
  const teen = { ...person, age: 17 }
  for (const custom of [false, true]) {
    expect(await saveOnboardingData(teen, suggest(teen), { custom })).toEqual(
      refused('GOAL_UNAVAILABLE')
    )
  }
  expect(mocks.upsert).not.toHaveBeenCalled()
})

it('writes nothing when the stored preferences cannot be read', async () => {
  mocks.read.mockResolvedValue({ data: null, error: { message: 'timeout' } })
  expect(await saveOnboardingData(person, suggest(person))).toEqual(refused('SAVE_FAILED'))
  expect(mocks.upsert).not.toHaveBeenCalled()
})
