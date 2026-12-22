import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  charge: vi.fn(),
  refund: vi.fn(),
}))
vi.mock('@/lib/ai/gemini-client', () => ({ generateVisionJson: mocks.generate }))
vi.mock('@/lib/auth/require-user', () => ({
  authedUserId: async () => ({ ok: true, userId: 'guest-1', isGuest: true }),
}))
vi.mock('@/lib/auth/guest-ai-credit', () => ({
  chargeGuestAiCredit: mocks.charge,
  refundGuestAiCredit: mocks.refund,
}))

import { parseFoodFromPhoto } from '../parseFoodFromPhoto'

const reply = {
  food_name: 'Chicken and rice',
  calories: 520,
  protein: 48,
  carbs: 52,
  fat: 12,
  confidence: 0.9,
  notes: '',
  from_label: false,
  parts: [
    { name: 'Chicken', calories: 285, protein: 43, carbs: 1, fat: 11 },
    { name: 'Rice', calories: 235, protein: 5, carbs: 51, fat: 1 },
  ],
}

function send(answer: unknown, caption?: string) {
  mocks.generate.mockResolvedValue({
    text: typeof answer === 'string' ? answer : JSON.stringify(answer),
    model: 'test',
  })
  const fd = new FormData()
  fd.append('photo', new File(['jpeg'], 'meal.jpg', { type: 'image/jpeg' }))
  if (caption !== undefined) fd.append('caption', caption)
  return parseFoodFromPhoto(fd)
}
/** The text of the request; the image is the last part. */
const prompts = () => (mocks.generate.mock.calls[0]![0] as unknown[]).filter((p) => typeof p === 'string')

beforeEach(() => {
  vi.clearAllMocks()
  mocks.charge.mockResolvedValue(null)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('parseFoodFromPhoto', () => {
  it('returns one entry with its parts, for one AI call and one guest charge', async () => {
    const { success, data } = await send(reply)
    expect(success).toBe(true)
    expect(data).toMatchObject({
      food_name: 'Chicken and rice', calories: 520, protein: 48, carbs: 52, fat: 12,
      fromLabel: false, problems: [], parts: reply.parts,
    })
    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(mocks.charge).toHaveBeenCalledTimes(1)
    expect(mocks.refund).not.toHaveBeenCalled()
  })

  it.each([
    ['missing', undefined],
    ['malformed', [{ name: 'Chicken' }]],
    ['not adding up', [reply.parts[0]]],
  ])('still gives the total when the parts are %s', async (_, parts) => {
    const { data } = await send({ ...reply, parts })
    expect(data).toMatchObject({ calories: 520, problems: [] })
    expect(data!.parts).toEqual([
      { name: 'Chicken and rice', calories: 520, protein: 48, carbs: 52, fat: 12 },
    ])
  })

  it('sends a caption along, cut to length and quoted, and nothing extra without one', async () => {
    await send(reply)
    expect(prompts()).toHaveLength(1)
    mocks.generate.mockClear()
    await send(reply, '  ')
    expect(prompts()).toHaveLength(1)
    mocks.generate.mockClear()
    await send(reply, ` half the "rice" ${'x'.repeat(5000)}`)
    expect(prompts()).toHaveLength(2)
    expect(prompts()[1]).toContain('half the \\"rice\\"')
    expect((prompts()[1] as string).length).toBeLessThan(700)
  })

  it('keeps the printed values of a label exactly, and says where they come from', async () => {
    const label = {
      ...reply, food_name: 'Protein bar', calories: 210, protein: 20, carbs: 23, fat: 7,
      from_label: true, notes: 'One bar', parts: [{ name: 'Bar', calories: 205, protein: 20, carbs: 22, fat: 7 }],
    }
    const { data } = await send(label)
    expect(data).toMatchObject({ calories: 210, carbs: 23, fromLabel: true, notes: 'One bar', problems: [] })
    expect(data!.parts[0]).toMatchObject({ calories: 210, carbs: 23 })
    expect((await send({ ...label, from_label: 'no' })).data!.fromLabel).toBe(false)
  })

  it.each([
    ['negative', { calories: -520 }, ['calories']],
    ['absurd', { calories: 52_000 }, ['calories']],
    ['not a number', { protein: 'lots' }, ['protein']],
    ['missing', { fat: undefined }, ['fat']],
    ['calories unlike the macros', { calories: 1900 }, ['mismatch']],
  ])('reports numbers that must not be saved unseen: %s', async (_, change, problems) => {
    expect((await send({ ...reply, ...change })).data!.problems).toEqual(problems)
  })

  it.each([['85', 85], ['text', 'high'], ['missing', undefined]])(
    'does not take a malformed confidence (%s) for certainty',
    async (_, confidence) => {
      expect((await send({ ...reply, confidence })).data!.confidence).toBe(0)
    }
  )

  it('has a named food reviewed when both its numbers and its confidence are unusable', async () => {
    const { data } = await send({ food_name: 'Stew' })
    expect(data).toMatchObject({ food_name: 'Stew', calories: 0, confidence: 0 })
    expect(data!.problems).toHaveLength(4)
  })

  it('says when there is no food, and when the reply is not an object', async () => {
    const none = { food_name: '', calories: 0, protein: 0, carbs: 0, fat: 0, confidence: 0, notes: 'No food detected' }
    expect(await send(none)).toEqual({ success: false, error: 'No food detected' })
    // However sure it says it is.
    expect(await send({ ...none, confidence: 0.95 })).toEqual({ success: false, error: 'No food detected' })
    expect((await send({ ...none, confidence: 0.95, food_name: 'Water' })).success).toBe(true)
    for (const bad of ['null', '[]', '12', 'Sorry, no']) {
      expect((await send(bad)).success).toBe(false)
    }
  })
})
