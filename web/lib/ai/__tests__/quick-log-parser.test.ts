import { afterEach, describe, expect, it, vi } from 'vitest'

// The default client only needs to import; split tests pass their own.
vi.mock('@/lib/ai/openai-compatible-client', () => ({ openai: {} }))

import type { ChatClient } from '../chat-completion'
import { UnknownNutritionEstimateError } from '../nutrition-client'
import {
  addNutrition,
  isTransientAiFailure,
  QUICK_LOG_SYSTEM_PROMPT,
  QWEN_BUDGET_MS,
  splitQuickLog,
  toQuickLogItems,
  usableGeminiEstimate,
  type ParsedSegment,
} from '../quick-log-parser'

const QWEN = { calories: 143, protein: 13, carbs: 1, fat: 10 }
const GEMINI = { calories: 150, protein: 12, carbs: 2, fat: 11 }
const eggs: ParsedSegment = { kind: 'food', food_name: 'two eggs', ...GEMINI }
const rice: ParsedSegment = {
  kind: 'food',
  food_name: 'a bowl of rice',
  calories: 240,
  protein: 4,
  carbs: 53,
  fat: 0,
}
const run: ParsedSegment = {
  kind: 'workout',
  workout_name: 'Running',
  sets: null,
  duration_minutes: 30,
  calories_burned: 330,
}

const after = <T>(ms: number, value: T) =>
  new Promise<T>((resolve) => setTimeout(() => resolve(value), ms))
