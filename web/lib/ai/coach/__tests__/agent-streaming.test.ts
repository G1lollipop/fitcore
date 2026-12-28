// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ create: vi.fn(), rag: vi.fn() }))
const rag = mocks.rag
vi.mock('@/lib/ai/models/openai-compatible-client', () => ({
  openai: { chat: { completions: { create: mocks.create } } },
}))
vi.mock('@/lib/ai/research/rag-client', () => ({ chatWithRagRetrieve: mocks.rag }))
vi.mock('@/lib/ai/models/model', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/models/model')>()),
  AI_USES_GOOGLE: true,
}))

import { modelsAfter, runAgent } from '@/lib/ai/coach/agent'
import { ANSWER_NOW_INSTRUCTION, buildAgentSystemPrompt } from '@/lib/ai/coach/agent-tools'
import { formatUserBrief } from '@/lib/ai/coach/coach-context'
import { READ_ONLY_REPLY } from '@/lib/ai/safety/coach-guard'
import { COACH_PLAN_ATTEMPT_MS, COACH_PLAN_MS } from '@/lib/ai/coach-limits'
import { AttemptTimeoutError, GEMINI_GENERATION_MODELS } from '@/lib/ai/models/model'
import { COACH_SAFETY_RULES } from '@/lib/ai/safety/safety-prompt'
import { userContext } from './coach-fixtures'

const [FIRST, SECOND, THIRD, FOURTH, FIFTH] = GEMINI_GENERATION_MODELS
const rateLimited = () => Object.assign(new Error('429 Too Many Requests'), { status: 429 })
const overloaded = () => Object.assign(new Error('503 high demand'), { status: 503 })

type ToolCallStep = { toolCall: { name: string; arguments: string; extra_content?: unknown } }
type Step = string | Error | ToolCallStep
/**
 * What each model does when asked to stream: yield text pieces, a tool call,
 * or fail at that point. A list of lists answers successive requests in turn.
 */
let streams: Record<string, Step[] | Step[][]>
const streamCalls: Record<string, number> = {}
/** Messages of each answer request. */
const answerPrompts: unknown[][] = []
/** Models whose planning call is rate-limited. */
let planRateLimited: string[]
/** When set, the planner asks for a knowledge-base search with this query. */
let planSearch: string | null
const asked: Array<{ model: string; kind: 'plan' | 'stream' }> = []
const signals: Array<AbortSignal | undefined> = []
const generationRequests: Array<{
  model: string
  temperature?: number
  max_tokens?: number
  reasoning_effort?: string
}> = []

beforeEach(() => {
  streams = {}
  for (const key of Object.keys(streamCalls)) delete streamCalls[key]
  answerPrompts.length = 0
  rag.mockReset()
  rag.mockResolvedValue([
    { text: '3–5 g a day', citation: { title: 'ISSN creatine', source: 'issn.txt', snippet: '3–5 g a day' } },
  ])
  planRateLimited = []
  planSearch = null
  asked.length = 0
  signals.length = 0
  generationRequests.length = 0
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  mocks.create.mockReset()
  mocks.create.mockImplementation(
    async (
      params: {
        model: string
        stream?: boolean
        temperature?: number
        max_tokens?: number
        reasoning_effort?: string
      },
      options?: { signal?: AbortSignal }
    ) => {
      asked.push({ model: params.model, kind: params.stream ? 'stream' : 'plan' })
      signals.push(options?.signal)
      if (!params.stream) {
        if (planRateLimited.includes(params.model)) throw rateLimited()
        if (planSearch) {
          const tool_calls = [
            {
              id: 'plan-1',
              type: 'function',
              function: { name: 'query_knowledge_base', arguments: JSON.stringify({ query: planSearch }) },
            },
          ]
          return {
            model: params.model,
            choices: [
              { index: 0, finish_reason: 'tool_calls', message: { role: 'assistant', content: null, tool_calls } },
            ],
          }
        }
        // The planner answers directly: no tools to run.
        return {
          model: params.model,
          choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: null } }],
        }
      }
      generationRequests.push({
        model: params.model,
        temperature: params.temperature,
        max_tokens: params.max_tokens,
        reasoning_effort: params.reasoning_effort,
      })
      answerPrompts.push([...((params as { messages?: unknown[] }).messages ?? [])])
      const configured = streams[params.model] ?? []
      const call = (streamCalls[params.model] = (streamCalls[params.model] ?? 0) + 1)
      const steps = (Array.isArray(configured[0]) ? ((configured as Step[][])[call - 1] ?? []) : configured) as Step[]
      if (steps[0] instanceof Error) throw steps[0]
      return (async function* () {
        yield { model: params.model, choices: [{ index: 0, delta: { role: 'assistant' } }] }
        for (const step of steps) {
          if (step instanceof Error) throw step
          if (typeof step === 'object') {
            const { name, arguments: args, extra_content } = step.toolCall
            // Streamed in two pieces, as providers may split a call's arguments.
            yield {
              model: params.model,
              choices: [
                {
                  index: 0,
                  delta: {
                    tool_calls: [
                      {
                        index: 0,
                        id: 'call-1',
                        type: 'function',
                        function: { name, arguments: args.slice(0, 5) },
                        ...(extra_content ? { extra_content } : {}),
                      },
                    ],
                  },
                },
              ],
            }
            yield {
              model: params.model,
              choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(5) } }] } }],
            }
            continue
          }
          yield { model: params.model, choices: [{ index: 0, delta: { content: step } }] }
        }
        yield { model: params.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }
      })()
    }
  )
})
afterEach(() => {
  vi.restoreAllMocks()
})

