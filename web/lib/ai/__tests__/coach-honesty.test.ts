// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ create: vi.fn(), rag: vi.fn() }))
vi.mock('@/lib/ai/openai-compatible-client', () => ({ openai: { chat: { completions: { create: mocks.create } } } }))
vi.mock('@/lib/ai/rag-client', () => ({ chatWithRagRetrieve: mocks.rag }))

import { runAgent } from '@/lib/ai/agent'
import { ADDED_STATS_NOTE, HISTORY_UNREAD, TOOL_ALIASES, UNKNOWN_TOOL } from '@/lib/ai/agent-tools'
import { HISTORY_WAIT_MS, MAX_TOOL_CALLS, RESEARCH_MAX_CHARS } from '@/lib/ai/coach-limits'
import type { StoredWorkout } from '@/lib/ai/training-history'
import type { UserContextPart } from '@/lib/ai/types'
import { TODAY, day, userContext, workout } from './coach-fixtures'

type Message = { role: string; content: string }
let planTools: string[]
/** Arguments of every tool call the model makes. */
let toolArguments: string
/** Answer requests the model meets with another search instead of text. */
let searchesBeforeAnswer: number
let answerPrompt: Message[]
let finishReason: string | null = 'stop'
let answerText: string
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
  answerText = 'Answer.'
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
      yield { model: params.model, choices: [{ index: 0, delta: { content: answerText }, finish_reason: finishReason }] }
    })()
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  finishReason = 'stop'
})

const ask = (userContext = context(), readWorkouts = history, signal?: AbortSignal) =>
  runAgent({ message: 'Should I take creatine?', userContext, readWorkouts, signal, conversationHistory: [], onToken: () => {} })
const toolResults = () => answerPrompt.filter((m) => m.role === 'tool').map((m) => m.content)

describe('research given to the model', () => {
  it('is the whole passage, while the user is shown the short one', async () => {
    planTools = ['query_knowledge_base']
    answerText = 'Answer [1].'
    const text = `${'Background. '.repeat(50)}The dose is 3 to 5 g a day.`
    mocks.rag.mockResolvedValue([passage('A', text)])

    const { citations } = await ask()

    expect(toolResults()[0]).toContain(text)
    expect(citations[0].snippet).toHaveLength(180)
    expect(JSON.stringify(citations)).not.toContain('The dose is')
  })

  it('stays within the limit, and lists no source the model did not get', async () => {
    planTools = ['query_knowledge_base']
    answerText = 'Answer [1, 2, 3].'
    const size = Math.floor(RESEARCH_MAX_CHARS / 2.5)
    mocks.rag.mockResolvedValue(['A', 'B', 'C'].map((name) => passage(name, name.repeat(size))))

    const { answer, citations } = await ask()

    expect(answer).toBe('Answer.')
    expect(citations.map((c) => c.title)).toEqual(['A', 'B'])
    expect(toolResults()[0]).toContain('B'.repeat(size))
    expect(toolResults()[0]).not.toContain('CC')
  })

  it('shares one limit between several searches', async () => {
    planTools = ['query_knowledge_base', 'query_knowledge_base']
    answerText = 'Answer [1, 2].'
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
    answerText = 'Answer [1].'
    mocks.rag.mockResolvedValue([passage('A', 'A'.repeat(RESEARCH_MAX_CHARS * 2))])
    expect((await ask()).citations).toHaveLength(1)
    expect(toolResults()[0].match(/A{100,}/)![0]).toHaveLength(RESEARCH_MAX_CHARS)
  })

  it('gives all passages of a work one number, also from another search', async () => {
    planTools = ['query_knowledge_base', 'query_knowledge_base']
    answerText = 'Answer [2].'
    const of = (name: string, text: string) => passage(name, text, text)
    mocks.rag
      .mockResolvedValueOnce([of('A', 'A one.'), of('B', 'B one.'), of('A', 'A two.')])
      .mockResolvedValueOnce([of('B', 'B two.'), of('C', 'C one.')])

    const { citations } = await ask()

    const labels = [...toolResults().join('\n').matchAll(/\[(\d)\] "\w"\n(\w \w+)/g)].map(([, n, text]) => `${n} ${text}`)
    expect(labels).toEqual(['1 A one', '2 B one', '1 A two', '2 B two', '3 C one'])
    expect(citations).toEqual([expect.objectContaining({ title: 'B', snippet: 'B one.' })])
  })

  it('does not send the numbers of an earlier answer back to the model', async () => {
    await runAgent({
      message: 'And how much?',
      userContext: context(),
      readWorkouts: history,
      conversationHistory: [
        { role: 'user', content: 'My note [1]: creatine?' },
        { role: 'assistant', content: 'It helps [1]. Take it daily [2, 3].' },
      ],
      onToken: () => {},
    })
    expect(answerPrompt.slice(1, 3).map((m) => m.content)).toEqual([
      'My note [1]: creatine?',
      'It helps. Take it daily.',
    ])
  })

  it('gives a passage found twice only once', async () => {
    planTools = ['query_knowledge_base', 'query_knowledge_base']
    answerText = 'Answer [1][2].'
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

    // One plan, one extra round, then each model once: the five in the order.
    expect(mocks.create.mock.calls.length).toBeLessThanOrEqual(7)
    expect(mocks.rag).not.toHaveBeenCalled()
  })
})

