import { quickLogItemsToRows } from '@/lib/queries/quick-log-rows'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The default client only needs to import; split tests pass their own.
vi.mock('@/lib/ai/models/openai-compatible-client', () => ({ openai: {} }))

import { createChatCompletion, type ChatClient } from '@/lib/ai/models/chat-completion'
import {
  AI_ATTEMPT_TIMEOUT_MS,
  AI_TOTAL_TIMEOUT_MS,
  AttemptTimeoutError,
  GEMINI_GENERATION_MODELS,
  isTransientAiFailure,
} from '@/lib/ai/models/model'
import {
  addNutrition,
  ImplausibleWorkoutError,
  QUICK_LOG_SYSTEM_PROMPT,
  QUICK_LOG_TIMEOUTS,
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
  it("keeps Gemini's estimate for every food and leaves plausible workouts as they are", () => {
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

describe('addNutrition on workouts', () => {
  const workout = (numbers: Record<string, unknown>) =>
    ({ kind: 'workout', workout_name: 'Rowing', sets: null, duration_minutes: 20, calories_burned: 180, ...numbers }) as ParsedSegment

  it.each([
    ['a negative burn', { calories_burned: -180 }],
    ['a negative duration', { duration_minutes: -20 }],
    ['negative sets', { sets: -3 }],
    ['a huge burn', { calories_burned: 50_000, duration_minutes: 1440 }],
    ['more burned than the time allows', { calories_burned: 5000 }],
    ['days of training', { duration_minutes: 5000 }],
    ['hundreds of sets', { sets: 900 }],
    ['words for a number', { calories_burned: 'about 180' }],
    ['an empty text', { duration_minutes: '' }],
    ['a list', { duration_minutes: [20] }],
    ['no burn', { calories_burned: undefined }],
    ['no duration', { duration_minutes: null }],
    ['sets that are not a number', { sets: 'three' }],
    ['an infinite value', { calories_burned: Infinity }],
  ])('fails the whole entry for %s', (_what, numbers) => {
    expect(() => addNutrition([eggs, workout(numbers)])).toThrow(ImplausibleWorkoutError)
  })

  it.each([
    ['a stated number of sets', { sets: 3 }, { sets: 3 }],
    ['no sets', { sets: undefined }, { sets: null }],
    ['numbers sent as text', { duration_minutes: '20', calories_burned: ' 180 ' }, {}],
    ['fractions, rounded', { duration_minutes: 19.6, calories_burned: 180.4 }, {}],
    ['reps with next to no time', { duration_minutes: 1, calories_burned: 90 }, { durationMinutes: 1, caloriesBurned: 90 }],
    ['a marathon', { duration_minutes: 240, calories_burned: 3000 }, { durationMinutes: 240, caloriesBurned: 3000 }],
  ])('keeps %s', (_what, numbers, expected) => {
    const { results } = toQuickLogItems(addNutrition([workout(numbers)]), '2026-11-20T00:00:00.000Z')
    expect(results).toEqual([
      expect.objectContaining({ name: 'Rowing', sets: null, durationMinutes: 20, caloriesBurned: 180, ...expected }),
    ])
  })
})

describe('toQuickLogItems', () => {
  it('gives the items times in the order they were typed, the same ones the page shows', () => {
    const at = '2026-11-20T00:00:00.999Z'
    const saved = toQuickLogItems(addNutrition([eggs, run, eggs, eggs]), at)
    const shown = quickLogItemsToRows(saved.results, at)
    expect(shown.foods.map((row) => row.logged_at)).toEqual([
      '2026-11-20T00:00:00.999Z',
      '2026-11-20T00:00:01.001Z',
      '2026-11-20T00:00:01.002Z',
    ])
    expect(shown.foods).toEqual(saved.dietLogs)
    expect(shown.workouts).toEqual(saved.workoutLogs)
  })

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

describe('splitQuickLog: time limits', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  /** A client whose first `hanging` models never answer; records when each model starts and is cancelled. */
  function stalling(hanging: number) {
    const start = Date.now()
    const started: { model: string; atMs: number }[] = []
    const cancelled: { model: string; atMs: number }[] = []
    const create = (params: { model: string }, request: { signal: AbortSignal }) => {
      const { model } = params
      started.push({ model, atMs: Date.now() - start })
      if (started.length > hanging) {
        return Promise.resolve({
          model,
          choices: [{ message: { content: JSON.stringify({ items: [eggs] }) } }],
        })
      }
      request.signal.addEventListener('abort', () =>
        cancelled.push({ model, atMs: Date.now() - start })
      )
      return new Promise(() => {})
    }
    const client = { chat: { completions: { create } } } as unknown as ChatClient
    return { client, started, cancelled }
  }

  const [FIRST, SECOND, THIRD, FOURTH] = GEMINI_GENERATION_MODELS

  it('gives each model 8 s and the whole parse 25 s', () => {
    expect(QUICK_LOG_TIMEOUTS).toEqual({ attemptTimeoutMs: 8_000, totalTimeoutMs: 25_000 })
  })

  it('cancels a hung model after 8 s and uses the next one', async () => {
    const { client, started, cancelled } = stalling(1)
    const pending = splitQuickLog('two eggs', { chatClient: client })

    await vi.advanceTimersByTimeAsync(7_999)
    expect(started).toEqual([{ model: FIRST, atMs: 0 }])
    await vi.advanceTimersByTimeAsync(1)

    expect(await pending).toEqual({ segments: [eggs], model: SECOND, nothingToLog: false })
    expect(cancelled).toEqual([{ model: FIRST, atMs: 8_000 }])
  })

  it('fails as retryable after 25 s when every model hangs', async () => {
    const { client, started, cancelled } = stalling(Infinity)
    const start = Date.now()
    const pending = splitQuickLog('two eggs', { chatClient: client }).catch((error: unknown) => ({
      error,
      atMs: Date.now() - start,
    }))
    await vi.advanceTimersByTimeAsync(AI_TOTAL_TIMEOUT_MS)

    const failure = (await pending) as { error: unknown; atMs: number }
    expect(failure.atMs).toBe(25_000)
    expect(failure.error).toBeInstanceOf(AttemptTimeoutError)
    expect(isTransientAiFailure(failure.error)).toBe(true)
    // The last model gets what is left of the total.
    expect(started).toEqual([
      { model: FIRST, atMs: 0 },
      { model: SECOND, atMs: 8_000 },
      { model: THIRD, atMs: 16_000 },
      { model: FOURTH, atMs: 24_000 },
    ])
    expect(cancelled.at(-1)).toEqual({ model: FOURTH, atMs: 25_000 })
  })

  it('leaves the default limits of other callers at 30 s and 75 s', async () => {
    expect([AI_ATTEMPT_TIMEOUT_MS, AI_TOTAL_TIMEOUT_MS]).toEqual([30_000, 75_000])

    const { client, started, cancelled } = stalling(1)
    const pending = createChatCompletion(
      GEMINI_GENERATION_MODELS,
      { messages: [{ role: 'user', content: 'hello' }] },
      { client }
    )
    await vi.advanceTimersByTimeAsync(29_999)
    expect(started).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)

    expect((await pending).model).toBe(SECOND)
    expect(cancelled).toEqual([{ model: FIRST, atMs: 30_000 }])
  })
})

describe('displayFoodName', () => {
  it('drops a lone leading article and capitalizes', async () => {
    const { displayFoodName } = await import('@/lib/ai/quick-log/quick-log-parser')
    expect(displayFoodName('a banana')).toBe('Banana')
    expect(displayFoodName('an apple and peanut butter')).toBe('Apple and peanut butter')
    expect(displayFoodName('The chicken caesar salad')).toBe('Chicken caesar salad')
  })

  it('keeps portions, words that start with an article, and falls back when empty', async () => {
    const { displayFoodName } = await import('@/lib/ai/quick-log/quick-log-parser')
    expect(displayFoodName('2 eggs')).toBe('2 eggs')
    expect(displayFoodName('30g whey protein')).toBe('30g whey protein')
    expect(displayFoodName('apple')).toBe('Apple')
    expect(displayFoodName('a')).toBe('A')
    expect(displayFoodName('  ')).toBe('Unknown food')
    expect(displayFoodName(undefined)).toBe('Unknown food')
  })
})
