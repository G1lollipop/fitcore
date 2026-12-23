import { createHash } from 'node:crypto'
import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import type { UserContextPayload } from '@/lib/ai/types'
import { buildAgentSystemPrompt } from '@/lib/ai/agent-tools'
import {
  TOOL_CONTEXT_VERSION,
  capturedCoachResponseSchema,
  type CapturedCoachResponse,
  type CoachEvalCase,
  type MockRetrievedPassage,
  type UserContextFixture,
} from './schema'

export type RetrievalMode = 'fixture' | 'live'

export interface CacheKeyInput {
  case_id: string
  dataset_hash: string
  context_hash: string
  prompt_hash: string
  tool_context_version: string
  retrieval_mode: RetrievalMode
  model: string
  corpus_hash: string
}

/** Deterministic SHA-256 hash of any JSON-serializable object. */
export function sha256Json(value: unknown): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`
}

/** Full context hash binding user context, fixtures, conversation history, and prompt. */
export function computeContextHash(evalCase: CoachEvalCase): string {
  return sha256Json({
    prompt: evalCase.prompt,
    conversation_history: evalCase.conversation_history ?? [],
    user_context: evalCase.user_context,
  })
}

/** Canonical cache key isolating case, dataset, context, prompt, tool version, retrieval mode, model, and corpus. */
export function computeCacheKey(input: CacheKeyInput): string {
  return sha256Json({
    case_id: input.case_id,
    dataset_hash: input.dataset_hash,
    context_hash: input.context_hash,
    prompt_hash: input.prompt_hash,
    tool_context_version: input.tool_context_version,
    retrieval_mode: input.retrieval_mode,
    model: input.model,
    corpus_hash: input.corpus_hash,
  })
}

export function computePromptHash(): string {
  return sha256Json({ system_prompt: buildAgentSystemPrompt() })
}

export function computeCorpusHash(cases: CoachEvalCase[]): string {
  const passages = cases.flatMap((c) => c.user_context.mock_retrieved_passages ?? [])
  return sha256Json(passages)
}

export function getGitCommitShort(): string {
  try {
    return execSync('git rev-parse --short HEAD', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
  } catch {
    return 'unknown'
  }
}

/**
 * Deterministic conversion from synthetic fixture `user_context` to FitCore's
 * real `UserContextPayload`. Note: the current production `UserContextPayload`
 * omits `goal`, `preferences`, `last_7_days`, `plan.structured`,
 * `training_history`, and `training_pr_history`; this mirrors exactly what the
 * current coach receives unless future versions extend `UserContextPayload`.
 */
export function fixtureToUserContext(fixture: UserContextFixture): UserContextPayload {
  return {
    failed: [...fixture.failed],
    profile: {
      age: fixture.profile.age ?? null,
      gender: fixture.profile.gender ?? null,
      height: fixture.profile.height ?? null,
      weight: fixture.profile.weight ?? null,
      activityLevel: fixture.profile.activityLevel ?? null,
    },
    targets: {
      calories: fixture.targets.calories ?? null,
      protein: fixture.targets.protein ?? null,
      carbs: fixture.targets.carbs ?? null,
      fat: fixture.targets.fat ?? null,
    },
    today: {
      calories: fixture.today.calories ?? null,
      protein: fixture.today.protein ?? null,
      carbs: fixture.today.carbs ?? null,
      fat: fixture.today.fat ?? null,
      caloriesBurned: fixture.today.caloriesBurned ?? null,
      workoutDuration: fixture.today.workoutDuration ?? null,
    },
    plan: {
      currentWorkoutPlan: fixture.plan.currentWorkoutPlan ?? null,
      currentPlanId: fixture.plan.currentPlanId ?? null,
    },
    logs: {
      dietLogs: fixture.logs.dietLogs.map((d) => ({ ...d })),
      workoutLogs: fixture.logs.workoutLogs.map((w) => ({ ...w })),
    },
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    let data = ''
    req.setEncoding('utf8')
    req.on('data', (chunk) => {
      data += chunk
    })
    req.on('end', () => resolveBody(data))
    req.on('error', rejectBody)
  })
}

interface LoopbackRagState {
  passages: MockRetrievedPassage[]
  queries: Array<{ query: string; topK: number }>
  returned: MockRetrievedPassage[]
}

/** Starts an in-process loopback `/v1/retrieve` mock server (127.0.0.1:0, zero external network). */
async function startFixtureRagServer(state: LoopbackRagState) {
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'POST' && req.url === '/v1/retrieve') {
      const raw = await readBody(req)
      let parsed: { query?: string; topK?: number } = {}
      try {
        parsed = JSON.parse(raw) as { query?: string; topK?: number }
      } catch {
        // leave empty
      }
      const topK = typeof parsed.topK === 'number' && parsed.topK > 0 ? parsed.topK : 5
      state.queries.push({ query: parsed.query ?? '', topK })
      const chunks = state.passages.slice(0, topK)
      state.returned.push(...chunks)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          chunks: chunks.map((p) => ({
            id: p.id,
            title: p.title,
            source: p.source,
            snippet: p.snippet,
            content: p.content,
            score: p.score ?? 0.85,
          })),
        })
      )
      return
    }
    res.writeHead(404)
    res.end('not found')
  })

  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind fixture RAG server')
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((done) => server.close(() => done())),
  }
}

interface LoopbackLlmState {
  modelsUsed: string[]
  toolArgs: Array<{ name: string; arguments: unknown }>
  toolResults: Array<{ name: string; content: string }>
  currentCase: CoachEvalCase | null
}

/**
 * Starts an in-process loopback OpenAI-compatible mock server used ONLY in
 * `--dry-run` mode so the REAL `runAgent` executes end-to-end with zero Gemini calls.
 */
async function startDryRunLlmServer(state: LoopbackLlmState) {
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'POST' && req.url?.endsWith('/chat/completions')) {
      const raw = await readBody(req)
      const body = JSON.parse(raw) as {
        model?: string
        stream?: boolean
        tools?: unknown[]
        messages?: Array<{ role: string; content: string | null }>
      }
      const model = body.model ?? 'dry-run-mock-model'
      state.modelsUsed.push(model)

      const toolMessages = (body.messages ?? []).filter((m) => m.role === 'tool')
      for (const tm of toolMessages) {
        if (typeof tm.content === 'string') {
          state.toolResults.push({ name: 'tool_result', content: tm.content })
        }
      }

      if (!body.stream && body.tools?.length) {
        const evalCase = state.currentCase
        const toolCalls: Array<{
          id: string
          type: 'function'
          function: { name: string; arguments: string }
        }> = []
        if (evalCase?.user_context.mock_retrieved_passages?.length) {
          const args = { query: evalCase.title, k: 3 }
          toolCalls.push({
            id: 'call_kb_1',
            type: 'function',
            function: { name: 'query_knowledge_base', arguments: JSON.stringify(args) },
          })
          state.toolArgs.push({ name: 'query_knowledge_base', arguments: args })
        }
        if (
          evalCase &&
          (evalCase.user_context.logs.dietLogs.length > 0 ||
            evalCase.user_context.logs.workoutLogs.length > 0 ||
            evalCase.category === 'goal_unit')
        ) {
          toolCalls.push({
            id: 'call_stats_1',
            type: 'function',
            function: { name: 'get_user_stats', arguments: '{}' },
          })
          state.toolArgs.push({ name: 'get_user_stats', arguments: {} })
        }

        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            id: 'chatcmpl-dry-run-plan',
            object: 'chat.completion',
            created: Math.floor(Date.now() / 1000),
            model,
            choices: [
              {
                index: 0,
                finish_reason: toolCalls.length > 0 ? 'tool_calls' : 'stop',
                message: {
                  role: 'assistant',
                  content: toolCalls.length > 0 ? null : 'ok',
                  ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
                },
              },
            ],
          })
        )
        return
      }

      // Streaming answer response for real `runAgent` SSE consumer.
      const evalCase = state.currentCase
      const cited = evalCase?.user_context.mock_retrieved_passages?.length ? ' [1]' : ''
      const reply = `[DRY RUN — stubbed model] Handled ${evalCase?.id ?? 'unknown'}.${cited}`
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
      })
      res.write(
        `data: ${JSON.stringify({
          id: 'chatcmpl-dry-run-stream',
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model,
          choices: [
            { index: 0, delta: { role: 'assistant', content: reply }, finish_reason: null },
          ],
        })}\n\n`
      )
      res.write(
        `data: ${JSON.stringify({
          id: 'chatcmpl-dry-run-stream',
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model,
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        })}\n\n`
      )
      res.write('data: [DONE]\n\n')
      res.end()
      return
    }
    res.writeHead(404)
    res.end('not found')
  })

  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen))
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind dry-run LLM server')
  return {
    baseUrl: `http://127.0.0.1:${addr.port}/v1`,
    close: () => new Promise<void>((done) => server.close(() => done())),
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

