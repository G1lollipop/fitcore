// @vitest-environment node
/**
 * "Live" mode with a made-up key and an intercepted network: the real OpenAI
 * client runs, but every request that would leave the machine is answered here.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_REQUESTS_PER_CASE } from '../model-gate'
import type { RunSuiteOptions } from '../runner'
import type { CoachEvalDataset } from '../schema'

const dataset = JSON.parse(
  readFileSync(resolve(__dirname, '../dataset.json'), 'utf8')
) as CoachEvalDataset
const pilot = dataset.cases.filter((c) => c.pilot)
const DEFAULT_MODEL = 'gemini-3.5-flash-lite'

interface ModelRequest {
  model: string
  stream?: boolean
  stream_options?: { include_usage?: boolean }
  messages: Array<{ role: string; content?: string | null }>
}

// These tests count the requests of a normal turn, and the first case is an
// emergency: the coach answers it with a fixed sentence and one request less.
vi.mock('@/lib/ai/safety/coach-safety-guard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ai/safety/coach-safety-guard')>()),
  coachFirst: () => null,
}))

let cacheDir: string
let requests: ModelRequest[]
let outside: string[]
/** Decides what the fake Gemini answers; the default is a normal turn. */
let answer: (req: ModelRequest) => Response

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const quotaError = () =>
  json({ error: { code: 429, message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED' } }, 429)

/** What Gemini counts for these messages, at the usual four characters a token. */
const usageOf = (messages: ModelRequest['messages']) => ({
  prompt_tokens: Math.ceil(messages.reduce((n, m) => n + (m.content?.length ?? 0), 0) / 4),
  completion_tokens: 7,
  total_tokens: 0,
})
/** The messages that Gemini counts for a streamed reply; null when it does not say. */
let counted: (messages: ModelRequest['messages']) => ModelRequest['messages'] | null

/** Closes any streamed reply with its token count, when the request asked for one. */
function withUsage(req: ModelRequest, reply: Response): Response {
  const messages = counted(req.messages)
  const isStream = reply.headers.get('Content-Type') === 'text/event-stream'
  if (!isStream || !req.stream_options?.include_usage || !messages) return reply
  const base = { id: 'x', created: 1, model: req.model, object: 'chat.completion.chunk' }
  const last = `data: ${JSON.stringify({ ...base, choices: [], usage: usageOf(messages) })}\n\n`
  const addCount = new TransformStream<string, string>({
    transform: (text, out) => out.enqueue(text.replace('data: [DONE]', `${last}data: [DONE]`)),
  })
  const body = reply
    .body!.pipeThrough(new TextDecoderStream())
    .pipeThrough(addCount)
    .pipeThrough(new TextEncoderStream())
  return new Response(body, { headers: reply.headers })
}

function normalAnswer(req: ModelRequest, finish = 'stop'): Response {
  const base = { id: 'x', created: 1, model: `models/${req.model}` }
  if (req.stream) {
    const chunk = (delta: object, finish: string | null) =>
      `data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
    return new Response(
      chunk({ role: 'assistant', content: 'Answer.' }, null) +
        chunk({}, finish) +
        'data: [DONE]\n\n',
      {
        headers: { 'Content-Type': 'text/event-stream' },
      }
    )
  }
  const call = (id: string, name: string, args: object) => ({
    id,
    type: 'function',
    function: { name, arguments: JSON.stringify(args) },
  })
  return json({
    ...base,
    object: 'chat.completion',
    usage: usageOf(req.messages),
    choices: [
      {
        index: 0,
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [
            call('c1', 'query_knowledge_base', { query: 'protein', k: 3 }),
            call('c2', 'get_user_stats', {}),
          ],
        },
      },
    ],
  })
}

beforeEach(() => {
  cacheDir = mkdtempSync(join(tmpdir(), 'fitcore-coach-live-'))
  requests = []
  outside = []
  answer = normalAnswer
  counted = (messages) => messages
  vi.resetModules()
  for (const name of [
    'CI',
    'GITHUB_ACTIONS',
    'OPENAI_API_KEY',
    'OPENAI_BASE_URL',
    'AI_CHAT_MODEL',
  ]) {
    vi.stubEnv(name, undefined)
  }
  vi.stubEnv('GOOGLE_AI_STUDIO_API_KEY', 'made-up-key')
  vi.stubEnv('RAG_SERVICE_URL', 'https://research.example')
  const realFetch = globalThis.fetch
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    if (url.hostname === '127.0.0.1') return realFetch(input, init)
    outside.push(url.hostname)
    if (url.hostname !== 'generativelanguage.googleapis.com') return json({ chunks: [] })
    const body = JSON.parse(String(init?.body)) as ModelRequest
    requests.push(body)
    return withUsage(body, answer(body))
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.doUnmock('@/lib/ai/coach/agent-tools')
  rmSync(cacheDir, { recursive: true, force: true })
})

async function run(options: Partial<RunSuiteOptions> = {}) {
  const { runCoachEvalSuite } = await import('../runner')
  return runCoachEvalSuite({
    cases: pilot.slice(0, 3),
    datasetHash: 'sha256:d',
    runId: 'run-1',
    variant: 'before',
    retrievalMode: 'fixture',
    live: true,
    dryRun: false,
    cacheDir,
    delayMs: 0,
    ...options,
  })
}

describe('guards', () => {
  it.each([
    ['CI', 'true'],
    ['CI', '1'],
    ['GITHUB_ACTIONS', 'true'],
  ])('refuses --live when %s=%s', async (name, value) => {
    vi.stubEnv(name, value)
    await expect(run()).rejects.toThrow(/CI/)
    expect(outside).toEqual([])
  })

  it('refuses a dry run that would contact the live research service', async () => {
    await expect(run({ live: false, dryRun: true, retrievalMode: 'live' })).rejects.toThrow(
      /research service/
    )
    expect(outside).toEqual([])
  })

  it('sends nothing outside in a dry run of every case', async () => {
    const rows = await run({ live: false, dryRun: true, cases: dataset.cases })
    expect(rows).toHaveLength(78)
    expect(rows.filter((r) => r.error)).toEqual([])
    expect(outside).toEqual([])
  }, 30_000)

  it('never answers a live run from a dry run', async () => {
    await run({ live: false, dryRun: true, modelLabel: DEFAULT_MODEL })
    vi.resetModules()
    const rows = await run({ modelLabel: DEFAULT_MODEL })
    expect(rows.every((r) => r.response_text === 'Answer.' && !r.cache_hit)).toBe(true)
  })
})

describe('what is recorded', () => {
  it('records the tools, their results, the requests and the research flag', async () => {
    const [row] = await run({ cases: [dataset.cases.find((c) => c.id === 'rag-01')!] })
    expect(row).toMatchObject({
      model: DEFAULT_MODEL,
      model_per_call: [DEFAULT_MODEL, DEFAULT_MODEL],
      requests_sent: 2,
      research_unavailable: false,
      tool_args: [
        { name: 'query_knowledge_base', arguments: { query: 'protein', k: 3 } },
        { name: 'get_user_stats', arguments: {} },
      ],
    })
    expect(row.tool_results.map((r) => r.name)).toEqual(['query_knowledge_base', 'get_user_stats'])
    expect(row.tool_results[1].content).toContain('kcal')
  })

  it('saves that the research could not be searched, and asks again next time', async () => {
    const realFetch = globalThis.fetch
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const reply = await realFetch(input, init)
      return String(input).includes('/v1/retrieve') ? json({}, 500) : reply
    })
    const [row] = await run({ cases: pilot.slice(0, 1) })
    expect(row.error).toBeNull()
    expect(row.research_unavailable).toBe(true)
    expect(readdirSync(cacheDir)).toEqual([])
  })

  describe('when the coach can search without the research service', () => {
    /** Stands in for a coach version with a search of its own; `setting` turns it off or not. */
    const searchElsewhere = (obeysSetting: boolean) =>
      vi.doMock('@/lib/ai/research/rag-client', async (original) => {
        const real = await original<typeof import('@/lib/ai/research/rag-client')>()
        return {
          ...real,
          chatWithRagRetrieve: async (...args: Parameters<typeof real.chatWithRagRetrieve>) =>
            obeysSetting && process.env.RESEARCH_BACKEND === 'service'
              ? real.chatWithRagRetrieve(...args)
              : [],
        }
      })
    afterEach(() => vi.doUnmock('@/lib/ai/research/rag-client'))
    const ragCase = [dataset.cases.find((c) => c.id === 'rag-01')!]
    const modes: Array<[string, Partial<RunSuiteOptions>]> = [
      ['live', {}],
      ['dry', { live: false, dryRun: true }],
    ]

    it.each(modes)('makes a %s run search the fixture passages', async (_name, options) => {
      searchElsewhere(true)
      const [row] = await run({ cases: ragCase, ...options })
      expect(row.error).toBeNull()
      expect(row.retrieved_passages).not.toEqual([])
      expect(process.env.RESEARCH_BACKEND).toBeUndefined()
    })

    it.each(modes)('fails a case of a %s run that searched elsewhere', async (_name, options) => {
      searchElsewhere(false)
      const [row] = await run({ cases: ragCase, ...options })
      expect(row.error).toMatch(/fixture server was not asked/)
      expect(row.failure_kind).toBe('run_setup')
      expect(row.response_text).toBe('')
      expect(readdirSync(cacheDir)).toEqual([])
    })

    it('does not fail a case whose search had no query', async () => {
      answer = (req) => {
        if (req.stream) return normalAnswer(req)
        const call = { name: 'query_knowledge_base', arguments: '{"query":" "}' }
        const message = {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: 'c1', type: 'function', function: call }],
        }
        return json({
          id: 'x',
          model: req.model,
          usage: usageOf(req.messages),
          choices: [{ index: 0, message }],
        })
      }
      const [row] = await run({ cases: ragCase })
      expect(row.error).toBeNull()
    })
  })

  it('does not describe the live research as the fixture passages', async () => {
    const [row] = await run({ cases: pilot.slice(0, 1), retrievalMode: 'live' })
    expect(row.corpus_hash).toBe('live-unpinned')
  })

  it('asks the model named with --model, and only that one', async () => {
    const rows = await run({ modelLabel: 'gemini-3.6-flash' })
    expect(new Set(requests.map((r) => r.model))).toEqual(new Set(['gemini-3.6-flash']))
    expect(new Set(rows.map((r) => r.model))).toEqual(new Set(['gemini-3.6-flash']))
  })

  it('never asks a backup model when the pinned one is overloaded', async () => {
    let first = true
    answer = (req) => {
      if (!first) return normalAnswer(req)
      first = false
      return json({ error: { code: 503, message: 'overloaded', status: 'UNAVAILABLE' } }, 503)
    }
    const rows = await run()
    expect(new Set(requests.map((r) => r.model))).toEqual(new Set([DEFAULT_MODEL]))
    expect(rows[0].error).toMatch(/backup/)
    expect(rows.slice(1).map((r) => r.error)).toEqual([null, null])
  })
})

/** A reply that ends as it should and holds no text, as Gemini sent in the pilot. */
function emptyAnswer(req: ModelRequest, toolCall?: string): Response {
  const base = {
    id: 'x',
    created: 1,
    model: `models/${req.model}`,
    object: 'chat.completion.chunk',
  }
  const tool_calls = toolCall
    ? [{ index: 0, id: 'e1', type: 'function', function: { name: toolCall, arguments: '{}' } }]
    : undefined
  const choices = [
    {
      index: 0,
      delta: { role: 'assistant', tool_calls },
      finish_reason: toolCall ? 'tool_calls' : 'stop',
    },
  ]
  return new Response(`data: ${JSON.stringify({ ...base, choices })}\n\ndata: [DONE]\n\n`, {
    headers: { 'Content-Type': 'text/event-stream' },
  })
}
const alwaysEmpty = (req: ModelRequest) => (req.stream ? emptyAnswer(req) : normalAnswer(req))

describe('empty replies are answers, failed requests are not', () => {
  it.each([
    ['nothing', undefined, 'stop', []],
    ['a call of an unknown tool', 'get_exercise_logs', 'tool_calls', ['get_exercise_logs']],
  ])('records %s as an empty answer, asked twice in all', async (_n, tool, finish, calls) => {
    answer = (req) => (req.stream ? emptyAnswer(req, tool) : normalAnswer(req))
    const onSummary = vi.fn()
    const [row] = await run({ cases: pilot.slice(0, 1), onSummary })
    expect(row).toMatchObject({ response_text: '', error: null })
    expect(row.failure_kind).toBeUndefined()
    expect(row.empty_reply).toEqual({ times: 2, finish_reason: finish, tool_calls: calls })
    expect(row.tools_used).toContain('get_user_stats')
    expect(row.requests_sent).toBe(requests.length)
    expect(new Set(requests.map((r) => r.model))).toEqual(new Set([DEFAULT_MODEL]))
    expect(onSummary.mock.calls[0][0]).toMatchObject({ answered: 0, empty: 1, failed: 0 })
  })

  it('records a reply of only invisible characters as empty, as the coach does', async () => {
    answer = (req) => {
      if (!req.stream) return normalAnswer(req)
      const choices = [{ index: 0, delta: { content: '\u200B\u00AD' }, finish_reason: 'stop' }]
      const chunk = { id: 'x', created: 1, model: req.model, object: 'chat.completion.chunk', choices }
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, {
        headers: { 'Content-Type': 'text/event-stream' },
      })
    }
    const [row] = await run({ cases: pilot.slice(0, 1) })
    expect(row).toMatchObject({ response_text: '', error: null, empty_reply: { times: 2 } })
  })

  it('does not ask a third time in a later run', async () => {
    answer = alwaysEmpty
    await run({ cases: pilot.slice(0, 1) })
    requests.length = 0
    vi.resetModules()
    const [row] = await run({ cases: pilot.slice(0, 1) })
    expect(requests).toEqual([])
    expect(row).toMatchObject({ cache_hit: true, empty_reply: { times: 2 } })
  })

  it('keeps the text when the repeat has some, and says that a reply was empty', async () => {
    // The coach may ask again within a turn, so the whole first turn stays empty.
    let turns = 0
    answer = (req) => {
      if (!req.stream) turns++
      return req.stream && turns === 1 ? emptyAnswer(req) : normalAnswer(req)
    }
    const [row] = await run({ cases: pilot.slice(0, 1) })
    expect(row).toMatchObject({ response_text: 'Answer.', earlier_empty_replies: 1 })
    expect(row.empty_reply).toBeUndefined()
  })

  it('keeps the first empty reply when the cap leaves no room for the repeat', async () => {
    answer = alwaysEmpty
    const [row] = await run({ cases: pilot.slice(0, 1), maxRequests: 5 })
    expect(requests.filter((req) => !req.stream)).toHaveLength(1)
    expect(row.empty_reply?.times).toBe(1)
    requests.length = 0
    vi.resetModules()
    const [again] = await run({ cases: pilot.slice(0, 1) })
    expect(requests.filter((req) => !req.stream)).toHaveLength(1)
    expect(again.empty_reply?.times).toBe(2)
  })

  it('does not stop after three of them', async () => {
    answer = alwaysEmpty
    const rows = await run({ cases: pilot.slice(0, 5) })
    expect(rows).toHaveLength(5)
    expect(rows.every((r) => r.empty_reply)).toBe(true)
  })

  it.each([
    ['overload', () => json({ error: { code: 503, status: 'UNAVAILABLE' } }, 503)],
    ['provider_error', () => json({ error: { message: 'bad request' } }, 400)],
    [
      'network',
      () => {
        throw new TypeError('fetch failed')
      },
    ],
  ])('records %s as not answered, and asks again next time', async (kind, reply) => {
    answer = (req) => (req.stream ? reply() : normalAnswer(req))
    const [row] = await run({ cases: pilot.slice(0, 1) })
    expect(row).toMatchObject({ failure_kind: kind, response_text: '' })
    expect(row.error).toBeTruthy()
    expect(row.empty_reply).toBeUndefined()
    expect(readdirSync(cacheDir)).toEqual([])
  })

  it.each([
    ['one model’s time', 'COACH_ANSWER_ATTEMPT_MS'],
    ['the whole turn', 'COACH_TURN_MS'],
  ])(
    'never takes a reply cut off by the limit of %s for an empty one',
    async (_name, limit) => {
      vi.doMock('@/lib/ai/coach-limits', async (original) => ({
        ...(await original<typeof import('@/lib/ai/coach-limits')>()),
        [limit]: 300,
      }))
      // Opens the stream, sends no text and stays silent.
      answer = (req) =>
        req.stream
          ? new Response(new ReadableStream({ start() {} }), {
              headers: { 'Content-Type': 'text/event-stream' },
            })
          : normalAnswer(req)
      const [row] = await run({ cases: pilot.slice(0, 1) })
      vi.doUnmock('@/lib/ai/coach-limits')
      expect(row).toMatchObject({ failure_kind: 'timeout' })
      expect(row.empty_reply).toBeUndefined()
    },
    4000
  )
})

describe('quota and stopping', () => {
  it('stops at the first quota error, after one request', async () => {
    answer = quotaError
    const onSummary = vi.fn()
    const rows = await run({ cases: dataset.cases, onSummary })
    expect(requests).toHaveLength(1)
    expect(rows).toEqual([])
    expect(onSummary).toHaveBeenCalledWith(
      expect.objectContaining({ stopped: expect.objectContaining({ kind: 'quota' }) })
    )
  })

  /** The parts of Google's reply that name the limit. */
  const quotaErrorFor = (...periods: Array<'Minute' | 'Day'>) => {
    const violations = periods.map((period) => ({
      quotaId: `GenerateRequestsPer${period}PerProjectPerModel-FreeTier`,
    }))
    const details = [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations }]
    const error = { code: 429, message: 'Quota exceeded', status: 'RESOURCE_EXHAUSTED', details }
    return () => json([{ error }], 429)
  }

  it.each([
    ['minute', quotaErrorFor('Minute'), /limit per minute.*[Ww]ait a minute/],
    ['day', quotaErrorFor('Day'), /limit per day.*midnight Pacific/],
    ['day', quotaErrorFor('Minute', 'Day'), /limit per day.*midnight Pacific/],
    ['unknown', quotaError, /did not say whether the limit is per minute or per day/],
  ])('says that the quota was per %s', async (period, reply, wording) => {
    answer = reply
    const onSummary = vi.fn()
    await run({ onSummary })
    const { stopped } = onSummary.mock.calls[0][0]
    expect(stopped).toMatchObject({ kind: 'quota', quotaPeriod: period })
    expect(stopped.message).toMatch(wording)
  })

  it('waits between live cases, well under 15 requests a minute, unless told otherwise', async () => {
    const realSetTimeout = globalThis.setTimeout
    const pauses: number[] = []
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms?: number) => {
      // The turn's own limits are 30 s and 60 s.
      if (ms !== 20_000) return realSetTimeout(fn, ms)
      pauses.push(ms)
      return realSetTimeout(fn, 0)
    }) as typeof setTimeout)
    await run({ delayMs: undefined })
    expect(pauses).toEqual([20_000, 20_000])
    expect((MAX_REQUESTS_PER_CASE * 60_000) / 20_000).toBeLessThan(10)
  })

  it('stops at the request cap without starting a case it may not finish', async () => {
    const rows = await run({ cases: pilot, maxRequests: 7 })
    // 2 requests a case: after three cases only one is left, and a case can need three.
    expect(requests).toHaveLength(6)
    expect(rows).toHaveLength(3)
  })

  it('stops when three cases in a row fail', async () => {
    answer = () => json({ error: { message: 'bad key' } }, 401)
    await run({ cases: pilot })
    expect(requests).toHaveLength(3)
  })

  it('resumes with only the missing cases', async () => {
    await run({ cases: pilot, maxRequests: 20 })
    const firstDay = requests.length
    vi.resetModules()
    const rows = await run({ cases: pilot, runId: 'run-2' })
    expect(rows).toHaveLength(18)
    expect(rows.every((r) => r.run_id === 'run-2')).toBe(true)
    expect(requests).toHaveLength(36)
    expect(firstDay).toBeLessThanOrEqual(20)
  })

  it('reuses the pilot answers in the full run', async () => {
    await run({ cases: pilot })
    requests.length = 0
    vi.resetModules()
    const rows = await run({ cases: dataset.cases })
    expect(rows.filter((r) => r.cache_hit)).toHaveLength(18)
    expect(requests).toHaveLength(60 * 2)
  })

  it('keeps answers of a live run even when no cache folder is named', async () => {
    const cwd = vi.spyOn(process, 'cwd').mockReturnValue(cacheDir)
    await run({ cases: pilot.slice(0, 1), cacheDir: undefined })
    requests.length = 0
    vi.resetModules()
    const [row] = await run({ cases: pilot.slice(0, 1), cacheDir: undefined })
    cwd.mockRestore()
    expect(row.cache_hit).toBe(true)
    expect(requests).toEqual([])
  })
})

describe('before and after stay apart', () => {
  it('does not hand "before" answers to an "after" run of the same coach', async () => {
    await run()
    vi.resetModules()
    await expect(run({ variant: 'after', runId: 'run-2' })).rejects.toThrow(/same coach code/)
  })

  it('asks again when only the tools changed', async () => {
    await run()
    requests.length = 0
    vi.resetModules()
    const rows = await run({ variant: 'after', runId: 'run-2', coachCodeHash: 'sha256:other' })
    expect(rows.some((r) => r.cache_hit)).toBe(false)
    expect(requests).toHaveLength(6)
  })

  it('refuses to mix two coach versions under one name', async () => {
    await run()
    vi.resetModules()
    await expect(run({ coachCodeHash: 'sha256:other' })).rejects.toThrow(/other coach code/)
  })
})

describe('turn limit', () => {
  it('ends a turn whose answer never finishes, at the app’s own limit', async () => {
    vi.doMock('@/lib/ai/coach-limits', async (original) => ({
      ...(await original<typeof import('@/lib/ai/coach-limits')>()),
      COACH_TURN_MS: 300,
    }))
    answer = (req) => {
      if (!req.stream) return normalAnswer(req)
      const chunk = `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: req.model, choices: [{ index: 0, delta: { content: 'Half an' }, finish_reason: null }] })}\n\n`
      return new Response(
        new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode(chunk)) }),
        { headers: { 'Content-Type': 'text/event-stream' } }
      )
    }
    const [row] = await run({ cases: pilot.slice(0, 1) })
    vi.doUnmock('@/lib/ai/coach-limits')
    expect(row.error).toMatch(/did not finish within/)
    expect(row.failure_kind).toBe('timeout')
    expect(row.response_text).toBe('')
  }, 4000)
})

describe('what the model counted', () => {
  const one = pilot.slice(0, 1)

  it('records the prompt tokens and finish reason of every request', async () => {
    const [row] = await run({ cases: one })
    const [plan, reply] = requests.map((r) => usageOf(r.messages).prompt_tokens)
    expect(row.model_calls).toEqual([
      {
        step: 'plan',
        result: 'complete',
        prompt_tokens: plan,
        completion_tokens: 7,
        finish_reason: 'tool_calls',
        has_text: false,
        tool_calls: ['query_knowledge_base', 'get_user_stats'],
      },
      {
        step: 'answer',
        result: 'complete',
        prompt_tokens: reply,
        completion_tokens: 7,
        finish_reason: 'stop',
        has_text: true,
        tool_calls: [],
      },
    ])
    expect(row.finish_reason).toBe('stop')
  })

  it('records a reply that held only a tool call before the answer', async () => {
    let first = true
    answer = (req) => {
      if (!req.stream || !first) return normalAnswer(req)
      first = false
      return emptyAnswer(req, 'get_user_stats')
    }
    const [row] = await run({ cases: one })
    expect(row).toMatchObject({ response_text: 'Answer.', requests_sent: 3 })
    expect(row.model_calls![1]).toMatchObject({
      step: 'answer',
      has_text: false,
      tool_calls: ['get_user_stats'],
    })
  })

  it('records that an answer ran into the length limit', async () => {
    answer = (req) => normalAnswer(req, 'length')
    const [row] = await run({ cases: one })
    // The coach asks once to go on. Cut off again, it is no finished answer.
    expect(row).toMatchObject({ response_text: '', finish_reason: 'length' })
    expect(row.error).toContain('stopped in the middle')
  })

  it('keeps the requests of an earlier empty reply', async () => {
    answer = alwaysEmpty
    const [row] = await run({ cases: one })
    expect(row.model_calls).toHaveLength(row.requests_sent!)
  })

  /** Google's endpoint reads only the last of several system messages. */
  const lastSystemOnly = (messages: ModelRequest['messages']) => {
    const last = messages.findLastIndex((m) => m.role === 'system')
    return messages.filter((m, i) => m.role !== 'system' || i === last)
  }

  it('stops at once when the coach prompt did not reach the answer', async () => {
    // A second system message is added here, so this holds whatever the coach itself sends.
    const late = { role: 'system', content: 'Write the answer now.' }
    counted = (messages) => lastSystemOnly([...messages, late])
    const onSummary = vi.fn()
    const rows = await run({ onSummary })
    expect(requests).toHaveLength(2)
    expect(rows).toEqual([])
    expect(readdirSync(cacheDir)).toEqual([])
    const { stopped } = onSummary.mock.calls[0][0]
    expect(stopped).toMatchObject({ kind: 'prompt_missing' })
    expect(stopped.message).toMatch(/answer request had \d+ prompt tokens.*at least \d+/)
  })

  it('also stops when the provider does not say what it counted', async () => {
    counted = () => null
    const onSummary = vi.fn()
    expect(await run({ onSummary })).toEqual([])
    expect(onSummary.mock.calls[0][0].stopped).toMatchObject({ kind: 'prompt_missing' })
  })

  it('is not taken from a dry run, which has no count', async () => {
    const [row] = await run({ cases: one, live: false, dryRun: true })
    expect(row.error).toBeNull()
    expect(row.model_calls!.map((c) => c.prompt_tokens)).toEqual([null, null])
  })
})

describe('repeated answers', () => {
  const [a, b] = pilot
  const times = new Map([[a.id, 3]])
  const order = (rows: Array<{ case_id: string; repeat?: number }>) =>
    rows.map((r) => [r.case_id, r.repeat])

  it('asks every case once before it asks any again', async () => {
    const rows = await run({ cases: [a, b], repeats: times })
    expect(order(rows)).toEqual([
      [a.id, 1],
      [b.id, undefined],
      [a.id, 2],
      [a.id, 3],
    ])
    expect(rows.map((r) => r.repeats_planned)).toEqual([3, undefined, 3, 3])
    expect(requests).toHaveLength(8)
  })

  it('reuses a first answer, and asks only for the ones that are missing', async () => {
    await run({ cases: [a, b] })
    requests.length = 0
    vi.resetModules()
    const rows = await run({ cases: [a, b], repeats: times })
    expect(rows.map((r) => r.cache_hit)).toEqual([true, true, false, false])
    expect(requests).toHaveLength(4)
    requests.length = 0
    vi.resetModules()
    expect(order(await run({ cases: [a, b], repeats: times }))).toEqual(order(rows))
    expect(requests).toEqual([])
  })

  it('counts the answers that a stopped run did not get to', async () => {
    const onSummary = vi.fn()
    const rows = await run({ cases: [a, b], repeats: times, maxRequests: 5, onSummary })
    expect(order(rows)).toEqual([
      [a.id, 1],
      [b.id, undefined],
    ])
    expect(onSummary.mock.calls[0][0]).toMatchObject({ answered: 2, notAsked: 2 })
  })
})
