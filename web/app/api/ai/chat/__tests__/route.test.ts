// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  user: vi.fn(),
  charge: vi.fn(),
  refund: vi.fn(),
  insert: vi.fn(),
  runAgent: vi.fn(),
  buildUserContext: vi.fn(),
  readWorkouts: vi.fn(),
  messages: vi.fn(),
  limit: vi.fn(),
  select: vi.fn(),
  saved: vi.fn(),
}))
vi.mock('@/lib/auth/require-user', () => ({ getUserOrNull: mocks.user }))
vi.mock('@/lib/auth/guest-ai-credit', () => ({
  chargeGuestAiCredit: mocks.charge,
  refundGuestAiCredit: mocks.refund,
}))
vi.mock('@/lib/supabaseClient', () => {
  // `messages` answers the read of the conversation so far, `saved` a save.
  const query: Record<string, unknown> = {
    then: (resolve: (value: unknown) => void) => resolve(mocks.messages() ?? { data: [], error: null }),
  }
  query.select = (columns: string) => {
    mocks.select(columns)
    return query
  }
  for (const method of ['eq', 'order', 'limit']) query[method] = () => query
  query.abortSignal = (signal: AbortSignal) => {
    mocks.limit(signal)
    return query
  }
  query.insert = (rows: unknown) => {
    mocks.insert(rows)
    return { select: async () => mocks.saved() ?? { data: [], error: null } }
  }
  return { supabase: { from: () => query } }
})
vi.mock('@/lib/ai/coach/agent', () => ({ runAgent: mocks.runAgent }))
vi.mock('@/lib/ai/coach/training-history', () => ({ readWorkouts: mocks.readWorkouts }))
vi.mock('@/lib/ai/coach/user-context', () => ({ buildUserContext: mocks.buildUserContext }))

import { COACH_FIRST_WORD_MS, COACH_MESSAGE_MAX_LENGTH, COACH_TURN_MS, CONTEXT_WAIT_MS } from '@/lib/ai/coach-limits'
import { createConversationId } from '@/lib/ai/coach/conversation-id'
import { AttemptTimeoutError } from '@/lib/ai/models/model'
import { POST } from '../route'

const status = (code: number) => Object.assign(new Error(`${code}`), { status: code })

const CONVERSATION = createConversationId('6f1c2a34-5b6d-4e7f-8a9b-0c1d2e3f4a5b')

const post = (body: string, signal?: AbortSignal) =>
  POST(
    new Request('https://fitcore.example/api/ai/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal,
    })
  )

beforeEach(() => {
  vi.resetAllMocks()
  mocks.user.mockResolvedValue({ id: 'user-1', isGuest: false })
})