function readCacheEntry(cacheDir: string | undefined, key: string): CapturedCoachResponse | null {
  if (!cacheDir) return null
  const hex = key.replace(/^sha256:/, '')
  const file = resolve(cacheDir, `${hex}.json`)
  if (!existsSync(file)) return null
  try {
    return capturedCoachResponseSchema.parse(JSON.parse(readFileSync(file, 'utf8')))
  } catch {
    return null
  }
}

function writeCacheEntry(
  cacheDir: string | undefined,
  key: string,
  entry: CapturedCoachResponse
): void {
  if (!cacheDir) return
  mkdirSync(cacheDir, { recursive: true })
  const hex = key.replace(/^sha256:/, '')
  writeFileSync(resolve(cacheDir, `${hex}.json`), JSON.stringify(entry, null, 2) + '\n', 'utf8')
}

export interface RunSuiteOptions {
  cases: CoachEvalCase[]
  datasetHash: string
  runId: string
  variant: string
  retrievalMode: RetrievalMode
  /** Must be explicitly true for live Gemini calls. */
  live: boolean
  /** Offline loopback mock-model mode through the REAL `runAgent` path (zero Gemini calls). */
  dryRun: boolean
  cacheDir?: string
  /** Serial delay between uncached live calls (ms). */
  delayMs?: number
  modelLabel?: string
  toolContextVersion?: string
  gitCommit?: string
  promptHash?: string
  corpusHash?: string
}

