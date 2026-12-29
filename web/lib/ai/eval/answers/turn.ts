/**
 * One answer of the coach as the app writes it (`runAgent`), with its own prompt, guards and time
 * limits. Two things are not asked for: the first step, whose searches are stored, and the vectors
 * of those searches. Import this only when the key is set, because the app's modules read it when
 * they load.
 */
import type OpenAI from 'openai'
import { runAgent } from '@/lib/ai/coach/agent'
import { COACH_TURN_MS } from '@/lib/ai/coach-limits'
import { createModelGate, type RunStop } from '../coach/model-gate'
import { failoverReason, GOOGLE_OPENAI_BASE_URL } from '@/lib/ai/models/model'
import { openai } from '@/lib/ai/models/openai-compatible-client'
import { loadResearchIndex, searchIndex } from '@/lib/ai/research/research-index'
import titles from '@/research-index/titles.json'
import { fromBase64, textKey, type Passage, type Question } from '../retrieval/data'
import { howMany } from '../retrieval/rank'
import { UNKNOWN_USER } from '../retrieval/unknown-user'
import { broken, givenTo, type Answer, type Arm, type ArmSettings, type Failure } from './data'
import { withWording } from './wordings'

export const MODEL = 'gemini-3.5-flash-lite'
/** Google's documented value for a tool call that its model did not make itself. */
const NOT_OUR_CALL = 'skip_thought_signature_validator'

type Params = OpenAI.Chat.Completions.ChatCompletionCreateParams
type Chunk = OpenAI.Chat.Completions.ChatCompletionChunk
type Send = Parameters<typeof createModelGate>[0]['send']

/** The first step's reply, from the searches that are stored for the question. */
const storedPlan = (queries: string[]) => ({
  id: 'stored',
  object: 'chat.completion',
  created: 0,
  model: MODEL,
  choices: [
    {
      index: 0,
      finish_reason: 'tool_calls',
      message: {
        role: 'assistant',
        content: null,
        tool_calls: queries.map((query, i) => ({
          id: `stored-${i}`,
          type: 'function',
          function: { name: 'query_knowledge_base', arguments: JSON.stringify({ query }) },
          ...(i === 0 && { extra_content: { google: { thought_signature: NOT_OUR_CALL } } }),
        })),
      },
    },
  ],
})

