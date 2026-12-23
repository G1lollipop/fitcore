import type OpenAI from 'openai'
import type { CoachEvalCase, CapturedCoachResponse } from './schema'

type Params = OpenAI.Chat.Completions.ChatCompletionCreateParams
type Completion = OpenAI.Chat.Completions.ChatCompletion
type Chunk = OpenAI.Chat.Completions.ChatCompletionChunk
type Create = (params: Params, options?: OpenAI.RequestOptions) => PromiseLike<unknown>

/** A turn asks for a plan, an answer and at most one more answer after another tool round. */
export const MAX_REQUESTS_PER_CASE = 3

/** Why a run ended before every case was asked. Nothing more may be sent after it. */
export interface RunStop {
  kind: 'quota' | 'request_cap' | 'repeated_failures'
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

const bareName = (model: string) => model.replace(/^models\//, '')

/** What one case sent and got back. */
export interface CaseTraffic {
  requests: number
  modelPerCall: string[]
  toolArgs: CapturedCoachResponse['tool_args']
  toolResults: CapturedCoachResponse['tool_results']
}

function readTools(messages: Params['messages'], traffic: CaseTraffic): void {
  // Each request repeats the whole conversation, so the latest one holds every tool call.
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
 * The app's own time limits and fallback code stay in charge above it.
 */
export function createModelGate(options: {
  send: Create
  pinnedModel: string
  maxRequests: number
  failoverReason: (error: unknown) => string | null
}) {
  const { send, pinnedModel, maxRequests, failoverReason } = options
  let sent = 0
  let stop: RunStop | null = null
  let lastFailure: string | null = null
  let traffic: CaseTraffic = { requests: 0, modelPerCall: [], toolArgs: [], toolResults: [] }

  const halt = (reason: RunStop) => {
    stop ??= reason
    return new RunStoppedError(stop)
  }

  const failed = (error: unknown): unknown => {
    lastFailure = failoverReason(error)
    if (lastFailure !== 'quota') return error
    const detail = error instanceof Error ? error.message : String(error)
    const quotaPeriod = quotaPeriodOf(detail)
    return halt({
      kind: 'quota',
      quotaPeriod,
      message: `${pinnedModel} ${QUOTA_ADVICE[quotaPeriod]}. The error was: ${detail}`,
    })
  }

  async function* watch(stream: AsyncIterable<Chunk>, current: CaseTraffic) {
    let noted = false
    try {
      for await (const chunk of stream) {
        if (!noted && chunk.model) {
          noted = true
          current.modelPerCall.push(bareName(chunk.model))
        }
        yield chunk
      }
    } catch (error) {
      throw failed(error)
    }
  }

  const create = async (params: Params, requestOptions?: OpenAI.RequestOptions) => {
    if (stop) throw new RunStoppedError(stop)
    if (bareName(params.model) !== bareName(pinnedModel)) {
      throw new Error(
        `${pinnedModel} gave no answer (${lastFailure ?? 'timeout or empty reply'}); the backup model ${params.model} was not asked`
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
    try {
      // Never let the client retry on its own: each call here is one request.
      const result = await send(params, { ...requestOptions, maxRetries: 0 })
      if (params.stream) return watch(result as AsyncIterable<Chunk>, current)
      const completion = result as Completion
      if (completion.model) current.modelPerCall.push(bareName(completion.model))
      return completion
    } catch (error) {
      throw failed(error)
    }
  }

  return {
    create,
    startCase: (): CaseTraffic => {
      lastFailure = null
      traffic = { requests: 0, modelPerCall: [], toolArgs: [], toolResults: [] }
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
      ...(hasPassages ? [call('kb', 'query_knowledge_base', { query: evalCase.title, k: 3 })] : []),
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