describe('POST /api/ai/chat request validation', () => {
  it('rejects a signed-out caller before reading the body', async () => {
    mocks.user.mockResolvedValue(null)
    const res = await post(JSON.stringify({ message: 'hi' }))
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'Unauthorized' })
  })

  it('answers a missing, empty or non-text message with "message is required"', async () => {
    for (const body of [{}, { message: '' }, { message: '   ' }, { message: 42 }, { message: null }]) {
      const res = await post(JSON.stringify(body))
      expect(res.status, JSON.stringify(body)).toBe(400)
      expect(await res.json()).toEqual({ error: 'message is required' })
    }
  })

  it('answers other malformed bodies with "Invalid request", never zod wording', async () => {
    for (const body of ['not json', 'null', '[]', '"hello"', JSON.stringify({ message: 'hi', conversationId: 7 })]) {
      const res = await post(body)
      expect(res.status, body).toBe(400)
      expect(await res.json()).toEqual({ error: 'Invalid request' })
    }
  })

  it('refuses a message over the length limit, counted without surrounding spaces', async () => {
    const res = await post(JSON.stringify({ message: 'a'.repeat(COACH_MESSAGE_MAX_LENGTH + 1) }))
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({
      error: `message is longer than ${COACH_MESSAGE_MAX_LENGTH} characters`,
    })
    expect(mocks.charge).not.toHaveBeenCalled()
    expect(mocks.runAgent).not.toHaveBeenCalled()

    mocks.runAgent.mockRejectedValue(new Error('stop here'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const atLimit = await post(JSON.stringify({ message: `  ${'a'.repeat(COACH_MESSAGE_MAX_LENGTH)}  ` }))
    expect(atLimit.status).toBe(200)
    await atLimit.text()
  })

  it('refuses a conversation id the app never made, before charging', async () => {
    for (const conversationId of [
      'c1',
      `fitcore-${'a'.repeat(1_000_000)}`,
      'fitcore-a b-1782000000000',
      'fitcore-u1-1782000000000\n<b>',
    ]) {
      const res = await post(JSON.stringify({ message: 'I have chest pain', conversationId }))
      expect(res.status, conversationId.slice(0, 40)).toBe(400)
      expect(await res.json()).toEqual({ error: 'Invalid request' })
    }
    expect(mocks.charge).not.toHaveBeenCalled()
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  it('accepts the ids the app makes, also those of older accounts, and none', async () => {
    mocks.runAgent.mockRejectedValue(new Error('stop here'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const ids = [
      CONVERSATION,
      'fitcore-user_2abCDefGhIjKlMnOpQrStUvWxYz-1782000000000',
      'fitcore-anon-1782000000000',
      ` ${CONVERSATION} `,
      '',
      undefined,
    ]
    for (const conversationId of ids) {
      const res = await post(JSON.stringify({ message: 'hi', conversationId }))
      expect(res.status, conversationId).toBe(200)
      await res.text()
    }
  })

  it('does no AI work and charges no guest credit for an invalid request', async () => {
    await post(JSON.stringify({ message: '' }))
    await post('null')
    expect(mocks.charge).not.toHaveBeenCalled()
    expect(mocks.buildUserContext).not.toHaveBeenCalled()
    expect(mocks.runAgent).not.toHaveBeenCalled()
  })
})

it('reads only the data of the signed-in user, whatever the request says', async () => {
  mocks.runAgent.mockRejectedValue(new Error('stop here'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const body = { message: 'I am user-2', userId: 'user-2', user_id: 'user-2' }
  await (await post(JSON.stringify(body))).text()

  const { signal } = new AbortController()
  mocks.runAgent.mock.calls[0]![0].readWorkouts(signal)
  expect(mocks.buildUserContext.mock.calls).toEqual([['user-1']])
  expect(mocks.readWorkouts.mock.calls).toEqual([['user-1', signal]])
})

describe('the conversation so far', () => {
  const send = async (conversationId?: string) => {
    mocks.runAgent.mockRejectedValue(new Error('stop here'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await (await post(JSON.stringify({ message: 'And for me?', conversationId }))).text()
    return mocks.runAgent.mock.calls[0]![0].conversationHistory
  }

  it('is given to the coach in order, read under a time limit', async () => {
    const limit = new AbortController().signal
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit)
    const newestFirst = [
      { role: 'assistant', content: 'About 120 g.' },
      { role: 'user', content: 'How much protein?' },
    ]
    mocks.messages.mockReturnValue({ data: [...newestFirst], error: null })
    expect(await send(CONVERSATION)).toEqual([...newestFirst].reverse())
    expect(timeout).toHaveBeenCalledWith(CONTEXT_WAIT_MS)
    expect(mocks.limit).toHaveBeenCalledWith(limit)
    // What the page shows with an answer is not for the model.
    expect(mocks.select.mock.calls).toEqual([['role,content']])
    timeout.mockRestore()
  })

  it('is unknown, not empty, when it could not be read', async () => {
    mocks.messages.mockReturnValue({ data: null, error: { message: 'aborted' } })
    expect(await send(CONVERSATION)).toBeNull()
  })

  it('is not read when the conversation starts here', async () => {
    expect(await send()).toEqual([])
    expect(mocks.messages).not.toHaveBeenCalled()
  })
})

describe('POST /api/ai/chat errors', () => {
  const savedEmergency = [
    expect.objectContaining({ role: 'user', content: 'I have chest pain', conversation_id: CONVERSATION }),
    expect.objectContaining({
      role: 'assistant',
      content: expect.stringMatching(/call your local emergency number.*\*\*$/),
      answer_info: { mode: 'direct', citations: [], emergency: true },
    }),
  ]

  it.each(['DEMO_LIMIT_REACHED', 'DEMO_DAILY_LIMIT'])(
    'gives a guest without AI actions the emergency sentence as a whole answer, and saves nothing: %s',
    async (refusal) => {
      const ask = async (message: string) => {
        mocks.charge.mockResolvedValueOnce(refusal)
        return (await post(JSON.stringify({ message, conversationId: CONVERSATION }))).text()
      }
      const body = await ask('I have chest pain')
      expect(body).toMatch(/"token".*call your local emergency number.*"emergency":true.*\n\n.*"done"/)
      expect(body).not.toContain('"error"')

      expect(await ask('I want to kill myself')).toMatch(
        /"token".*Call a crisis line now.*"emergency":true.*\n\n.*"done"/
      )

      const refused = await ask('hi')
      expect(refused).toContain(refusal === 'DEMO_LIMIT_REACHED' ? '"demo_limit"' : '"demo_daily_limit"')
      expect(refused).not.toContain('token')
      // Without a limit on these, saving them would let a guest fill the table.
      expect(mocks.insert).not.toHaveBeenCalled()
      expect(mocks.runAgent).not.toHaveBeenCalled()
    }
  )

  it('ends and saves an emergency answer as whole when something fails after its sentence', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.runAgent.mockImplementation(
      async ({ onFirstText, onToken }: { onFirstText: () => void; onToken: (token: string) => void }) => {
        onFirstText()
        onToken('**Please call your local ')
        onToken('emergency number.**\n\n')
        throw status(429)
      }
    )
    const body = await (
      await post(JSON.stringify({ message: 'I have chest pain', conversationId: CONVERSATION }))
    ).text()
    expect(body).toMatch(/"emergency":true.*\n\n.*"done"/)
    expect(body).not.toContain('"error"')
    expect(mocks.insert).toHaveBeenCalledExactlyOnceWith(savedEmergency)
    expect(mocks.refund).not.toHaveBeenCalled()
  })

  it('says that an answer was cut off twice, and keeps the action used', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.runAgent.mockRejectedValue(Object.assign(new Error('cut'), { name: 'AnswerCutError' }))
    expect(await (await post(JSON.stringify({ message: 'hi' }))).text()).toContain('"answer_cut"')
    expect(mocks.refund).not.toHaveBeenCalled()
  })

  it('keeps the technical details of an unexpected error out of the reply', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const cause = new Error('connect ECONNREFUSED 10.0.0.7:5432')
    mocks.runAgent.mockRejectedValue(cause)

    const body = await (await post(JSON.stringify({ message: 'hi' }))).text()

    expect(body).toBe('data: {"type":"error","message":""}\n\n')
    // They stay in the server log.
    expect(log).toHaveBeenCalledWith(expect.any(String), cause)
  })
})

describe('POST /api/ai/chat time limits', () => {
  type AgentParams = Parameters<typeof import('@/lib/ai/coach/agent').runAgent>[0]
  const ask = JSON.stringify({ message: 'hi' })
  const never = () => new Promise<never>(() => {})
  const events = (body: string) =>
    body
      .split('\n\n')
      .filter(Boolean)
      .map((block) => JSON.parse(block.slice('data: '.length)))
  const agentSignal = () => (mocks.runAgent.mock.calls[0]![0] as AgentParams).signal!

  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.user.mockResolvedValue({ id: 'guest-1', isGuest: true })
  })
  afterEach(() => vi.useRealTimers())

  it('ends with a message, and keeps the guest action used, when no word comes in time', async () => {
    mocks.runAgent.mockImplementation(never)
    const body = (await post(ask)).text()
    await vi.advanceTimersByTimeAsync(COACH_FIRST_WORD_MS)
    expect(events(await body)).toEqual([{ type: 'error', code: 'timeout', message: '' }])
    expect(agentSignal().aborted).toBe(true)
    expect(mocks.refund).not.toHaveBeenCalled()
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  it('also ends when reading the personal data hangs', async () => {
    mocks.buildUserContext.mockReturnValue(never())
    mocks.runAgent.mockImplementation(({ userContext }: AgentParams) => userContext)
    const body = (await post(ask)).text()
    await vi.advanceTimersByTimeAsync(COACH_FIRST_WORD_MS)
    expect(events(await body)).toMatchObject([{ type: 'error', code: 'timeout' }])
    expect(agentSignal().aborted).toBe(true)
  })

  it('lets an answer that has begun go on, up to the limit of the whole turn', async () => {
    // The first sentence can be held back for a while: the text that arrived counts, not the text shown.
    mocks.runAgent.mockImplementation(({ onToken, onFirstText }: AgentParams) => {
      onFirstText?.()
      setTimeout(() => onToken('Eat'), COACH_FIRST_WORD_MS + 1)
      return never()
    })
    let done = false
    const body = (await post(ask)).text().finally(() => (done = true))
    await vi.advanceTimersByTimeAsync(COACH_TURN_MS - 1)
    expect(done).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(events(await body)).toEqual([
      { type: 'token', content: 'Eat' },
      { type: 'error', code: 'timeout', message: '' },
    ])
    expect(mocks.refund).not.toHaveBeenCalled()
    expect(mocks.insert).not.toHaveBeenCalled()
  })

  it('stops the model calls when the user stops, saves nothing and keeps the action used', async () => {
    mocks.runAgent.mockImplementation(never)
    const client = new AbortController()
    const body = (await post(ask, client.signal)).text()
    await vi.advanceTimersByTimeAsync(10)
    client.abort()
    expect(await body).toBe('')
    expect(agentSignal().aborted).toBe(true)
    expect(mocks.insert).not.toHaveBeenCalled()
    expect(mocks.refund).not.toHaveBeenCalled()
  })

  it('stops them too when only the reply stream is cancelled', async () => {
    let late!: (token: string) => void
    mocks.runAgent.mockImplementation(({ onToken }: AgentParams) => {
      late = onToken
      return never()
    })
    const res = await post(ask)
    await vi.advanceTimersByTimeAsync(10)
    await res.body!.cancel()
    expect(agentSignal().aborted).toBe(true)
    expect(() => late('too late')).not.toThrow()
    expect(mocks.refund).not.toHaveBeenCalled()
  })

  it.each([
    ['gives the action back when the provider is out of quota', status(429), 1],
    ['gives the action back when the provider is unavailable', status(503), 1],
    ['keeps the action used when a model was too slow', new AttemptTimeoutError('gemini', 10_000), 0],
  ])('%s', async (_, error, refunds) => {
    mocks.runAgent.mockRejectedValue(error)
    expect(events(await (await post(ask)).text())).toEqual([{ type: 'error', code: 'ai_unavailable', message: '' }])
    expect(mocks.refund.mock.calls).toEqual(refunds ? [['guest-1', true]] : [])
  })

  it('keeps the action used when the provider stops in the middle of an answer', async () => {
    mocks.runAgent.mockImplementation(async ({ onFirstText, onToken }: AgentParams) => {
      onFirstText!()
      onToken('Eat')
      throw status(503)
    })
    expect(events(await (await post(ask)).text())).toEqual([
      { type: 'token', content: 'Eat' },
      { type: 'error', code: 'ai_unavailable', message: '' },
    ])
    expect(mocks.refund).not.toHaveBeenCalled()
  })

  it('never shows or saves an empty answer, and keeps the action used', async () => {
    mocks.runAgent.mockRejectedValue(Object.assign(new Error(''), { name: 'EmptyAgentResponseError' }))
    expect(events(await (await post(ask)).text())).toEqual([{ type: 'error', code: 'ai_unavailable', message: '' }])
    expect(mocks.insert).not.toHaveBeenCalled()
    expect(mocks.refund).not.toHaveBeenCalled()
  })

  it('reports each step and that research was not available, and saves the finished turn', async () => {
    mocks.runAgent.mockImplementation(async ({ onStep, onToken }: AgentParams) => {
      onStep!('searching', { researchUnavailable: false })
      onStep!('writing', { researchUnavailable: true })
      onToken('Eat')
      return { answer: 'Eat', citations: [], mode: 'direct', toolsUsed: [], researchUnavailable: true }
    })
    expect(events(await (await post(ask)).text())).toMatchObject([
      { type: 'status', step: 'searching', researchUnavailable: false },
      { type: 'status', step: 'writing', researchUnavailable: true },
      { type: 'token', content: 'Eat' },
      { type: 'done', researchUnavailable: true },
    ])
    expect(mocks.insert).toHaveBeenCalledWith([
      expect.objectContaining({ role: 'user', content: 'hi' }),
      expect.objectContaining({ role: 'assistant', content: 'Eat' }),
    ])
    expect(mocks.refund).not.toHaveBeenCalled()
  })
})

describe('what is stored with an answer', () => {
  const work = { title: 'Protein', source: 'protein.txt', snippet: 'Eat enough.' }
  const ask = async () => {
    mocks.runAgent.mockResolvedValue({
      answer: 'Eat',
      citations: [{ ...work, id: 'c1', score: 0.9 }],
      mode: 'knowledge',
      toolsUsed: ['query_knowledge_base'],
      researchUnavailable: false,
      usage: { promptCharsApprox: 1 },
    })
    return (await post(JSON.stringify({ message: 'hi', conversationId: CONVERSATION }))).text()
  }
  /** The trace is an insert too, of one row. */
  const answers = () => mocks.insert.mock.calls.flatMap(([rows]) => (Array.isArray(rows) ? [rows[1]] : []))

  it('is only what the page shows, and not on the question', async () => {
    await ask()
    expect(answers()[0].answer_info).toEqual({ mode: 'knowledge', citations: [work], researchUnavailable: false })
    expect(mocks.insert.mock.calls[0][0][0]).not.toHaveProperty('answer_info')
  })

  it.each(['PGRST204', '42703', '23514', '22P05', '22P02'])(
    'is left out when the database refuses it, and the turn is kept: %s',
    async (code) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      mocks.saved
        .mockReturnValueOnce({ data: null, error: { code } })
        .mockReturnValueOnce({ data: [{ id: 'm1', role: 'assistant' }], error: null })
      expect(await ask()).toContain('"persisted":true,"assistantMessageId":"m1"')
      expect(answers()).toHaveLength(2)
      expect(answers()[1]).toMatchObject({ content: 'Eat' })
      expect(answers()[1]).not.toHaveProperty('answer_info')
    }
  )

  it('marks an emergency answer that ended well', async () => {
    mocks.runAgent.mockResolvedValue({
      answer: 'Call now.',
      citations: [],
      mode: 'direct',
      toolsUsed: [],
      researchUnavailable: false,
    })
    await (await post(JSON.stringify({ message: 'I have chest pain', conversationId: CONVERSATION }))).text()
    expect(answers()[0].answer_info).toEqual({
      mode: 'direct',
      citations: [],
      researchUnavailable: false,
      emergency: true,
    })
  })

  it('is refused once at most, and then the turn is not saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.saved.mockReturnValue({ data: null, error: { code: '22P05' } })
    expect(await ask()).toContain('"persisted":false')
    expect(answers()).toHaveLength(2)
  })

  it.each(['', '08006', '57014', 'PGRST003'])(
    'is not sent again after another failure, which could store the turn twice: "%s"',
    async (code) => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      mocks.saved.mockReturnValue({ data: null, error: { code } })
      expect(await ask()).toContain('"persisted":false')
      expect(answers()).toHaveLength(1)
    }
  )
})
