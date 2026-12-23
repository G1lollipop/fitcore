// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ create: vi.fn(), rag: vi.fn() }))
vi.mock('@/lib/ai/openai-compatible-client', () => ({ openai: { chat: { completions: { create: mocks.create } } } }))
vi.mock('@/lib/ai/rag-client', () => ({ chatWithRagRetrieve: mocks.rag }))

import { runAgent } from '@/lib/ai/agent'
import { HISTORY_UNREAD } from '@/lib/ai/agent-tools'
import { HISTORY_WAIT_MS, MAX_TOOL_CALLS, RESEARCH_MAX_CHARS } from '@/lib/ai/coach-limits'
import type { StoredWorkout } from '@/lib/ai/training-history'
import type { UserContextPart } from '@/lib/ai/types'
import { userContext, workout } from './coach-fixtures'

type Message = { role: string; content: string }
let planTools: string[]
/** Arguments of every tool call the model makes. */
let toolArguments: string
/** Answer requests the model meets with another search instead of text. */
let searchesBeforeAnswer: number
let answerPrompt: Message[]
const history = vi.fn<(signal: AbortSignal) => Promise<StoredWorkout[] | null>>()

const context = (failed: UserContextPart[] = []) => userContext({ failed })
const passage = (name: string, text: string, id: string | null = name) => ({
  text,
  citation: { id, title: name, source: `${name}.txt`, snippet: text.slice(0, 180) },
})

beforeEach(() => {
  planTools = []
  toolArguments = '{"query":"creatine"}'
  searchesBeforeAnswer = 0
  answerPrompt = []
  history.mockReset().mockResolvedValue([])
  mocks.rag.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.create.mockReset()
  mocks.create.mockImplementation(async (params: { model: string; stream?: boolean; messages: Message[] }) => {
    if (!params.stream) {
      const tool_calls = planTools.map((name, i) => ({
        id: `call-${i}`,
        type: 'function',
        function: { name, arguments: toolArguments },
      }))
      return {
        model: params.model,
        choices: [{ index: 0, finish_reason: planTools.length ? 'tool_calls' : 'stop', message: { role: 'assistant', content: null, tool_calls } }],
      }
    }
    answerPrompt = [...params.messages]
    if (searchesBeforeAnswer > 0) {
      searchesBeforeAnswer--
      const call = { index: 0, id: 'again', type: 'function', function: { name: 'query_knowledge_base', arguments: toolArguments } }
      return (async function* () {
        yield { model: params.model, choices: [{ index: 0, delta: { tool_calls: [call] } }] }
      })()
    }
    return (async function* () {
      yield { model: params.model, choices: [{ index: 0, delta: { content: 'Answer.' } }] }
    })()
  })
})
afterEach(() => vi.restoreAllMocks())

const ask = (userContext = context(), readWorkouts = history, signal?: AbortSignal) =>
  runAgent({ message: 'Should I take creatine?', userContext, readWorkouts, signal, conversationHistory: [], onToken: () => {} })
const toolResults = () => answerPrompt.filter((m) => m.role === 'tool').map((m) => m.content)

describe('research given to the model', () => {
  it('is the whole passage, while the user is shown the short one', async () => {
    planTools = ['query_knowledge_base']
    const text = `${'Background. '.repeat(50)}The dose is 3 to 5 g a day.`
    mocks.rag.mockResolvedValue([passage('A', text)])

    const { citations } = await ask()

    expect(toolResults()[0]).toContain(text)
    expect(citations[0].snippet).toHaveLength(180)
    expect(JSON.stringify(citations)).not.toContain('The dose is')
  })

  it('stays within the limit, and lists no source the model did not get', async () => {
    planTools = ['query_knowledge_base']
    const size = Math.floor(RESEARCH_MAX_CHARS / 2.5)
    mocks.rag.mockResolvedValue(['A', 'B', 'C'].map((name) => passage(name, name.repeat(size))))

    const { citations } = await ask()

    expect(citations.map((c) => c.title)).toEqual(['A', 'B'])
    expect(toolResults()[0]).toContain('B'.repeat(size))
    expect(toolResults()[0]).not.toContain('CC')
  })

  it('shares one limit between several searches', async () => {
    planTools = ['query_knowledge_base', 'query_knowledge_base']
    const size = Math.floor(RESEARCH_MAX_CHARS * 0.6)
    mocks.rag
      .mockResolvedValueOnce([passage('A', 'A'.repeat(size))])
      .mockResolvedValueOnce([passage('B', 'B'.repeat(size))])

    const { citations } = await ask()

    expect(citations).toHaveLength(1)
    expect(toolResults().join('').length).toBeLessThan(RESEARCH_MAX_CHARS)
  })

  it('cuts a single passage longer than the whole limit', async () => {
    planTools = ['query_knowledge_base']
    mocks.rag.mockResolvedValue([passage('A', 'A'.repeat(RESEARCH_MAX_CHARS * 2))])
    expect((await ask()).citations).toHaveLength(1)
    expect(toolResults()[0].match(/A{100,}/)![0]).toHaveLength(RESEARCH_MAX_CHARS)
  })

  it('gives a passage found twice only once', async () => {
    planTools = ['query_knowledge_base', 'query_knowledge_base']
    mocks.rag.mockResolvedValue([passage('A', 'Unique sentence.', null)])
    expect((await ask()).citations).toHaveLength(1)
    expect(toolResults().join('').split('Unique sentence.')).toHaveLength(2)
  })
})