function ask(signal?: AbortSignal, message = 'How much protein should I eat?') {
  const tokens: string[] = []
  const result = runAgent({
    message,
    userContext: userContext(),
    readWorkouts: async () => [],
    conversationHistory: [],
    onToken: (token) => tokens.push(token),
    signal,
  })
  return { tokens, result }
}

describe('coach answer streaming', () => {
  it('streams the answer from the first model when it is available', async () => {
    streams = { [FIRST]: ['About 120 g a day.'] }
    const { tokens, result } = ask()

    expect((await result).answer).toBe('About 120 g a day.')
    expect(tokens).toEqual(['About 120 g a day.'])
    expect(asked).toEqual([
      { model: FIRST, kind: 'plan' },
      { model: FIRST, kind: 'stream' },
    ])
  })

  it('uses a bounded low-reasoning budget for Google final answer generation', async () => {
    streams = { [FIRST]: ['A concise answer.'] }
    await ask().result

    expect(generationRequests).toHaveLength(1)
    expect(generationRequests[0]).toMatchObject({
      model: FIRST,
      max_tokens: 4096,
      reasoning_effort: 'low',
    })
    expect(generationRequests[0]?.temperature).toBeUndefined()
  })

  it('writes the answer under the whole system prompt, in one message with the safety rules last', async () => {
    // Google's endpoint reads only the last system message. A second one, "write
    // the final answer now", once replaced the prompt with its safety rules.
    planSearch = 'creatine'
    const search = { toolCall: { name: 'query_knowledge_base', arguments: '{"query":"creatine dose"}' } }
    streams = { [FIRST]: [[search], ['Yes.']] }
    await ask().result

    expect(answerPrompts).toHaveLength(2)
    for (const prompt of answerPrompts as Array<Array<{ role: string; content: string }>>) {
      expect(prompt.map((m) => m.role).filter((role) => role === 'system')).toEqual(['system'])
      const { role, content } = prompt[0]
      expect(role).toBe('system')
      expect(content.split(ANSWER_NOW_INSTRUCTION)).toHaveLength(2)
      expect(content).toContain("Reply in the language of the user's latest message")
      // Rules about calling tools can make it answer with one more tool call.
      expect(content).not.toMatch(/tool|query_knowledge_base|get_user_stats/)
      expect(content.endsWith(COACH_SAFETY_RULES)).toBe(true)
    }
  })

  it('does not tell the planner to answer without tools', async () => {
    streams = { [FIRST]: ['Yes.'] }
    await ask().result
    const [plan] = mocks.create.mock.calls[0]
    expect(plan.messages[0]).toEqual({
      role: 'system',
      content: buildAgentSystemPrompt({ userBrief: formatUserBrief(userContext()) }),
    })
    expect(plan.messages[0].content).not.toContain(ANSWER_NOW_INSTRUCTION)
  })

  it('preserves leading whitespace when visible answer text follows', async () => {
    streams = { [FIRST]: ['  \n', 'A concise answer.'] }
    const { tokens, result } = ask()

    expect((await result).answer).toBe('  \nA concise answer.')
    expect(tokens.join('')).toBe('  \nA concise answer.')
  })

  it.each([
    { label: 'no answer chunks', chunks: [] as Step[] },
    { label: 'whitespace only', chunks: ['  ', '\n\t'] },
    { label: 'invisible characters only', chunks: ['\u200B\u00AD', ' \u2060\uFEFF', '\u200E\u3164\u2800'] },
  ])('rejects when every model gives a clean $label response, without emitting blank tokens', async ({ chunks }) => {
    streams = { [FIRST]: chunks, [SECOND]: chunks, [THIRD]: chunks, [FOURTH]: chunks, [FIFTH]: chunks }
    const { tokens, result } = ask()

    await expect(result).rejects.toMatchObject({ name: 'EmptyAgentResponseError', message: '' })
    expect(tokens).toEqual([])
    // The first model gets one more try, the backups with their small quota do not.
    expect(asked.filter((entry) => entry.kind === 'stream').map((entry) => entry.model)).toEqual([
      FIRST,
      FIRST,
      SECOND,
      THIRD,
      FOURTH,
      FIFTH,
    ])
  })

  it('asks the same model once more at once when its reply has no text', async () => {
    streams = { [FIRST]: [[], ['About 120 g.']] }
    expect((await ask().result).answer).toBe('About 120 g.')
    expect(asked.map((a) => a.model)).toEqual([FIRST, FIRST, FIRST])
  })

  it('never asks a backup model twice for an empty reply', async () => {
    streams = { [FIRST]: [rateLimited()], [SECOND]: [], [THIRD]: [], [FOURTH]: [], [FIFTH]: ['Done.'] }
    expect((await ask().result).answer).toBe('Done.')
    expect(asked.filter((a) => a.kind === 'stream').map((a) => a.model)).toEqual([FIRST, SECOND, THIRD, FOURTH, FIFTH])
  })

  it.each(['5', '…', '👍', '好'])('takes %s for an answer', async (text) => {
    streams = { [FIRST]: [text] }
    expect((await ask().result).answer).toBe(text)
  })

  it('does not ask again when the extra round went to a tool', async () => {
    const search = { toolCall: { name: 'query_knowledge_base', arguments: '{"query":"creatine"}' } }
    streams = { [FIRST]: [[search], []], [SECOND]: ['Done.'] }
    expect((await ask().result).answer).toBe('Done.')
    expect(asked.filter((a) => a.kind === 'stream').map((a) => a.model)).toEqual([FIRST, FIRST, SECOND])
  })

  it('answers from the next model when the first twice ends its reply with no text', async () => {
    streams = { [FIRST]: [], [SECOND]: ['  ', 'About ', '120 g.'] }
    const { tokens, result } = ask()

    // Whitespace held back from the empty first reply never leaks into the answer.
    expect((await result).answer).toBe('  About 120 g.')
    expect(tokens).toEqual(['  About 120 g.'])
    expect(asked.filter((a) => a.kind === 'stream').map((a) => a.model)).toEqual([FIRST, FIRST, SECOND])
  })

  it('skips past a fallback model that already answered empty', async () => {
    // The first model is rate-limited, the second answers empty: the retry goes to the third, not back to the second.
    streams = { [FIRST]: [rateLimited()], [SECOND]: [], [THIRD]: ['Fine.'] }
    const { result } = ask()

    expect((await result).answer).toBe('Fine.')
    expect(asked.filter((a) => a.kind === 'stream').map((a) => a.model)).toEqual([FIRST, SECOND, THIRD])
  })

  it('answers from the next model when the first is rate-limited before any text', async () => {
    streams = { [FIRST]: [rateLimited()], [SECOND]: ['Around 120 g.'] }
    const { tokens, result } = ask()

    expect((await result).answer).toBe('Around 120 g.')
    // Only the second model's text ever reaches the screen.
    expect(tokens).toEqual(['Around 120 g.'])
    expect(asked.filter((a) => a.kind === 'stream').map((a) => a.model)).toEqual([FIRST, SECOND])
  })

  it('answers from the third model when the first returns 429 and the second returns 503', async () => {
    streams = { [FIRST]: [rateLimited()], [SECOND]: [overloaded()], [THIRD]: ['About ', '120 g.'] }
    const { tokens, result } = ask()

    expect((await result).answer).toBe('About 120 g.')
    expect(tokens).toEqual(['About 120 g.'])
    expect(asked.filter((a) => a.kind === 'stream').map((a) => a.model)).toEqual([FIRST, SECOND, THIRD])
  })

  it('stops, without trying another model, when the user has gone away', async () => {
    const user = new AbortController()
    user.abort()
    streams = { [FIRST]: ['unused'] }
    const { tokens, result } = ask(user.signal)

    await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    expect(tokens).toEqual([])
    expect(asked).toEqual([])
  })

  it('hands every model call a signal that cancels it', async () => {
    streams = { [FIRST]: ['Fine.'] }
    await ask(new AbortController().signal).result

    expect(signals).toHaveLength(2)
    for (const signal of signals) expect(signal).toBeInstanceOf(AbortSignal)
  })

  it('does not switch models after the answer has started showing', async () => {
    streams = { [FIRST]: ['Eat enough. ', 'About ', '120 g', rateLimited()], [SECOND]: ['A second, different answer.'] }
    const { tokens, result } = ask()

    await expect(result).rejects.toMatchObject({ status: 429 })
    // What was shown stays as it is: nothing from another model is appended, and
    // the sentence that never ended is not shown.
    expect(tokens).toEqual(['Eat enough. '])
    expect(asked.filter((a) => a.kind === 'stream').map((a) => a.model)).toEqual([FIRST])
  })

  it('runs a search the answer step asks for, then streams the answer with its sources', async () => {
    // Seen live with Gemini: after a knowledge-base result it replies with only
    // another search, no text. That used to end in "Sorry, something went wrong".
    const search = {
      toolCall: {
        name: 'query_knowledge_base',
        arguments: '{"query":"creatine loading dose","k":8}',
        extra_content: { google: { thought_signature: 'sig-1' } },
      },
    }
    streams = { [FIRST]: [[search], ['Take 3–5 g a day (ISSN creatine).']] }
    const { tokens, result } = ask()

    const answer = await result
    expect(answer.answer).toBe('Take 3–5 g a day (ISSN creatine).')
    expect(tokens).toEqual(['Take 3–5 g a day (ISSN creatine).'])
    expect(answer.toolsUsed).toEqual(['query_knowledge_base'])
    expect(answer.citations).toEqual([{ title: 'ISSN creatine', source: 'issn.txt', snippet: '3–5 g a day' }])
    // The app chooses the number of passages, whatever the model writes.
    expect(rag).toHaveBeenCalledWith({ query: 'creatine loading dose' }, expect.anything())

    // The second request shows the model no call it could repeat, only what came back.
    expect(JSON.stringify(answerPrompts[1])).not.toMatch(/tool_call|"role":"tool"/)
    const [, question] = answerPrompts[1] as Array<{ role: string; content: string }>
    expect(answerPrompts[1]).toHaveLength(2)
    expect(question.role).toBe('user')
    expect(question.content).toContain('3–5 g a day')
    expect(question.content.endsWith('The question: How much protein should I eat?')).toBe(true)
  })

  it('tells the user that nothing was saved when the model claims it was', async () => {
    streams = { [FIRST]: ["I've noted down ", 'your lunch! Enjoy.'] }
    const { tokens, result } = ask(undefined, 'Log my lunch, chicken and rice.')
    expect((await result).answer).toBe(`${READ_ONLY_REPLY} Enjoy.`)
    expect(tokens.join('')).not.toContain('noted')
  })

  it('says that it only reads, in both steps, and keeps the question of the user', async () => {
    streams = { [FIRST]: ['Fine.'] }
    await ask().result
    for (const [request] of mocks.create.mock.calls) {
      expect(request.messages[0].content).toContain('You cannot log, note down, save, change or delete anything')
      expect(request.messages.at(-1)).toEqual({ role: 'user', content: 'How much protein should I eat?' })
    }
  })

  it('numbers overlapping sources from two searches by their place in the citation list', async () => {
    const doc = (name: string, id?: string) => ({ id, title: name, source: `${name}.txt`, snippet: `${name} text` })
    const found = (...docs: ReturnType<typeof doc>[]) => docs.map((d) => ({ text: d.snippet, citation: d }))
    // First search (planner): A B C. Second search (answer step): C D A E,
    // where A comes back with an id the first result lacked → matched by text.
    planSearch = 'creatine'
    rag
      .mockResolvedValueOnce(found(doc('A'), doc('B'), doc('C', 'c1')))
      .mockResolvedValueOnce(found(doc('C', 'c1'), doc('D'), doc('A'), doc('E')))
    const search = { toolCall: { name: 'query_knowledge_base', arguments: '{"query":"creatine dose"}' } }
    streams = { [FIRST]: [[search], ['Take 3–5 g [1][4].']] }

    const answer = await ask().result

    // The list the user sees: only what the answer uses.
    expect(answer.citations.map((c) => c.title)).toEqual(['A', 'D'])
    // Labels the model saw: repeats keep their first number, new ones follow on.
    const toolResults = (answerPrompts[1].at(-1) as { content: string }).content
      .split('---')
      .map((content) => ({ content }))
    const labels = (text: string) => [...text.matchAll(/\[(\d+)\] "(\w)"/g)].map(([, n, title]) => `${n}${title}`)
    expect(labels(toolResults[0].content)).toEqual(['1A', '2B', '3C'])
    expect(labels(toolResults[1].content)).toEqual(['3C', '4D', '1A', '5E'])
  })

  it('runs only one extra round of tools, then lets the next model answer', async () => {
    const search = { toolCall: { name: 'query_knowledge_base', arguments: '{"query":"creatine"}' } }
    streams = { [FIRST]: [[search], [search]], [SECOND]: ['Done.'] }
    const { result } = ask()

    expect((await result).answer).toBe('Done.')
    expect(rag).toHaveBeenCalledTimes(1)
    expect(asked.filter((a) => a.kind === 'stream').map((a) => a.model)).toEqual([FIRST, FIRST, SECOND])
  })

  it('finds the answering model in the order even with a prefixed name', () => {
    const order = [FIRST, SECOND, THIRD]
    expect(modelsAfter(order, `models/${SECOND}`)).toEqual([THIRD])
    expect(modelsAfter(order, THIRD)).toEqual([])
    expect(modelsAfter(order, undefined)).toEqual([SECOND, THIRD])
  })

  it('plans with the next model when planning is rate-limited, then streams from the first again', async () => {
    planRateLimited = [FIRST]
    streams = { [FIRST]: ['Fine.'] }
    const { tokens, result } = ask()

    expect((await result).answer).toBe('Fine.')
    expect(tokens).toEqual(['Fine.'])
    // Each call starts from the top of the order: a fallback is not sticky.
    expect(asked).toEqual([
      { model: FIRST, kind: 'plan' },
      { model: SECOND, kind: 'plan' },
      { model: FIRST, kind: 'stream' },
    ])
  })
})

