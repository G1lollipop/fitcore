// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/models/openai-compatible-client', () => ({ openai: {} }))

import type { ChatClient } from '../chat-completion'
import {
  GEMINI_GENERATION_MODELS,
  isTransientAiFailure,
  LAST_RESORT_MODEL,
  QUICK_LOG_MODELS,
  withModelFallback,
} from '../model'
import { parseModelJson } from '../model-json'
import { addNutrition, splitQuickLog } from '@/lib/ai/quick-log/quick-log-parser'

const GEMINI = [...GEMINI_GENERATION_MODELS]
const FIFTH = GEMINI[4]
const status = (code: number) => Object.assign(new Error(`${code}`), { status: code })
const egg = { kind: 'food', food_name: 'an egg', calories: 72, protein: 6, carbs: 0, fat: 5 }
const fenced = '```json\n' + JSON.stringify({ items: [egg] }) + '\n```'

/** Gemini is out of quota; `last` answers for the last resort, one entry per call. */
function client(last: Array<string | Error>) {
  const asked: Array<Record<string, unknown>> = []
  const create = async (params: Record<string, unknown>) => {
    asked.push(params)
    if (params.model !== LAST_RESORT_MODEL) throw status(429)
    const next = last.shift()
    if (typeof next !== 'string') throw next
    return { model: params.model, choices: [{ message: { content: next } }] }
  }
  return { asked, chatClient: { chat: { completions: { create } } } as unknown as ChatClient }
}

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('the last resort of Quick Log', () => {
  it('answers after all Gemini models, with minimal thinking, and is recorded', async () => {
    const { asked, chatClient } = client([fenced])
    const split = await splitQuickLog('an egg', { chatClient, models: QUICK_LOG_MODELS })

    expect(asked.map((p) => p.model)).toEqual([...GEMINI, LAST_RESORT_MODEL])
    expect(asked.map((p) => p.reasoning_effort)).toEqual([...GEMINI.map(() => undefined), 'minimal'])
    expect(split.model).toBe(LAST_RESORT_MODEL)
    expect(addNutrition(split.segments)).toEqual([{ ...egg, nutrition_source: 'gemma-4' }])
  })

  it.each([`models/${LAST_RESORT_MODEL}`, `${LAST_RESORT_MODEL}-001`])(
    'is recorded when it calls itself %s',
    async (model) => {
      const create = async () => ({ model, choices: [{ message: { content: fenced } }] })
      const chatClient = { chat: { completions: { create } } } as unknown as ChatClient
      const { segments } = await splitQuickLog('an egg', { chatClient, models: QUICK_LOG_MODELS })
      expect(addNutrition(segments)).toMatchObject([{ nutrition_source: 'gemma-4' }])
    }
  )

  it('is not asked by a caller that does not name it', async () => {
    const { asked, chatClient } = client([fenced])
    await expect(splitQuickLog('an egg', { chatClient })).rejects.toMatchObject({ status: 429 })
    expect(asked.map((p) => p.model)).toEqual(GEMINI)
  })

  it('gets one more try after a 503, and no third', async () => {
    const second = client([status(503), fenced])
    const { segments } = await splitQuickLog('an egg', { ...second, models: QUICK_LOG_MODELS })
    expect(segments).toHaveLength(1)

    const never = client([status(503), status(503), fenced])
    const failure = await splitQuickLog('an egg', { ...never, models: QUICK_LOG_MODELS }).catch((e) => e)
    expect(never.asked).toHaveLength(GEMINI.length + 2)
    expect(isTransientAiFailure(failure)).toBe(true)
  })

  it.each([400, 404, 429, 500])(
    'leaves the error of the Gemini models when it fails with %s, without a retry',
    async (code) => {
      const { asked, chatClient } = client([status(code), fenced])
      await expect(splitQuickLog('an egg', { chatClient, models: QUICK_LOG_MODELS })).rejects.toMatchObject({
        status: 429,
        message: '429',
      })
      expect(asked).toHaveLength(GEMINI.length + 1)
    }
  )

  it('still checks its numbers', async () => {
    const { chatClient } = client([JSON.stringify([{ items: [{ ...egg, calories: 90_000 }] }])])
    const { segments } = await splitQuickLog('an egg', { chatClient, models: QUICK_LOG_MODELS })
    expect(segments).toHaveLength(1)
    expect(() => addNutrition(segments)).toThrow()
  })
})

describe('the time limit with the last resort', () => {
  const limits = { attemptTimeoutMs: 8_000, totalTimeoutMs: 25_000 }
  const start = (slow: Record<string, number>) => {
    vi.useFakeTimers()
    const t0 = Date.now()
    const log: Array<[string, number]> = []
    const done = withModelFallback(
      QUICK_LOG_MODELS,
      async (model) => {
        log.push([model, Date.now() - t0])
        if (!(model in slow)) throw status(429)
        await new Promise((resolve) => setTimeout(resolve, slow[model]))
        if (model === LAST_RESORT_MODEL) throw status(503)
        return model
      },
      limits
    ).then(
      (value) => ({ value, at: Date.now() - t0 }),
      (error) => ({ error, at: Date.now() - t0 })
    )
    return { log, done }
  }

  it('lets a slow fifth model finish, but keeps one attempt for the last resort', async () => {
    const slow = start({ [FIFTH]: 16_000 })
    await vi.advanceTimersByTimeAsync(25_000)
    expect(await slow.done).toEqual({ value: FIFTH, at: 16_000 })
    vi.useRealTimers()

    const stuck = start({ [FIFTH]: 60_000, [LAST_RESORT_MODEL]: 60_000 })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(stuck.log.at(-1)).toEqual([LAST_RESORT_MODEL, 17_000])
    expect((await stuck.done).at).toBe(25_000)
  })

  it('has its retry inside the total too', async () => {
    const { log, done } = start({ [LAST_RESORT_MODEL]: 15_000 })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(log.slice(GEMINI.length)).toEqual([
      [LAST_RESORT_MODEL, 0],
      [LAST_RESORT_MODEL, 15_000],
    ])
    expect((await done).at).toBe(25_000)
  })
})

describe('parseModelJson', () => {
  it.each([
    ['plain', '{"a":1}', { a: 1 }],
    ['in a fence', '```json\n{"a":1}\n```\n', { a: 1 }],
    ['in a fence without a language', '```\n{"a":1}```', { a: 1 }],
    ['with only the end of a fence', '{"a":"`b`"}\n``', { a: '`b`' }],
    ['in a list', '[{"a":1}]', { a: 1 }],
    ['in both', '```json\n[{"a":1}]\n```', { a: 1 }],
    ['a list of Quick Log items', '[{"kind":"food"}]', [{ kind: 'food' }]],
    ['several', '[{"a":1},{"a":2}]', [{ a: 1 }, { a: 2 }]],
    ['an empty list', '[]', []],
    ['a list without an object', '[null]', [null]],
  ])('reads JSON %s', (_, text, value) => {
    expect(parseModelJson(text)).toEqual(value)
  })

  it('refuses anything else', () => {
    for (const bad of ['Sorry, no', 'Here: ```json\n{}\n```', '```json\n{"a":```', '']) {
      expect(() => parseModelJson(bad)).toThrow()
    }
  })
})