const failAfter = (ms: number, error: Error) =>
  new Promise<never>((_, reject) => setTimeout(() => reject(error), ms))

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('addNutrition with the Gemini fallback', () => {
  it('uses Qwen when it answers within the budget, even when Gemini gave an estimate', async () => {
    const [food] = await addNutrition([eggs], {
      fetchNutrition: () => after(5, QWEN),
      qwenBudgetMs: 200,
    })
    expect(food).toMatchObject({ ...QWEN, nutrition_source: 'qwen' })
  })

  it('records v2 estimates as gemma-v2', async () => {
    const [food] = await addNutrition([eggs], {
      fetchNutrition: () => after(5, { ...QWEN, nutritionSource: 'gemma-v2' }),
      qwenBudgetMs: 200,
    })
    expect(food).toMatchObject({ ...QWEN, nutrition_source: 'gemma-v2' })
  })

  it("saves Gemini's estimate when Qwen misses the budget, without waiting for it", async () => {
    let settled = false
    const late = after(300, QWEN).then((v) => {
      settled = true
      return v
    })
    const started = Date.now()
    const result = await addNutrition([eggs], { fetchNutrition: () => late, qwenBudgetMs: 40 })
    expect(Date.now() - started).toBeLessThan(250)
    expect(settled).toBe(false)
    expect(result[0]).toMatchObject({ ...GEMINI, nutrition_source: 'gemini' })

    // The late answer arrives and changes nothing that was returned.
    await late
    expect(result[0]).toMatchObject({ ...GEMINI, nutrition_source: 'gemini' })
  })

  it.each([
    ['503', new Error('Modal API returned 503')],
    ['429', new Error('Modal API returned 429')],
    ['a network failure', new TypeError('fetch failed')],
  ])('falls back to Gemini when Qwen fails transiently (%s)', async (_label, error) => {
    const [food] = await addNutrition([eggs], {
      fetchNutrition: () => failAfter(5, error),
      qwenBudgetMs: 200,
    })
    expect(food).toMatchObject({ ...GEMINI, nutrition_source: 'gemini' })
  })

  it('uses a validated Gemini estimate for an explicit v2 unknown', async () => {
    const [food] = await addNutrition([eggs], {
      fetchNutrition: () => Promise.reject(new UnknownNutritionEstimateError()),
      qwenBudgetMs: 200,
    })
    expect(food).toMatchObject({ ...GEMINI, nutrition_source: 'gemini' })
  })

  it('fails closed on v2 unknown when no validated Gemini estimate exists', async () => {
    const unknown = new UnknownNutritionEstimateError()
    await expect(
      addNutrition([{ kind: 'food', food_name: 'unidentified meal' }], {
        fetchNutrition: () => Promise.reject(unknown),
        qwenBudgetMs: 200,
      })
    ).rejects.toBe(unknown)
  })

  it('does not fall back on a non-transient Qwen error', async () => {
    const error = new Error('Modal API returned 400')
    await expect(
      addNutrition([eggs], { fetchNutrition: () => failAfter(5, error), qwenBudgetMs: 200 })
    ).rejects.toBe(error)
  })

  it('fails transiently when Qwen misses the budget and Gemini gave no usable estimate', async () => {
    const noEstimate: ParsedSegment = { kind: 'food', food_name: 'two eggs' }
    const failure = await addNutrition([noEstimate], {
      fetchNutrition: () => after(300, QWEN),
      qwenBudgetMs: 20,
    }).catch((e: unknown) => e)
    expect(failure).toBeInstanceOf(Error)
    expect((failure as Error).name).toBe('TimeoutError')
    expect(isTransientAiFailure(failure)).toBe(true)
  })

  it.each([
    ['missing macros', { calories: 150 }],
    ['a negative value', { ...GEMINI, fat: -1 }],
    ['all zeros', { calories: 0, protein: 0, carbs: 0, fat: 0 }],
    ['a string', { ...GEMINI, calories: '150' as unknown as number }],
    ['an implausible value', { ...GEMINI, calories: 25_000 }],
  ])('treats a Gemini estimate with %s as unusable', async (_label, estimate) => {
    const segment: ParsedSegment = { kind: 'food', food_name: 'two eggs', ...estimate }
    expect(usableGeminiEstimate(segment)).toBeNull()
    const error = new Error('Modal API returned 503')
    await expect(
      addNutrition([segment], { fetchNutrition: () => failAfter(5, error), qwenBudgetMs: 200 })
    ).rejects.toBe(error)
  })

  it('accepts Gemini estimates up to the bounds and keeps only the four numbers', () => {
    const atBounds = { calories: 5000, protein: 500, carbs: 1000, fat: 500 }
    const segment = { kind: 'food', food_name: 'feast', ...atBounds, note: 'x' } as ParsedSegment
    expect(usableGeminiEstimate(segment)).toEqual(atBounds)
    expect(
      usableGeminiEstimate({
        kind: 'food',
        food_name: 'tea',
        calories: 0,
        protein: 0,
        carbs: 0.1,
        fat: 0,
      })
    ).toEqual({ calories: 0, protein: 0, carbs: 0.1, fat: 0 })

    for (const outside of [
      { ...atBounds, calories: 5000.5 },
      { ...atBounds, protein: 500.5 },
      { ...atBounds, carbs: 1001 },
      { ...atBounds, fat: Infinity },
      { ...atBounds, calories: Number.NaN },
    ]) {
      expect(usableGeminiEstimate({ kind: 'food', food_name: 'feast', ...outside })).toBeNull()
    }
  })

  it('mixes sources per food in one entry and passes workouts through', async () => {
    const result = await addNutrition([eggs, rice, run], {
      fetchNutrition: (meal) => (meal === 'two eggs' ? after(5, QWEN) : after(300, QWEN)),
      qwenBudgetMs: 60,
    })
    expect(result[0]).toMatchObject({ ...QWEN, nutrition_source: 'qwen' })
    expect(result[1]).toMatchObject({
      calories: 240,
      protein: 4,
      carbs: 53,
      fat: 0,
      nutrition_source: 'gemini',
    })
    expect(result[2]).toEqual(run)
  })

  it('starts the Qwen calls in parallel', async () => {
    const started: number[] = []
    const t0 = Date.now()
    await addNutrition([eggs, { ...rice }], {
      fetchNutrition: () => {
        started.push(Date.now() - t0)
        return after(50, QWEN)
      },
      qwenBudgetMs: 500,
    })
    expect(started).toHaveLength(2)
    expect(Math.max(...started)).toBeLessThan(30)
  })

  it('defaults to an 8 s budget, overridable with QUICK_LOG_QWEN_BUDGET_MS', async () => {
    expect(QWEN_BUDGET_MS).toBe(8000)
    vi.stubEnv('QUICK_LOG_QWEN_BUDGET_MS', '30')
    const [food] = await addNutrition([eggs], { fetchNutrition: () => after(300, QWEN) })
    expect(food.nutrition_source).toBe('gemini')
  })
})