describe('a coach turn in time', () => {
  type Step = [string, { researchUnavailable: boolean }]
  function askWithSteps(options: { signal?: AbortSignal; firstWordBy?: number } = {}) {
    const steps: Step[] = []
    const result = runAgent({
      message: 'How much creatine?',
      userContext: userContext(),
      readWorkouts: async () => [],
      conversationHistory: [],
      onToken: () => {},
      onStep: (step, state) => steps.push([step, state]),
      ...options,
    })
    result.catch(() => {})
    return { steps, result }
  }
  const search = (query: string) => ({
    toolCall: { name: 'query_knowledge_base', arguments: JSON.stringify({ query }) },
  })
  /** Models that take the request and never answer. */
  function hang(models: readonly string[]) {
    const answer = mocks.create.getMockImplementation()!
    mocks.create.mockImplementation((params: { model: string }, options: unknown) =>
      models.includes(params.model)
        ? (asked.push({ model: params.model, kind: 'plan' }), new Promise(() => {}))
        : answer(params, options)
    )
  }
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => {}))
  afterEach(() => vi.useRealTimers())

  it('reports planning, searching and writing as they start', async () => {
    planSearch = 'creatine dose'
    streams = { [FIRST]: ['3 to 5 g.'] }
    const { steps, result } = askWithSteps()
    expect((await result).researchUnavailable).toBe(false)
    expect(steps.map(([step]) => step)).toEqual(['planning', 'searching', 'writing'])
  })

  it('does not claim a search when there was none', async () => {
    streams = { [FIRST]: ['Hello.'] }
    const { steps, result } = askWithSteps()
    await result
    expect(steps.map(([step]) => step)).toEqual(['planning', 'writing'])
  })

  it('reports failed research itself, and does not wait for a second search', async () => {
    rag.mockRejectedValue(new Error('asleep'))
    planSearch = 'creatine dose'
    streams = { [FIRST]: [[search('creatine loading')], ['3 to 5 g.']] }
    const { steps, result } = askWithSteps()
    expect(await result).toMatchObject({ answer: '3 to 5 g.', researchUnavailable: true, citations: [] })
    expect(rag).toHaveBeenCalledTimes(1)
    expect(steps).toEqual([
      ['planning', { researchUnavailable: false }],
      ['searching', { researchUnavailable: false }],
      ['writing', { researchUnavailable: true }],
      ['writing', { researchUnavailable: true }],
    ])
    // The model is still told in the words it always was.
    expect(
      JSON.stringify(answerPrompts.at(-1)).match(
        /The knowledge base could not be searched right now\. Answer from general fitness knowledge, say that you could not check the research, and do not cite a source for it\./g
      )
    ).toHaveLength(2)
  })

  it.each([
    ['uses what an earlier search found', '3 to 5 g [1].', false],
    ['uses none of it', '3 to 5 g.', true],
  ])('calls research unavailable after a failed search unless the answer %s', async (_label, text, unavailable) => {
    planSearch = 'creatine dose'
    rag.mockResolvedValueOnce([{ text: '3–5 g', citation: { title: 'ISSN', source: 'i', snippet: '3–5 g' } }])
    rag.mockRejectedValue(new Error('asleep'))
    streams = { [FIRST]: [[search('creatine loading')], [text]] }
    expect((await askWithSteps().result).researchUnavailable).toBe(unavailable)
  })

  it('moves planning to the next model after its short limit, and gives up on it in time', async () => {
    vi.useFakeTimers()
    hang([FIRST])
    streams = { [FIRST]: ['unused'], [THIRD]: ['Hello.'] }
    askWithSteps()
    await vi.advanceTimersByTimeAsync(COACH_PLAN_ATTEMPT_MS)
    expect(asked.slice(0, 2)).toEqual([
      { model: FIRST, kind: 'plan' },
      { model: THIRD, kind: 'plan' },
    ])

    hang(GEMINI_GENERATION_MODELS)
    const failed = vi.fn()
    askWithSteps().result.catch(failed)
    await vi.advanceTimersByTimeAsync(COACH_PLAN_MS)
    expect(failed).toHaveBeenCalledWith(expect.any(AttemptTimeoutError))
  })

  it('gives the answer only what is left until the first word is due', async () => {
    vi.useFakeTimers()
    const { result } = askWithSteps({ firstWordBy: Date.now() })
    await expect(result).rejects.toBeInstanceOf(AttemptTimeoutError)
    expect(asked).toEqual([])
  })

  it('ends during a search when the turn ends, without asking a model again', async () => {
    const turn = new AbortController()
    rag.mockImplementation(async () => {
      turn.abort(new Error('stopped'))
      throw new Error('aborted')
    })
    planSearch = 'creatine dose'
    await expect(askWithSteps({ signal: turn.signal }).result).rejects.toThrow('stopped')
    expect(asked).toHaveLength(1)
  })
})