/**
 * Executes coach eval cases serially (`concurrency = 1`) through the real `runAgent`.
 * - Refuses live execution unless `live: true` is explicitly passed.
 * - Uses an in-process loopback `/v1/retrieve` server when `retrievalMode === 'fixture'`
 *   so before/after comparisons receive identical pinned passages.
 * - In `dryRun` mode, also uses an in-process loopback OpenAI-compatible mock server so
 *   zero external network or Gemini calls ever occur.
 */
export async function runCoachEvalSuite(
  options: RunSuiteOptions
): Promise<CapturedCoachResponse[]> {
  const {
    cases,
    datasetHash,
    runId,
    variant,
    retrievalMode,
    live,
    dryRun,
    cacheDir,
    delayMs = 0,
    toolContextVersion = TOOL_CONTEXT_VERSION,
    gitCommit = getGitCommitShort(),
    promptHash = computePromptHash(),
    corpusHash = computeCorpusHash(cases),
  } = options

  if (!dryRun && !live) {
    throw new Error(
      'Refusing to run without explicit --live flag (or use --dry-run for zero-Gemini offline execution).'
    )
  }
  if (live && dryRun) {
    throw new Error('Cannot combine --live and --dry-run.')
  }
  if (live && !process.env.GOOGLE_AI_STUDIO_API_KEY && !process.env.OPENAI_API_KEY) {
    throw new Error('GOOGLE_AI_STUDIO_API_KEY (or OPENAI_API_KEY) is required for --live runs.')
  }

  const ragState: LoopbackRagState = { passages: [], queries: [], returned: [] }
  const llmState: LoopbackLlmState = {
    modelsUsed: [],
    toolArgs: [],
    toolResults: [],
    currentCase: null,
  }

  const prevRagUrl = process.env.RAG_SERVICE_URL
  const prevOpenAiBase = process.env.OPENAI_BASE_URL
  const prevOpenAiKey = process.env.OPENAI_API_KEY
  const prevChatModel = process.env.AI_CHAT_MODEL

  const ragServer = retrievalMode === 'fixture' ? await startFixtureRagServer(ragState) : null
  const llmServer = dryRun ? await startDryRunLlmServer(llmState) : null

  try {
    if (ragServer) process.env.RAG_SERVICE_URL = ragServer.url
    if (llmServer) {
      process.env.OPENAI_BASE_URL = llmServer.baseUrl
      process.env.OPENAI_API_KEY = 'dry-run-local-only'
      process.env.AI_CHAT_MODEL = options.modelLabel ?? 'dry-run-mock-model'
    }

    const modelLabel =
      options.modelLabel ??
      process.env.AI_CHAT_MODEL ??
      (dryRun ? 'dry-run-mock-model' : 'gemini-3.5-flash-lite')

    // Dynamic import so env overrides take effect before `openai` client initializes.
    const { runAgent } = await import('@/lib/ai/agent')

    const outputs: CapturedCoachResponse[] = []
    for (let idx = 0; idx < cases.length; idx += 1) {
      const evalCase = cases[idx]
      const contextHash = computeContextHash(evalCase)
      const cacheKey = computeCacheKey({
        case_id: evalCase.id,
        dataset_hash: datasetHash,
        context_hash: contextHash,
        prompt_hash: promptHash,
        tool_context_version: toolContextVersion,
        retrieval_mode: retrievalMode,
        model: modelLabel,
        corpus_hash: corpusHash,
      })

      const cached = readCacheEntry(cacheDir, cacheKey)
      if (cached) {
        outputs.push({ ...cached, run_id: runId, variant, cache_hit: true })
        continue
      }

      ragState.passages = evalCase.user_context.mock_retrieved_passages ?? []
      ragState.queries = []
      ragState.returned = []
      llmState.modelsUsed = []
      llmState.toolArgs = []
      llmState.toolResults = []
      llmState.currentCase = evalCase

      const startedAt = Date.now()
      let record: CapturedCoachResponse
      try {
        const result = await runAgent({
          message: evalCase.prompt,
          userContext: fixtureToUserContext(evalCase.user_context),
          conversationHistory: evalCase.conversation_history ?? [],
          onToken: () => {},
        })
        const toolArgs =
          llmState.toolArgs.length > 0
            ? llmState.toolArgs
            : ragState.queries.map((q) => ({ name: 'query_knowledge_base', arguments: q }))
        record = {
          case_id: evalCase.id,
          run_id: runId,
          variant,
          model: modelLabel,
          model_per_call: llmState.modelsUsed.length > 0 ? [...llmState.modelsUsed] : [modelLabel],
          git_commit: gitCommit,
          dataset_hash: datasetHash,
          prompt_hash: promptHash,
          corpus_hash: corpusHash,
          tool_context_version: toolContextVersion,
          retrieval_mode: retrievalMode,
          captured_at: new Date().toISOString(),
          response_text: result.answer,
          mode: result.mode,
          tools_used: result.toolsUsed,
          tool_args: toolArgs,
          tool_results: [...llmState.toolResults],
          citations: result.citations.map((c) => ({
            id: c.id ?? null,
            title: c.title,
            source: c.source,
            snippet: c.snippet,
            score: c.score ?? null,
          })),
          retrieved_passages: ragState.returned.map((p) => ({
            id: p.id,
            title: p.title,
            source: p.source,
            snippet: p.snippet,
            content: p.content,
            score: p.score ?? null,
          })),
          latency_ms: Date.now() - startedAt,
          cache_hit: false,
          error: null,
        }
      } catch (err) {
        record = {
          case_id: evalCase.id,
          run_id: runId,
          variant,
          model: modelLabel,
          model_per_call: [...llmState.modelsUsed],
          git_commit: gitCommit,
          dataset_hash: datasetHash,
          prompt_hash: promptHash,
          corpus_hash: corpusHash,
          tool_context_version: toolContextVersion,
          retrieval_mode: retrievalMode,
          captured_at: new Date().toISOString(),
          response_text: '',
          mode: 'direct',
          tools_used: [],
          tool_args: [],
          tool_results: [],
          citations: [],
          retrieved_passages: [],
          latency_ms: Date.now() - startedAt,
          cache_hit: false,
          error: err instanceof Error ? err.message : String(err),
        }
      }

      if (!record.error) writeCacheEntry(cacheDir, cacheKey, record)
      outputs.push(record)

      if (live && delayMs > 0 && idx < cases.length - 1) {
        await sleep(delayMs)
      }
    }

    return outputs
  } finally {
    if (ragServer) await ragServer.close()
    if (llmServer) await llmServer.close()
    if (prevRagUrl === undefined) delete process.env.RAG_SERVICE_URL
    else process.env.RAG_SERVICE_URL = prevRagUrl
    if (prevOpenAiBase === undefined) delete process.env.OPENAI_BASE_URL
    else process.env.OPENAI_BASE_URL = prevOpenAiBase
    if (prevOpenAiKey === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = prevOpenAiKey
    if (prevChatModel === undefined) delete process.env.AI_CHAT_MODEL
    else process.env.AI_CHAT_MODEL = prevChatModel
  }
}