describe('the label of an answer', () => {
  it('is kept as research in the trace when the answer uses a passage', async () => {
    planTools = ['query_knowledge_base']
    answerText = 'Take 3 to 5 g a day [1].'
    mocks.rag.mockResolvedValue([passage('A', 'Text')])
    expect((await ask()).mode).toBe('knowledge')
    planTools.push('get_user_stats')
    expect((await ask()).mode).toBe('hybrid')
  })

  it('says nothing of research, and lists no source, when the answer uses none of the passages', async () => {
    planTools = ['query_knowledge_base']
    mocks.rag.mockResolvedValue([passage('Saddle sores in female cyclists', 'Text')])
    expect(await ask()).toMatchObject({ mode: 'direct', citations: [], researchUnavailable: false })
    planTools.push('get_user_stats')
    expect(await ask()).toMatchObject({ mode: 'personal', citations: [] })
  })

  it.each(['stop', 'length', null])('leaves out a list of works that the model adds, and lists them itself (%s)', async (reason) => {
    planTools = ['query_knowledge_base']
    finishReason = reason
    answerText = 'Foam rolling can ease sore muscles.\n\nWorks used:\n- Does the type of foam roller influence recovery?'
    mocks.rag.mockResolvedValue([passage('Creatine and strength', 'One'), passage('Does the type of foam roller influence recovery?', 'Two')])
    const { answer, citations } = await ask()
    expect(answer.trimEnd()).toBe('Foam rolling can ease sore muscles.')
    expect(citations.map((c) => c.title)).toEqual(['Does the type of foam roller influence recovery?'])
    // The plan and one answer: a list that broke off needs no other request.
    expect(mocks.create).toHaveBeenCalledTimes(2)
  })

  it('goes away with a sentence that the safety guard replaces', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    planTools = ['query_knowledge_base']
    mocks.rag.mockResolvedValue([passage('A', 'Text')])
    answerText = 'Take 500 mg of metformin twice a day [1].'
    const result = await ask()
    expect(result.answer).not.toMatch(/500|\[1\]/)
    expect(result).toMatchObject({ mode: 'direct', citations: [] })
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

describe('a search without a look at the log', () => {
  const eaten = { ...context(), logs: { dietLogs: [{ id: 'f', food_name: 'Lentil soup', calories: 400, protein: 20, carbs: 50, fat: 9, logged_at: `${TODAY}T18:00:00Z` }], workoutLogs: [] } }
  beforeEach(() => mocks.rag.mockResolvedValue([passage('A', 'Text')]))

  it('gives the answer the log and plan too, in no system text and with no other request', async () => {
    planTools = ['query_knowledge_base']
    const { mode, toolsUsed, logAdded } = await ask(eaten)
    expect(toolResults()).toHaveLength(1)
    expect(toolResults()[0]).toContain('[1] "A"')
    expect(toolResults()[0].split(ADDED_STATS_NOTE)[1]).toContain('Lentil soup')
    expect(answerPrompt[0].content).not.toContain('Lentil soup')
    expect(mocks.create).toHaveBeenCalledTimes(2)
    // Nobody knows whether the answer used it.
    expect({ mode, toolsUsed, logAdded }).toEqual({ mode: 'direct', toolsUsed: ['query_knowledge_base'], logAdded: true })
  })

  it('adds it once, also when the search failed or the answer step makes another', async () => {
    mocks.rag.mockRejectedValueOnce(new Error('down'))
    planTools = ['query_knowledge_base', 'query_knowledge_base']
    searchesBeforeAnswer = 1
    await ask(eaten)
    expect(JSON.stringify(answerPrompt).split('Lentil soup')).toHaveLength(2)
  })

  it.each([[['get_user_stats']], [['query_knowledge_base', 'get_user_stats']], [['query_knowledge_base', 'get_food_log']], [['get_training_history']], [[]]])('adds nothing after %j', async (tools) => {
    planTools = tools
    expect((await ask(eaten)).logAdded).toBe(false)
    expect(JSON.stringify(answerPrompt)).not.toContain('Nobody asked for them')
  })

  it('adds nothing to a search that was not run', async () => {
    planTools = [...Array.from({ length: MAX_TOOL_CALLS }, () => 'get_training_history'), 'query_knowledge_base']
    expect((await ask(eaten)).logAdded).toBe(false)
    planTools = ['query_knowledge_base']
    toolArguments = '{}'
    expect((await ask(eaten)).logAdded).toBe(false)
    expect(mocks.rag).not.toHaveBeenCalled()
    expect(JSON.stringify(answerPrompt)).not.toContain('Nobody asked for them')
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
  // Food and a plan, but no workout: the wrong tool would say something false.
  const eater = () =>
    userContext({
      today: day(TODAY, { foods: 1, calories: 640 }),
      plan: { name: 'My plan', structure: null },
    })

  it.each([...TOOL_ALIASES])('%s is answered by %s, and says so', async (name, real) => {
    planTools = [name]
    toolArguments = '{}'
    if (real === 'get_training_history') {
      history.mockResolvedValue([workout('2026-12-14', 'Push', [['Bench Press', 70, 8]])])
    }
    const result = await ask(eater())
    const [text] = toolResults()
    expect(text).toContain(`There is no such tool. This is the answer of ${real} instead:`)
    for (const data of real === 'get_user_stats' ? ['640 / 2080 kcal', '"My plan"'] : ['"Bench Press": 70 kg']) {
      expect(text).toContain(data)
    }
    expect(text).not.toContain('No workout has ever been logged')
    expect(result).toMatchObject({ answer: 'Answer.', mode: 'personal', toolsUsed: [name] })
    expect(mocks.create).toHaveBeenCalledTimes(2)
  })

  it('maps no name about food or the plan to the training history', () => {
    for (const [name, real] of TOOL_ALIASES) {
      if (/food|meal|nutrition|plan|today/.test(name)) expect(real, name).toBe('get_user_stats')
      expect(name).toMatch(/^get_/)
    }
  })

  it.each([
    ...['log_food', 'save_workout', 'delete_workout_log', 'update_training_plan', 'add_exercise_history'],
    ...['find_studies', 'retrieve_documents', 'get_sources', 'query_kb', 'search_web', 'search_food_history'],
    ...['get_calorie_history', 'get_nutrition_progress', 'GET_FOOD_LOG', 'get_food_log ', 'constructor', ''],
  ])('"%s" gets no data, and nothing is claimed about the user', async (name) => {
    planTools = [name]
    const result = await ask(eater())
    expect(toolResults()).toEqual([UNKNOWN_TOOL])
    expect(mocks.rag).not.toHaveBeenCalled()
    expect(history).not.toHaveBeenCalled()
    expect(result).toMatchObject({ answer: 'Answer.', mode: 'direct', citations: [] })
    expect(mocks.create).toHaveBeenCalledTimes(2)
  })

  it('says so in plain words, and names the real tools', () => {
    expect(UNKNOWN_TOOL).toContain('query_knowledge_base, get_user_stats, get_training_history.')
    expect(UNKNOWN_TOOL).toMatch(/nothing was logged, changed or deleted.*does not mean that the user has no data/)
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
