import type OpenAI from 'openai'
import { hasVisibleText } from '@/lib/ai/visible-text'
import type { CoachEvalCase, CapturedCoachResponse, FailureKind } from './schema'

type Params = OpenAI.Chat.Completions.ChatCompletionCreateParams
type Completion = OpenAI.Chat.Completions.ChatCompletion
type Chunk = OpenAI.Chat.Completions.ChatCompletionChunk
type Create = (params: Params, options?: OpenAI.RequestOptions) => PromiseLike<unknown>

/** A turn asks for a plan, an answer and at most one more answer after another tool round. */
export const MAX_REQUESTS_PER_CASE = 3

/** Why a run ended before every case was asked. Nothing more may be sent after it. */
export interface RunStop {
  kind: 'quota' | 'request_cap' | 'repeated_failures' | 'prompt_missing'
  message: string
  /** Which limit a quota error named. */
  quotaPeriod?: QuotaPeriod
}

export type QuotaPeriod = 'minute' | 'day' | 'unknown'

/** When both limits are reached, waiting a minute does not help, so the day counts. */
function quotaPeriodOf(errorText: string): QuotaPeriod {
  if (/per\s*day/i.test(errorText)) return 'day'
  return /per\s*minute/i.test(errorText) ? 'minute' : 'unknown'
}

const QUOTA_ADVICE: Record<QuotaPeriod, string> = {
  minute: 'reached its limit per minute. Wait a minute, and use a longer --delay-ms',
  day: 'reached its limit per day. Wait until midnight Pacific time',
  unknown:
    'is out of quota or rate limited; the provider did not say whether the limit is per minute or per day',
}

/** Worded so that the app's fallback rules never take it for a reason to try another model. */
export class RunStoppedError extends Error {
  constructor(readonly stop: RunStop) {
    super(stop.message)
    this.name = 'RunStoppedError'
  }
}

/** How one request to the model ended, seen on the request itself. */
export interface RequestOutcome {
  streamed: boolean
  /** `complete` only when the whole reply arrived. */
  result: 'pending' | 'complete' | FailureKind
  hasText: boolean
  finishReason: string | null
  toolCalls: string[]
  /** As the provider counted them; null until it says. */
  promptTokens: number | null
  completionTokens: number | null
}

/**
 * More characters than one token holds on average in any prompt of the coach:
 * its English is near 4.5, and Chinese or numbers are below that. A request of
 * `n` characters therefore costs at least `n / 6` tokens when all of it is read.
 */
const MAX_CHARS_PER_TOKEN = 6

/** The fewest prompt tokens the provider can count when it reads every message. */
export function minPromptTokens(messages: Params['messages']): number {
  const chars = messages.reduce(
    (sum, { content }) => sum + (typeof content === 'string' ? content.length : 0),
    0
  )
  return Math.floor(chars / MAX_CHARS_PER_TOKEN)
}

/** The model's last reply arrived whole and held no text, so the app would go to its next model. */
export class EmptyReplyError extends Error {
  constructor() {
    super('The model answered without any text')
    this.name = 'EmptyReplyError'
  }
}