export async function createCoach(options: {
  arms: Record<Arm, ArmSettings>
  vectors: Record<string, string>
  maxRequests: number
  /** The stored list of an arm, in place of a search. */
  listOf?: (id: string, arm: Arm) => Passage[]
  /** In place of Google, for tests. */
  send?: Send
}) {
  const index = await loadResearchIndex()
  const completions = openai.chat.completions
  const real = completions.create
  const realFetch = globalThis.fetch

  let current: { arm: Arm; question: Question; newSearch?: string; stop: AbortController }
  /** What the model wrote and what Google counted, for each request of the turn. */
  let replies: { text: string; tokens: Answer['tokens'] }[] = []

  const search = (query: string): Passage[] => {
    const { question, arm } = current
    const list = question.queries!.includes(query) && options.listOf?.(question.id, arm)
    if (list) return list
    const vector = options.listOf ? undefined : options.vectors[textKey(query)]
    if (!vector) {
      current.newSearch = query
      const error = new Error('This search has no stored vector')
      current.stop.abort(error)
      throw error
    }
    const k = howMany(query, options.arms[arm].k)
    return searchIndex(index, query, [...fromBase64(vector)], k)
  }

  globalThis.fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    if (url.endsWith('/v1/retrieve')) {
      const { query } = JSON.parse(String(init?.body)) as { query: string }
      const chunks = search(query).map(({ id, source, text }) => ({
        id,
        source,
        title: (titles as Record<string, string>)[source] ?? source,
        content: text,
      }))
      return Response.json({ chunks })
    }
    // Nothing else may leave: no embedding, no other model's endpoint, no database.
    if (url === `${GOOGLE_OPENAI_BASE_URL}chat/completions`) return realFetch(input, init)
    throw new Error(`Refused a request to ${new URL(url).host}`)
  }

  const listen = async function* (stream: AsyncIterable<Chunk>, reply: (typeof replies)[number]) {
    for await (const chunk of stream) {
      reply.text += chunk.choices?.[0]?.delta?.content ?? ''
      const { usage } = chunk
      if (usage)
        reply.tokens = {
          in: usage.prompt_tokens,
          out: usage.completion_tokens,
          all: usage.total_tokens,
        }
      yield chunk
    }
  }
  const send: Send = options.send ?? ((params, request) => real.call(completions, params, request))
  const gate = createModelGate({
    pinnedModel: MODEL,
    maxRequests: options.maxRequests,
    failoverReason,
    checkPrompt: true,
    send: async (params, request) => {
      const reply = { text: '', tokens: { in: 0, out: 0, all: 0 } }
      replies.push(reply)
      return listen((await send(params, request)) as AsyncIterable<Chunk>, reply)
    },
  })
  /** The request with the arm's own wording of the rule about source numbers. */
  const worded = (params: Params): Params => {
    const { wording } = options.arms[current.arm]
    if (!wording) return params
    const messages = params.messages.map((m) =>
      m.role === 'system' ? { ...m, content: withWording(m.content as string, wording) } : m
    )
    return { ...params, messages }
  }
  completions.create = (async (params: Params, request?: OpenAI.RequestOptions) =>
    params.stream
      ? gate.create(worded(params), request)
      : storedPlan(current.question.queries!)) as unknown as typeof real

  async function ask(question: Question, arm: Arm, turn: 1 | 2): Promise<Answer | Failure> {
    current = { arm, question, stop: new AbortController() }
    replies = []
    const traffic = gate.startCase()
    const head = { id: question.id, arm, at: new Date().toISOString() }
    let start = 0
    let firstText = 0
    let firstShown = 0
    try {
      const result = await runAgent({
        message: question.question,
        userContext: UNKNOWN_USER,
        conversationHistory: [],
        readWorkouts: async () => [],
        researchMaxChars: options.arms[arm].limit,
        ...(options.listOf && { researchMaxPassages: Infinity }),
        signal: AbortSignal.any([current.stop.signal, AbortSignal.timeout(COACH_TURN_MS)]),
        onStep: (step) => {
          if (step === 'writing') start ||= performance.now()
        },
        onFirstText: () => (firstText ||= performance.now()),
        onToken: () => (firstShown ||= performance.now()),
      })
      const end = performance.now()
      const wrongForm = broken(result.answer, traffic.last?.finishReason ?? null)
      if (wrongForm) throw new Error(`Broken: ${wrongForm}`)
      const [query] = question.queries!
      const passages = search(query!)
      const given = givenTo(options.arms[arm], query!, passages)
      const read = traffic.toolResults.map((r) => r.content).join('\n')
      const wrong = passages.filter((p) => read.includes(p.text.trim()) !== given.includes(p))
      if (wrong.length) throw new Error(`The model was not given what was planned: ${wrong[0]!.id}`)
      const sum = (what: keyof Answer['tokens']) => replies.reduce((n, r) => n + r.tokens[what], 0)
      return {
        ...head,
        turn,
        text: result.answer,
        raw: replies
          .map((r) => r.text)
          .join('\n\n')
          .trim(),
        given: given.map((p) => textKey(p.text)),
        works: new Set(given.map((p) => p.source)).size,
        cited: result.citations.map((c) => c.source),
        firstTextMs: Math.round(firstText - start),
        firstShownMs: Math.round(firstShown - start),
        totalMs: Math.round(end - start),
        requests: traffic.requests,
        tokens: { in: sum('in'), out: sum('out'), all: sum('all') },
      }
    } catch (error) {
      const { newSearch } = current
      const failed = newSearch
        ? 'wanted a search without a stored vector'
        : (error as Error).message
      return {
        ...head,
        requests: traffic.requests,
        failed: `${traffic.last?.result ?? 'not sent'}: ${failed}`.slice(0, 600),
        ...(newSearch && { newSearch }),
      }
    }
  }

  return {
    ask,
    get stop(): RunStop | null {
      return gate.stop
    },
    get sent() {
      return gate.sent
    },
    close() {
      completions.create = real
      globalThis.fetch = realFetch
    },
  }
}