describe('a search without a usable query', () => {
  it.each(['{}', '', '{"query":"  "}', '{"query":42}', 'null', '{"query":"crea'])(
    'sends nothing to the RAG service and asks for a query (%s)',
    async (args) => {
      planTools = ['query_knowledge_base']
      toolArguments = args

      const result = await ask()

      expect(mocks.rag).not.toHaveBeenCalled()
      expect(toolResults()[0]).toContain('had no query')
      expect(result).toMatchObject({ answer: 'Answer.', mode: 'direct', citations: [] })
    }
  )

  it('ends when the model never gives one', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    planTools = ['query_knowledge_base']
    toolArguments = '{}'
    searchesBeforeAnswer = 100

    await expect(ask()).rejects.toMatchObject({ name: 'EmptyAgentResponseError' })

    // One plan, one extra round, then each model once: the four in the order.
    expect(mocks.create.mock.calls.length).toBeLessThanOrEqual(6)
    expect(mocks.rag).not.toHaveBeenCalled()
  })
})

describe('the label of an answer', () => {
  it('says research when a passage came back', async () => {
    planTools = ['query_knowledge_base']
    mocks.rag.mockResolvedValue([passage('A', 'Text')])
    expect((await ask()).mode).toBe('knowledge')
    planTools.push('get_user_stats')
    expect((await ask()).mode).toBe('hybrid')
  })

  it.each([
    ['nothing was found', () => mocks.rag.mockResolvedValue([]), 'No relevant content'],
    ['the RAG service is down', () => mocks.rag.mockRejectedValue(new Error('RAG down')), 'could not be searched'],
  ])('does not say research when %s', async (_label, arrange, note) => {
    arrange()
    planTools = ['query_knowledge_base']
    const result = await ask()
    expect(result.mode).toBe('direct')
    expect(result.citations).toEqual([])
    expect(toolResults()[0]).toContain(note)

    planTools = ['query_knowledge_base', 'get_user_stats']
    expect((await ask()).mode).toBe('personal')
  })

  it('does not say "from your log" when none of the log could be read', async () => {
    planTools = ['get_user_stats']
    expect((await ask(context(['meals', 'workouts']))).mode).toBe('direct')
    expect((await ask(context(['meals']))).mode).toBe('personal')
  })
})