describe('toQuickLogItems', () => {
  it('records each food result’s nutrition source (Qwen when unset)', () => {
    const { results } = toQuickLogItems(
      [{ ...eggs, nutrition_source: 'gemini' }, { kind: 'food', food_name: 'toast', ...QWEN }, run],
      '2026-11-20T00:00:00.000Z'
    )
    expect(results.map((r) => (r.kind === 'food' ? r.nutritionSource : r.kind))).toEqual([
      'gemini',
      'qwen',
      'workout',
    ])
  })
})

describe('split prompt', () => {
  it('asks Gemini for a per-food estimate', () => {
    expect(QUICK_LOG_SYSTEM_PROMPT).toContain(
      'calories: int (kcal), protein: int (g), carbs: int (g), fat: int (g)'
    )
    expect(QUICK_LOG_SYSTEM_PROMPT).not.toContain('Do not estimate nutrition')
  })

  it('allows an empty list for input that logs nothing, and no longer forbids it', () => {
    expect(QUICK_LOG_SYSTEM_PROMPT).toContain('return { "items": [] }')
    expect(QUICK_LOG_SYSTEM_PROMPT).not.toContain('never return empty')
  })
})

/** A chat client whose first model answers with `content`. */
const replies = (content: string | null): ChatClient =>
  ({
    chat: {
      completions: {
        create: async () => ({
          model: 'stub-model',
          choices: [{ message: { content } }],
        }),
      },
    },
  }) as unknown as ChatClient

describe('splitQuickLog: nothing to log vs an unusable reply', () => {
  it.each([
    ['an empty items list', '{"items": []}'],
    ['an empty bare array', '[]'],
  ])('reports nothing to log for %s', async (_label, content) => {
    expect(await splitQuickLog('is creatine safe?', { chatClient: replies(content) })).toEqual({
      segments: [],
      model: 'stub-model',
      nothingToLog: true,
    })
  })

  it.each([
    ['no content', null],
    ['text that is not JSON', 'Sorry, I can only log food.'],
    ['an object without items', '{"result": "none"}'],
    ['items of no known kind', '{"items": [{"kind": "question", "text": "is creatine safe?"}]}'],
  ])('reports an unusable reply, not nothing to log, for %s', async (_label, content) => {
    const split = await splitQuickLog('is creatine safe?', { chatClient: replies(content) })
    expect(split.segments).toEqual([])
    expect(split.nothingToLog).toBe(false)
  })

  it('keeps only the logged items from a mixed reply', async () => {
    const split = await splitQuickLog('I ate two eggs. Is creatine safe?', {
      chatClient: replies(JSON.stringify({ items: [eggs] })),
    })
    expect(split).toEqual({ segments: [eggs], model: 'stub-model', nothingToLog: false })
  })
})

describe('displayFoodName', () => {
  it('drops a lone leading article and capitalizes', async () => {
    const { displayFoodName } = await import('@/lib/ai/quick-log-parser')
    expect(displayFoodName('a banana')).toBe('Banana')
    expect(displayFoodName('an apple and peanut butter')).toBe('Apple and peanut butter')
    expect(displayFoodName('The chicken caesar salad')).toBe('Chicken caesar salad')
  })

  it('keeps portions, words that start with an article, and falls back when empty', async () => {
    const { displayFoodName } = await import('@/lib/ai/quick-log-parser')
    expect(displayFoodName('2 eggs')).toBe('2 eggs')
    expect(displayFoodName('30g whey protein')).toBe('30g whey protein')
    expect(displayFoodName('apple')).toBe('Apple')
    expect(displayFoodName('a')).toBe('A')
    expect(displayFoodName('  ')).toBe('Unknown food')
    expect(displayFoodName(undefined)).toBe('Unknown food')
  })
})
