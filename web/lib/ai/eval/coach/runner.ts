import { createHash } from 'node:crypto'
import { execSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { buildAgentSystemPrompt } from '@/lib/ai/agent-tools'
import { answerLabel } from './case-selection'
import { computeCoachCodeHash } from './code-version'
import { fixtureToUserContext, fixtureToWorkouts } from './context'
import {
  EmptyReplyError,
  MAX_REQUESTS_PER_CASE,
  createDryRunModel,
  createModelGate,
  endedEmpty,
  type CaseTraffic,
  type RunStop,
} from './model-gate'
import {
  TOOL_CONTEXT_VERSION,
  capturedCoachResponseSchema,
  type CapturedCoachResponse,
  type CoachEvalCase,
  type FailureKind,
  type MockRetrievedPassage,
} from './schema'
import { promptWithoutResearch, withoutResearch } from './without-research'

/** `none`: the coach without its research, to measure what the research adds. */
export type RetrievalMode = 'fixture' | 'live' | 'none'

export interface CacheKeyInput {
  case_id: string
  dataset_hash: string
  context_hash: string
  prompt_hash: string
  tool_context_version: string
  /** Prompt, tools, context format and limits, from the source files themselves. */
  coach_code_hash: string
  retrieval_mode: RetrievalMode
  /** The model asked for; a dry run has a name of its own. */
  model: string
  corpus_hash: string
  /** Which answer to the case; left out for the first, so its key stays as it was. */
  repeat?: number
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

/** Two answers share a key only when the same coach was asked the same thing. */
export function computeCacheKey(input: CacheKeyInput): string {
  return sha256Json({
    case_id: input.case_id,
    dataset_hash: input.dataset_hash,
    context_hash: input.context_hash,
    prompt_hash: input.prompt_hash,
    tool_context_version: input.tool_context_version,
    coach_code_hash: input.coach_code_hash,
    retrieval_mode: input.retrieval_mode,
    model: input.model,
    corpus_hash: input.corpus_hash,
    ...(input.repeat && input.repeat > 1 ? { repeat: input.repeat } : {}),
  })
}

export function computePromptHash(retrievalMode: RetrievalMode = 'fixture'): string {
  if (retrievalMode !== 'none') return sha256Json({ system_prompt: buildAgentSystemPrompt() })
  const prompts = (['plan', 'answer'] as const).map((step) =>
    promptWithoutResearch(buildAgentSystemPrompt({ step }), step)
  )
  return sha256Json({ without_research: prompts })
}

/** Per case in a run, so that a pilot answer keeps its key in the full run. */
export function computeCorpusHash(cases: CoachEvalCase[]): string {
  const passages = cases.flatMap((c) => c.user_context.mock_retrieved_passages ?? [])
  return sha256Json(passages)
}

/** Ends in `-dirty` when tracked files were changed since the commit. */
export function getGitCommitShort(): string {
  const git = (args: string) =>
    execSync(`git ${args}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  try {
    const dirty = git('status --porcelain --untracked-files=no') ? '-dirty' : ''
    return `${git('rev-parse --short HEAD')}${dirty}`
  } catch {
    return 'unknown'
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
  /** Searches that reached the fixture server in the current case. */
  searches: number
  passages: MockRetrievedPassage[]
  returned: MockRetrievedPassage[]
}

/** Starts an in-process loopback `/v1/retrieve` mock server (127.0.0.1:0, zero external network). */
async function startFixtureRagServer(state: LoopbackRagState) {
  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'POST' && req.url === '/v1/retrieve') {
      state.searches += 1
      const raw = await readBody(req)
      let parsed: { topK?: number } = {}
      try {
        parsed = JSON.parse(raw) as { topK?: number }
      } catch {
        // leave empty
      }
      const topK = typeof parsed.topK === 'number' && parsed.topK > 0 ? parsed.topK : 5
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
  const file = resolve(cacheDir, `${key.replace(/^sha256:/, '')}.json`)
  writeFileSync(`${file}.tmp`, JSON.stringify(entry, null, 2) + '\n', 'utf8')
  renameSync(`${file}.tmp`, file)
}

const isDryRun = (entry: CapturedCoachResponse) => entry.model.startsWith('dry-run')

/** Refuses a run that would put answers of two coach versions under one name. */
function refuseOtherVersion(
  cacheDir: string | undefined,
  variant: string,
  coachCodeHash: string,
  retrievalMode: RetrievalMode,
  dryRun: boolean
): void {
  if (!cacheDir || !existsSync(cacheDir)) return
  for (const file of readdirSync(cacheDir).filter((name) => name.endsWith('.json'))) {
    const entry = readCacheEntry(cacheDir, file.slice(0, -'.json'.length))
    if (!entry || isDryRun(entry) !== dryRun) continue
    const sameResearch = (entry.retrieval_mode === 'none') === (retrievalMode === 'none')
    if (entry.variant === variant && !sameResearch) {
      throw new Error(
        `"${variant}" already has answers ${retrievalMode === 'none' ? 'with' : 'without'} research in ${cacheDir}. Use another --variant.`
      )
    }
    const sameCode = entry.coach_code_hash === coachCodeHash
    if (entry.variant === variant && !sameCode) {
      throw new Error(
        `"${variant}" already has answers from other coach code (commit ${entry.git_commit}) in ${cacheDir}. Go back to that commit to resume, or use another --variant.`
      )
    }
    if (entry.variant !== variant && sameCode && sameResearch) {
      throw new Error(
        `"${variant}" would run the same coach code as "${entry.variant}" in ${cacheDir}, so there is nothing to compare. Check out the other version, or use --repeats to measure chance differences.`
      )
    }
  }
}

/** Where a live run keeps its answers when no folder is named; git ignores `out/`. */
export const DEFAULT_CACHE_DIR = 'out/coach-eval-cache'
/** Leaves most of the 500 free requests a day to the app itself. */
export const DEFAULT_MAX_REQUESTS = 200
/**
 * Pause between live cases. The free tier allows 15 requests a minute, which the
 * app may share; a case of 2 or 3 requests every 20 s stays below 10.
 */
export const DEFAULT_LIVE_DELAY_MS = 20_000
/** Failures in a row that end a run: a wrong key or an outage would hit every case. */
const MAX_FAILURES_IN_A_ROW = 3
/** An empty reply is asked once more, in the same run or the next one, and then stands. */
const MAX_ASKS_PER_EMPTY_CASE = 2

export interface RunSummary {
  /** Answers with text. */
  answered: number
  /** Whole replies without text: the coach's own failure. */
  empty: number
  fromCache: number
  /** Not answered: time limit, overload, network and the like. */
  failed: number
  /** Planned answers never asked for because the run stopped. */
  notAsked: number
  requestsSent: number
  model: string
  stopped: RunStop | null
}

export interface RunSuiteOptions {
  cases: CoachEvalCase[]
  datasetHash: string
  runId: string
  variant: string
  retrievalMode: RetrievalMode
  /** Must be explicitly true for live Gemini calls. */
  live: boolean
  /** The real `runAgent` with a stand-in for the model; sends nothing outside this machine. */
  dryRun: boolean
  /** A live run without one uses `DEFAULT_CACHE_DIR`. */
  cacheDir?: string
  /** Pause after each case that was asked (ms); a live run without one uses `DEFAULT_LIVE_DELAY_MS`. */
  delayMs?: number
  /** The only model that may answer; the app's default when left out. */
  modelLabel?: string
  /** Most requests this run may send to the model. */
  maxRequests?: number
  /** How many answers a case gets, by its ID; one when it is not listed. */
  repeats?: ReadonlyMap<string, number>
  toolContextVersion?: string
  coachCodeHash?: string
  gitCommit?: string
  promptHash?: string
  onProgress?: (line: string) => void
  onSummary?: (summary: RunSummary) => void
}

function refuseUnsafeRun(options: RunSuiteOptions): void {
  const { cases, live, dryRun, retrievalMode, maxRequests } = options
  const wantsSource = cases.find((c) =>
    c.deterministic_checks.some((k) => k.kind === 'citation_ids_valid' && k.require_citation)
  )
  if (retrievalMode === 'none' && wantsSource) {
    throw new Error(
      `${wantsSource.id} asks for a citation, which a coach without research can never give. Use the cases in research-cases.json.`
    )
  }
  if (!dryRun && !live) {
    throw new Error(
      'Refusing to run without explicit --live flag (or use --dry-run for zero-Gemini offline execution).'
    )
  }
  if (live && dryRun) throw new Error('Cannot combine --live and --dry-run.')
  if (dryRun && retrievalMode === 'live') {
    throw new Error('A dry run never contacts the live research service; use --retrieval fixture.')
  }
  const isSet = (value: string | undefined) => Boolean(value) && !/^(?:0|false)$/i.test(value!)
  if (live && (isSet(process.env.CI) || isSet(process.env.GITHUB_ACTIONS))) {
    throw new Error('Refusing --live in CI: live runs spend Gemini quota and are started by hand.')
  }
  if (live && !process.env.GOOGLE_AI_STUDIO_API_KEY && !process.env.OPENAI_API_KEY) {
    throw new Error('GOOGLE_AI_STUDIO_API_KEY (or OPENAI_API_KEY) is required for --live runs.')
  }
  if (
    maxRequests !== undefined &&
    !(Number.isInteger(maxRequests) && maxRequests >= MAX_REQUESTS_PER_CASE)
  ) {
    throw new Error(`The request cap must be a whole number of at least ${MAX_REQUESTS_PER_CASE}.`)
  }
}

/** The coach does not search without a query. */
function isSearch({ name, arguments: args }: CapturedCoachResponse['tool_args'][number]): boolean {
  const query = (args as { query?: unknown } | null)?.query
  return name === 'query_knowledge_base' && typeof query === 'string' && query.trim() !== ''
}

class SearchedElsewhereError extends Error {
  constructor() {
    super(
      'The coach searched the research, but the fixture server was not asked: the passages came from elsewhere or the search never arrived.'
    )
  }
}

/** The app throws its own error when no backup model is left to ask. */
const isEmptyReply = (err: unknown) =>
  err instanceof EmptyReplyError || (err instanceof Error && err.name === 'EmptyAgentResponseError')

/** From what the requests and the turn's clock recorded, not from an error's wording. */
function failureKind(err: unknown, { last }: CaseTraffic): FailureKind {
  if (err instanceof SearchedElsewhereError) return 'run_setup'
  // The app's two clocks: one for the turn, one for each attempt of a model.
  if (err instanceof Error && /^(?:CoachTurn|Attempt)TimeoutError$/.test(err.name)) return 'timeout'
  if (!last || last.result === 'pending' || last.result === 'complete') return 'other'
  return last.result
}

/** Sets variables for the run and returns what puts the old values back. */
function withEnv(values: Record<string, string | undefined>): () => void {
  const previous = Object.keys(values).map((name) => [name, process.env[name]] as const)
  const apply = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  for (const [name, value] of Object.entries(values)) if (value !== undefined) apply(name, value)
  return () => previous.forEach(([name, value]) => apply(name, value))
}

/**
 * Runs the cases one after another through the real `runAgent`, inside the same
 * time limits as the chat route (`startCoachTurn`). One model answers every case;
 * a backup model is never asked. The run ends early at the first quota error, at
 * the request cap or after three failures in a row, and then returns what it has.
 * Answers in the cache folder are not asked for again, so the same command resumes.
 * A reply without text is an answer too: it is asked once more and then stands.
 * With `repeats`, every case is asked once before any is asked again, so a run
 * that stops early holds as many first answers as it can.
 */
export async function runCoachEvalSuite(
  options: RunSuiteOptions
): Promise<CapturedCoachResponse[]> {
  refuseUnsafeRun(options)
  const {
    cases,
    datasetHash,
    runId,
    variant,
    retrievalMode,
    live,
    dryRun,
    delayMs = live ? DEFAULT_LIVE_DELAY_MS : 0,
    modelLabel,
    maxRequests = live ? DEFAULT_MAX_REQUESTS : Infinity,
    toolContextVersion = TOOL_CONTEXT_VERSION,
    coachCodeHash = computeCoachCodeHash(),
    gitCommit = getGitCommitShort(),
    promptHash = computePromptHash(retrievalMode),
    repeats = new Map<string, number>(),
    onProgress,
    onSummary,
  } = options
  const cacheDir =
    options.cacheDir ?? (live ? resolve(process.cwd(), DEFAULT_CACHE_DIR) : undefined)
  refuseOtherVersion(cacheDir, variant, coachCodeHash, retrievalMode, dryRun)

  const ragState: LoopbackRagState = { searches: 0, passages: [], returned: [] }
  // Without research the server has nothing to give, should the coach search all the same.
  const ragServer = retrievalMode === 'live' ? null : await startFixtureRagServer(ragState)
  const restoreEnv = withEnv({
    RAG_SERVICE_URL: ragServer?.url,
    // A coach that can also search inside the app must ask the fixture server too.
    RESEARCH_BACKEND: ragServer ? 'service' : undefined,
    AI_CHAT_MODEL: modelLabel,
    // The client refuses to start without a key; a dry run never uses it.
    OPENAI_API_KEY: dryRun ? 'dry-run-local-only' : undefined,
  })
  let restoreClient = () => {}

  try {
    // Imported here because these modules read the model setting when they load.
    const { AI_CHAT_MODELS, failoverReason } = await import('@/lib/ai/model')
    const { openai } = await import('@/lib/ai/openai-compatible-client')
    const { runAgent } = await import('@/lib/ai/agent')
    const { startCoachTurn } = await import('@/lib/ai/coach-turn')

    const pinnedModel = AI_CHAT_MODELS[0]
    if (modelLabel && pinnedModel !== modelLabel.trim().replace(/^models\//, '')) {
      throw new Error(
        `Cannot pin ${modelLabel}: the app would use ${pinnedModel}. Use a current model name, in a new process.`
      )
    }

    let currentCase = cases[0]
    const completions = openai.chat.completions
    const realCreate = completions.create
    const gate = createModelGate({
      send: dryRun
        ? createDryRunModel(() => currentCase)
        : (params, requestOptions) => realCreate.call(completions, params, requestOptions),
      pinnedModel,
      maxRequests,
      failoverReason,
      checkPrompt: live,
    })
    const create: typeof gate.create =
      retrievalMode === 'none'
        ? (params, requestOptions) => gate.create(withoutResearch(params), requestOptions)
        : gate.create
    completions.create = create as unknown as typeof realCreate
    restoreClient = () => {
      completions.create = realCreate
    }

    const model = dryRun ? `dry-run:${pinnedModel}` : pinnedModel
    const outputs: CapturedCoachResponse[] = []
    let failuresInARow = 0

    const timesOf = (id: string) => repeats.get(id) ?? 1
    const rounds = Math.max(1, ...cases.map((c) => timesOf(c.id)))
    const plan = Array.from({ length: rounds }, (_, i) => i + 1).flatMap((repeat) =>
      cases.filter((c) => repeat <= timesOf(c.id)).map((evalCase) => ({ evalCase, repeat }))
    )

    for (const [idx, { evalCase, repeat }] of plan.entries()) {
      const place = `[${idx + 1}/${plan.length}] ${answerLabel({ case_id: evalCase.id, repeat })}`
      const planned = timesOf(evalCase.id)
      /** What belongs to this run, also for an answer that an earlier one kept. */
      const asOfThisRun = (row: CapturedCoachResponse): CapturedCoachResponse => ({
        ...row,
        run_id: runId,
        variant,
        ...(planned > 1 ? { repeat, repeats_planned: planned } : {}),
      })
      // The service's own corpus can change at any time, so nothing here describes it.
      const corpusHash = retrievalMode === 'live' ? 'live-unpinned' : computeCorpusHash([evalCase])
      const cacheKey = computeCacheKey({
        case_id: evalCase.id,
        dataset_hash: datasetHash,
        context_hash: computeContextHash(evalCase),
        prompt_hash: promptHash,
        tool_context_version: toolContextVersion,
        coach_code_hash: coachCodeHash,
        retrieval_mode: retrievalMode,
        model,
        corpus_hash: corpusHash,
        repeat,
      })

      const cached = readCacheEntry(cacheDir, cacheKey)
      let emptyBefore = cached?.empty_reply ? cached : null
      if (cached && (!emptyBefore || cached.empty_reply!.times >= MAX_ASKS_PER_EMPTY_CASE)) {
        outputs.push({ ...asOfThisRun(cached), cache_hit: true })
        continue
      }

      const askOnce = async (): Promise<CapturedCoachResponse | null> => {
        currentCase = evalCase
        ragState.passages =
          retrievalMode === 'none' ? [] : (evalCase.user_context.mock_retrieved_passages ?? [])
        ragState.returned = []
        ragState.searches = 0
        const traffic = gate.startCase()
        const startedAt = Date.now()
        const describe = () => ({
          case_id: evalCase.id,
          run_id: runId,
          variant,
          model: traffic.modelPerCall.at(-1) ?? model,
          model_per_call: traffic.modelPerCall,
          requests_sent: traffic.requests + (emptyBefore?.requests_sent ?? 0),
          ...(repeat > 1 ? { repeat } : {}),
          model_calls: [
            ...(emptyBefore?.model_calls ?? []),
            ...traffic.calls.map((call) => ({
              step: call.streamed ? ('answer' as const) : ('plan' as const),
              result: call.result,
              prompt_tokens: call.promptTokens,
              completion_tokens: call.completionTokens,
              finish_reason: call.finishReason,
              has_text: call.hasText,
              tool_calls: call.toolCalls,
            })),
          ],
          finish_reason: traffic.last?.finishReason ?? null,
          git_commit: gitCommit,
          dataset_hash: datasetHash,
          prompt_hash: promptHash,
          corpus_hash: corpusHash,
          tool_context_version: toolContextVersion,
          coach_code_hash: coachCodeHash,
          retrieval_mode: retrievalMode,
          captured_at: new Date().toISOString(),
          tool_args: traffic.toolArgs,
          tool_results: traffic.toolResults,
          latency_ms: Date.now() - startedAt,
          cache_hit: false,
          retrieved_passages: ragState.returned.map((p) => ({
            id: p.id,
            title: p.title,
            source: p.source,
            snippet: p.snippet,
            content: p.content,
            score: p.score ?? null,
          })),
        })
        const searchedElsewhere = () =>
          ragServer !== null && ragState.searches === 0 && traffic.toolArgs.some(isSearch)

        const turn = startCoachTurn(new AbortController().signal)
        try {
          const result = await turn.run(
            runAgent({
              message: evalCase.prompt,
              userContext: fixtureToUserContext(evalCase.user_context),
              readWorkouts: async () => fixtureToWorkouts(evalCase.user_context),
              conversationHistory: evalCase.conversation_history ?? [],
              onToken: () => turn.firstWord(),
              signal: turn.signal,
              firstWordBy: turn.firstWordBy,
            })
          )
          if (searchedElsewhere()) throw new SearchedElsewhereError()
          return {
            ...describe(),
            response_text: result.answer,
            mode: result.mode,
            tools_used: result.toolsUsed,
            citations: result.citations.map((c) => ({
              id: c.id ?? null,
              title: c.title,
              source: c.source,
              snippet: c.snippet,
              score: c.score ?? null,
              ...(c.number && { number: c.number }),
            })),
            research_unavailable: result.researchUnavailable,
            error: null,
            ...(emptyBefore ? { earlier_empty_replies: 1 } : {}),
          }
        } catch (thrown) {
          // Cut off by the stop, not answered badly: leave it for the next run.
          if (gate.stop) return null
          const empty = isEmptyReply(thrown) && endedEmpty(traffic)
          const err = empty && searchedElsewhere() ? new SearchedElsewhereError() : thrown
          const row = { ...describe(), response_text: '', mode: 'direct' as const, citations: [] }
          if (empty && err === thrown) {
            return {
              ...row,
              tools_used: traffic.toolArgs.map((call) => call.name),
              error: null,
              empty_reply: {
                times: (emptyBefore?.empty_reply?.times ?? 0) + 1,
                finish_reason: traffic.last?.finishReason ?? null,
                tool_calls: traffic.last?.toolCalls ?? [],
              },
            }
          }
          return {
            ...row,
            tools_used: [],
            retrieved_passages: [],
            error: err instanceof Error ? err.message || err.name : String(err),
            failure_kind: failureKind(err, traffic),
          }
        } finally {
          turn.end()
        }
      }

      let row: CapturedCoachResponse | null = null
      for (;;) {
        if (!gate.stop && !gate.roomForCase()) {
          gate.stopRun({
            kind: 'request_cap',
            message: `${gate.sent} of at most ${maxRequests} requests are used, too few are left for another case`,
          })
        }
        // Later cases may still be in the cache, so a stopped run goes on reading it.
        if (gate.stop) break
        row = await askOnce()
        if (!row?.empty_reply) break
        emptyBefore = row
        writeCacheEntry(cacheDir, cacheKey, row)
        onProgress?.(
          `${place}: empty reply ${row.empty_reply.times} of at most ${MAX_ASKS_PER_EMPTY_CASE} (${gate.sent} requests so far)`
        )
        if (row.empty_reply.times >= MAX_ASKS_PER_EMPTY_CASE) break
        if (live && delayMs > 0) await sleep(delayMs)
      }

      if (row?.error) {
        onProgress?.(`${place}: failed (${row.failure_kind}), ${row.error}`)
        failuresInARow += 1
        if (failuresInARow >= MAX_FAILURES_IN_A_ROW) {
          gate.stopRun({
            kind: 'repeated_failures',
            message: `${failuresInARow} cases in a row failed, the last with: ${row.error}`,
          })
        }
      } else if (row) {
        failuresInARow = 0
        // An answer without research because the service slept is asked for again.
        if (!row.empty_reply && !row.research_unavailable) writeCacheEntry(cacheDir, cacheKey, row)
        if (!row.empty_reply) onProgress?.(`${place}: answered (${gate.sent} requests so far)`)
      }
      // A repeat that was not sent, or failed, leaves the empty reply as the answer.
      const kept = row && !row.error ? row : (emptyBefore ?? row)
      if (kept) outputs.push(asOfThisRun(kept))
      if (!row) continue

      if (live && !gate.stop && delayMs > 0 && idx < plan.length - 1) await sleep(delayMs)
    }

    const failed = outputs.filter((r) => r.error).length
    const empty = outputs.filter((r) => r.empty_reply).length
    onSummary?.({
      answered: outputs.length - failed - empty,
      empty,
      fromCache: outputs.filter((r) => r.cache_hit).length,
      failed,
      notAsked: plan.length - outputs.length,
      requestsSent: gate.sent,
      model,
      stopped: gate.stop,
    })
    return outputs
  } finally {
    restoreClient()
    restoreEnv()
    await ragServer?.close()
  }
}