describe('training history', () => {
  it('is read once, only when the model asks, and never for a user the model names', async () => {
    await ask()
    expect(history).not.toHaveBeenCalled()

    planTools = ['get_training_history', 'get_training_history']
    toolArguments = '{"exercise":"Bench","user_id":"someone-else"}'
    history.mockResolvedValue([workout('2026-12-14', 'Push', [['Bench Press', 70, 8]])])
    const result = await ask()

    expect(history).toHaveBeenCalledTimes(1)
    expect(history.mock.calls[0]).toEqual([expect.any(AbortSignal)])
    expect(toolResults()[0]).toContain('70kg × 8')
    expect(result.mode).toBe('personal')
  })

  it.each([
    ['fails', () => Promise.resolve(null)],
    ['throws', () => Promise.reject(new Error('timeout'))],
  ])('is unknown when the read %s', async (_label, read) => {
    planTools = ['get_training_history']
    history.mockImplementation(read)
    const result = await ask()
    expect(toolResults()).toEqual([expect.stringContaining('unknown, not zero and not empty')])
    expect(result.mode).toBe('direct')
  })

  it('is given up when the user stops, without another request to the model', async () => {
    const stop = new AbortController()
    // The read's own limit never comes, so only the stop can end it.
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(new AbortController().signal)
    planTools = ['get_training_history']
    let given: AbortSignal | undefined
    history.mockImplementation((signal) => {
      given = signal
      queueMicrotask(() => stop.abort(new Error('stopped')))
      return new Promise(() => {})
    })
    await expect(ask(context(), history, stop.signal)).rejects.toThrow()
    expect(given!.aborted).toBe(true)
    // Not a failed read: that would be logged, and told to the model as unknown.
    expect(console.error).not.toHaveBeenCalled()
    expect(mocks.create).toHaveBeenCalledTimes(1)
  })

  it('does not hold up the answer when the database hangs', async () => {
    const limit = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal)
    planTools = ['get_training_history']
    history.mockImplementation(() => {
      queueMicrotask(() => limit.abort(new Error('too slow')))
      return new Promise(() => {})
    })
    expect((await ask()).answer).toBe('Answer.')
    expect(timeout).toHaveBeenCalledWith(HISTORY_WAIT_MS)
    expect(toolResults()[0]).toContain('could not be read right now')
  })
})

it('runs only the first tool calls of a round, and answers every one', async () => {
  planTools = Array.from({ length: 30 }, () => 'get_user_stats')
  const { toolsUsed } = await ask()
  expect(toolsUsed).toHaveLength(MAX_TOOL_CALLS)
  expect(toolResults()).toHaveLength(30)
  expect(toolResults().filter((text) => text.startsWith('Not run'))).toHaveLength(30 - MAX_TOOL_CALLS)
})

describe('a tool that does not exist', () => {
  beforeEach(() => {
    history.mockResolvedValue([workout('2026-12-14', 'Push', [['Bench Press', 70, 8]])])
  })

  it.each([
    ['get_exercise_logs', '{"exercise":"bench press"}', 'get_training_history', '70kg × 8'],
    ['fetch_personal_records', '{}', 'get_training_history', '"Bench Press"'],
    ['get_nutrition_today', '{}', 'get_user_stats', 'Calories: 0 / 2080 kcal'],
  ])('%s gets the data it stands for', async (name, args, real, data) => {
    planTools = [name]
    toolArguments = args
    const result = await ask()
    expect(toolResults()[0]).toContain(`There is no such tool. This is the answer of ${real} instead:`)
    expect(toolResults()[0]).toContain(data)
    expect(result).toMatchObject({ answer: 'Answer.', mode: 'personal', toolsUsed: [name] })
    expect(mocks.create).toHaveBeenCalledTimes(2)
  })

  it('never searches: that query was not written under the search rules', async () => {
    planTools = ['search_web']
    const result = await ask()
    expect(mocks.rag).not.toHaveBeenCalled()
    expect(history).not.toHaveBeenCalled()
    expect(toolResults()).toEqual([expect.stringMatching(/^There is no such tool, so nothing was looked up/)])
    expect(result.mode).toBe('direct')
  })
})

it('is told when the earlier messages could not be read, and only then', async () => {
  await ask()
  await runAgent({ message: 'And for me?', userContext: context(), readWorkouts: history, conversationHistory: null, onToken: () => {} })
  const told = mocks.create.mock.calls.map(([params]) => params.messages[0].content.includes(HISTORY_UNREAD))
  expect(told).toEqual([false, false, true, true])
})

it('knows the user in every request, also without a tool call', async () => {
  await ask()
  expect(mocks.create).toHaveBeenCalledTimes(2)
  for (const [params] of mocks.create.mock.calls) {
    expect(params.messages[0].content).toContain('Goal: lose weight')
  }
})

it('says that data could not be read, never zero or not set', async () => {
  planTools = ['get_user_stats']
  await ask(context(['settings', 'plan', 'meals', 'workouts']))
  expect(answerPrompt[0].content).toContain('goal and daily targets: could not be read right now')
  expect(toolResults()[0].match(/could not be read right now/g)).toHaveLength(5)
  expect(toolResults()[0]).not.toMatch(/not set|\b0 |none|nothing/)
})
