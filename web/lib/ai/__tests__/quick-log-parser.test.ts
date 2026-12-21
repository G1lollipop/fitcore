import { describe, expect, it, vi } from 'vitest'

// The default client only needs to import; split tests pass their own.
vi.mock('@/lib/ai/openai-compatible-client', () => ({ openai: {} }))

import type { ChatClient } from '../chat-completion'
import {
  addNutrition,
  isTransientAiFailure,
  QUICK_LOG_SYSTEM_PROMPT,
  splitQuickLog,
  toQuickLogItems,
  usableGeminiEstimate,
  type ParsedSegment,
} from '../quick-log-parser'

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

describe('addNutrition', () => {
  it("keeps Gemini's estimate for every food and passes workouts through", () => {
    const result = addNutrition([eggs, rice, run])
    expect(result).toEqual([
      { ...eggs, nutrition_source: 'gemini' },
      { ...rice, nutrition_source: 'gemini' },
      run,
    ])
  })

  it.each([
    ['no estimate', {}],
    ['missing macros', { calories: 150 }],
    ['a negative value', { ...GEMINI, fat: -1 }],
    ['a string', { ...GEMINI, calories: '150' as unknown as number }],
    ['an implausible value', { ...GEMINI, calories: 25_000 }],
  ])('fails the whole entry when a food has %s', (_label, estimate) => {
    const segment: ParsedSegment = { kind: 'food', food_name: 'two eggs', ...estimate }
    expect(usableGeminiEstimate(segment)).toBeNull()
    let failure: unknown
    try {
      addNutrition([rice, segment, run])
    } catch (error) {
      failure = error
    }
    expect(failure).toBeInstanceOf(Error)
    expect(isTransientAiFailure(failure)).toBe(false)
  })

  it('fails when a food has no description', () => {
    expect(() => addNutrition([{ kind: 'food', food_name: ' ', ...GEMINI }])).toThrow(
      'missing its description'
    )
  })

  it('accepts an explicit zero-calorie estimate, such as water', () => {
    const zero = { calories: 0, protein: 0, carbs: 0, fat: 0 }
    expect(addNutrition([{ kind: 'food', food_name: 'a glass of water', ...zero }])).toEqual([
      { kind: 'food', food_name: 'a glass of water', ...zero, nutrition_source: 'gemini' },
    ])
  })

  it('accepts Gemini estimates up to the bounds and keeps only the four numbers', () => {
    const atBounds = { calories: 5000, protein: 500, carbs: 1000, fat: 500 }
    const segment = { kind: 'food', food_name: 'feast', ...atBounds, note: 'x' } as ParsedSegment
    expect(usableGeminiEstimate(segment)).toEqual(atBounds)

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
})

describe('toQuickLogItems', () => {
  it('records Gemini as the nutrition source', () => {
    const { results } = toQuickLogItems(addNutrition([eggs, run]), '2026-11-20T00:00:00.000Z')
    expect(results.map((r) => (r.kind === 'food' ? r.nutritionSource : r.kind))).toEqual([
      'gemini',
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