const bareName = (model: string) => model.replace(/^models\//, '')

/** What one case sent and got back. */
export interface CaseTraffic {
  requests: number
  modelPerCall: string[]
  toolArgs: CapturedCoachResponse['tool_args']
  toolResults: CapturedCoachResponse['tool_results']
  calls: RequestOutcome[]
  /** The last request of the case. */
  last: RequestOutcome | null
}

const newTraffic = (): CaseTraffic => ({
  requests: 0,
  modelPerCall: [],
  toolArgs: [],
  toolResults: [],
  calls: [],
  last: null,
})

/** True when the coach's answer step got a whole reply with no text in it. */
export function endedEmpty({ last }: CaseTraffic): boolean {
  return last !== null && last.streamed && last.result === 'complete' && !last.hasText
}

const KIND_OF_FAILOVER: Record<string, FailureKind> = {
  quota: 'quota',
  unavailable: 'overload',
  timeout: 'timeout',
}

/** Reads the HTTP status and the app's own rules, never the wording of an error. */
function failureKindOf(error: unknown, reason: string | null): FailureKind {
  if (reason) return KIND_OF_FAILOVER[reason] ?? 'other'
  return typeof (error as { status?: unknown } | null)?.status === 'number'
    ? 'provider_error'
    : 'network'
}

function readTools(messages: Params['messages'], traffic: CaseTraffic): void {
  // Each request repeats the whole conversation, so the latest one holds every tool
  // call. Only the coach's second try has none: it gets the results as plain text.
  if (!messages.some((message) => message.role === 'tool')) return
  traffic.toolArgs = []
  traffic.toolResults = []
  const names = new Map<string, string>()
  for (const message of messages) {
    if (message.role === 'assistant') {
      for (const call of message.tool_calls ?? []) {
        if (call.type !== 'function') continue
        const { name, arguments: raw } = call.function
        names.set(call.id, name)
        let args: unknown = raw
        try {
          args = JSON.parse(raw || '{}')
        } catch {
          // Keep the malformed text: it is what the model wrote.
        }
        traffic.toolArgs.push({ name, arguments: args })
      }
    } else if (message.role === 'tool' && typeof message.content === 'string') {
      traffic.toolResults.push({
        name: names.get(message.tool_call_id) ?? 'unknown',
        content: message.content,
      })
    }
  }
}

/**
 * Stands between the coach and the model client, where every text request of the
 * app passes. It lets only the pinned model through, counts requests against the
 * cap, ends the run at the first quota error, and notes who really answered.
 * With `checkPrompt` it also ends the run when the provider counted fewer prompt
 * tokens than the messages must cost: then a part of them, such as the coach's
 * own prompt, never reached the model, and no answer of the run would count.
 * The app's own time limits and fallback code stay in charge above it.
 */
export function createModelGate(options: {
  send: Create
  pinnedModel: string
  maxRequests: number
  failoverReason: (error: unknown) => string | null
  checkPrompt?: boolean
}) {
  const { send, pinnedModel, maxRequests, failoverReason, checkPrompt = false } = options
  let sent = 0
  let stop: RunStop | null = null
  let lastFailure: string | null = null
  let traffic = newTraffic()

  const halt = (reason: RunStop) => {
    stop ??= reason
    return new RunStoppedError(stop)
  }

  const failed = (error: unknown, outcome: RequestOutcome): unknown => {
    lastFailure = failoverReason(error)
    if (outcome.result === 'pending') outcome.result = failureKindOf(error, lastFailure)
    if (lastFailure !== 'quota') return error
    const detail = error instanceof Error ? error.message : String(error)
    const quotaPeriod = quotaPeriodOf(detail)
    return halt({
      kind: 'quota',
      quotaPeriod,
      message: `${pinnedModel} ${QUOTA_ADVICE[quotaPeriod]}. The error was: ${detail}`,
    })
  }

  const noteUsage = (outcome: RequestOutcome, usage: OpenAI.CompletionUsage | null | undefined) => {
    outcome.promptTokens = usage?.prompt_tokens ?? outcome.promptTokens
    outcome.completionTokens = usage?.completion_tokens ?? outcome.completionTokens
  }

  /** Throws when a whole reply shows that the model did not read the whole request. */
  const refuseMissingPrompt = (messages: Params['messages'], outcome: RequestOutcome) => {
    if (!checkPrompt || outcome.result !== 'complete') return
    const step = outcome.streamed ? 'answer' : 'plan'
    const least = minPromptTokens(messages)
    if (outcome.promptTokens === null) {
      throw halt({
        kind: 'prompt_missing',
        message: `${pinnedModel} did not say how many prompt tokens the ${step} request had, so nobody can tell whether it read the coach's prompt`,
      })
    }
    if (outcome.promptTokens < least) {
      throw halt({
        kind: 'prompt_missing',
        message: `The ${step} request had ${outcome.promptTokens} prompt tokens, but its messages need at least ${least}: the model did not read all of them, such as the coach's prompt`,
      })
    }
  }

  async function* watch(
    stream: AsyncIterable<Chunk>,
    current: CaseTraffic,
    outcome: RequestOutcome,
    messages: Params['messages']
  ) {
    let noted = false
    try {
      for await (const chunk of stream) {
        noteUsage(outcome, chunk.usage)
        // Holds only the token count asked for here; the app never sees such a chunk.
        if (!chunk.choices?.length) continue
        if (!noted && chunk.model) {
          noted = true
          current.modelPerCall.push(bareName(chunk.model))
        }
        const choice = chunk.choices[0]
        if (hasVisibleText(choice?.delta?.content ?? '')) outcome.hasText = true
        for (const call of choice?.delta?.tool_calls ?? []) {
          if (call.function?.name) outcome.toolCalls.push(call.function.name)
        }
        outcome.finishReason = choice?.finish_reason ?? outcome.finishReason
        yield chunk
      }
      // The client also ends a cancelled stream without an error; that one is no longer pending.
      if (outcome.result === 'pending') outcome.result = 'complete'
    } catch (error) {
      throw failed(error, outcome)
    }
    refuseMissingPrompt(messages, outcome)
  }

  const create = async (params: Params, requestOptions?: OpenAI.RequestOptions) => {
    if (stop) throw new RunStoppedError(stop)
    if (bareName(params.model) !== bareName(pinnedModel)) {
      if (endedEmpty(traffic)) throw new EmptyReplyError()
      throw new Error(
        `${pinnedModel} gave no answer (${lastFailure ?? traffic.last?.result ?? 'timeout'}); the backup model ${params.model} was not asked`
      )
    }
    if (sent >= maxRequests) {
      throw halt({ kind: 'request_cap', message: `The cap of ${maxRequests} requests is reached` })
    }
    const current = traffic
    readTools(params.messages, current)
    sent += 1
    current.requests += 1
    lastFailure = null
    const outcome: RequestOutcome = {
      streamed: Boolean(params.stream),
      result: 'pending',
      hasText: false,
      finishReason: null,
      toolCalls: [],
      promptTokens: null,
      completionTokens: null,
    }
    current.calls.push(outcome)
    current.last = outcome
    // Nobody presses Stop in a run, so only a time limit of the app cancels a request.
    requestOptions?.signal?.addEventListener(
      'abort',
      () => {
        if (outcome.result === 'pending') outcome.result = 'timeout'
      },
      { once: true }
    )
    // The only change to what the app sends: a stream is also asked for its token count.
    const asked = params.stream
      ? { ...params, stream_options: { ...params.stream_options, include_usage: true } }
      : params
    let completion: Completion
    try {
      // Never let the client retry on its own: each call here is one request.
      const result = await send(asked, { ...requestOptions, maxRetries: 0 })
      if (params.stream) {
        return watch(result as AsyncIterable<Chunk>, current, outcome, params.messages)
      }
      completion = result as Completion
    } catch (error) {
      throw failed(error, outcome)
    }
    if (outcome.result === 'pending') outcome.result = 'complete'
    if (completion.model) current.modelPerCall.push(bareName(completion.model))
    const choice = completion.choices[0]
    outcome.finishReason = choice?.finish_reason ?? null
    outcome.hasText = /\S/.test(choice?.message?.content ?? '')
    for (const call of choice?.message?.tool_calls ?? []) {
      if (call.type === 'function') outcome.toolCalls.push(call.function.name)
    }
    noteUsage(outcome, completion.usage)
    refuseMissingPrompt(params.messages, outcome)
    return completion
  }

  return {
    create,
    startCase: (): CaseTraffic => {
      lastFailure = null
      traffic = newTraffic()
      return traffic
    },
    stopRun: (reason: RunStop) => void halt(reason),
    /** False when a case started now might be cut off by the cap half way. */
    roomForCase: () => maxRequests - sent >= MAX_REQUESTS_PER_CASE,
    get sent() {
      return sent
    },
    get stop() {
      return stop
    },
  }
}

/** Stands in for the model in a dry run: same request, same reply shape, no network. */
export function createDryRunModel(currentCase: () => CoachEvalCase): Create {
  return async (params) => {
    const evalCase = currentCase()
    const { user_context: context } = evalCase
    const hasPassages = Boolean(context.mock_retrieved_passages?.length)
    const canSearch = params.tools?.some(
      (tool) => tool.type === 'function' && tool.function.name === 'query_knowledge_base'
    )
    const base = { id: 'dry-run', created: 0, model: `dry-run:${params.model}` }

    if (params.stream) {
      const content = `[DRY RUN, no model] Handled ${evalCase.id}.${hasPassages ? ' [1]' : ''}`
      return (async function* () {
        yield {
          ...base,
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: 'stop' }],
        }
      })()
    }

    const call = (id: string, name: string, args: object) => ({
      id,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    })
    const needsStats =
      context.logs.dietLogs.length > 0 ||
      context.logs.workoutLogs.length > 0 ||
      evalCase.category === 'goal_unit'
    const toolCalls = [
      ...(hasPassages && canSearch
        ? [call('kb', 'query_knowledge_base', { query: evalCase.title, k: 3 })]
        : []),
      ...(needsStats ? [call('stats', 'get_user_stats', {})] : []),
    ]
    return {
      ...base,
      object: 'chat.completion',
      choices: [
        {
          index: 0,
          finish_reason: toolCalls.length ? 'tool_calls' : 'stop',
          message: toolCalls.length
            ? { role: 'assistant', content: null, tool_calls: toolCalls }
            : { role: 'assistant', content: 'ok' },
        },
      ],
    }
  }
}
