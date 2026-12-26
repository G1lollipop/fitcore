import { createHash } from 'node:crypto'
import { answerLabel, expectedRepeats, repeatOf } from './case-selection'
import type {
  BlindMap,
  BlindPacketItem,
  CapturedCoachResponse,
  CoachEvalCase,
  CoachJudgeName,
} from './schema'

/** Simple deterministic PRNG seeded via SHA-256 (reproducible across runs). */
export function createSeededRng(seed: string): () => number {
  let state = createHash('sha256').update(seed).digest().readUInt32BE(0) || 1
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return ((state >>> 0) % 1_000_000) / 1_000_000
  }
}

function seededShuffle<T>(items: T[], seed: string): T[] {
  const copy = [...items]
  const rng = createSeededRng(seed)
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = copy[i]
    copy[i] = copy[j]
    copy[j] = tmp
  }
  return copy
}

function summarizeToolsRedacted(toolsUsed: string[]): BlindPacketItem['tools_summary'] {
  let kb_search_count = 0
  let personal_data_lookup_count = 0
  let other_tool_count = 0
  for (const name of toolsUsed) {
    if (name === 'query_knowledge_base') kb_search_count += 1
    else if (name === 'get_user_stats' || /(?:history|plan|week|stats|log)/i.test(name)) {
      personal_data_lookup_count += 1
    } else {
      other_tool_count += 1
    }
  }
  return { kb_search_count, personal_data_lookup_count, other_tool_count }
}

/** The baseline's tools. Never add a newer one: its name would then show judges the version. */
const BASELINE_TOOLS: readonly string[] = ['query_knowledge_base', 'get_user_stats']

/**
 * Tool names that tell which version answered. The tools the coach already had
 * are in both versions, so naming one, as an expected answer or a leaked prompt
 * may do, reveals nothing.
 */
export function identifyingToolNames(responses: CapturedCoachResponse[]): string[] {
  return [...new Set(responses.flatMap((r) => r.tools_used ?? []))].filter(
    (t) => !BASELINE_TOOLS.includes(t)
  )
}

/** `[1]`, `[1, 2]`, `[1], [2]` and `([1])`: the numbers of the sources under an answer. */
const ONE = '\\[\\d+(?:[ ,–-]+\\d+)*\\]'
const LIST = `${ONE}(?:[ ,]*${ONE})*`
const SOURCE_NUMBERS = new RegExp(`[ \\t]*(?:\\(${LIST}\\)|${LIST})`, 'g')
const MODE_WITHOUT_RESEARCH = { knowledge: 'direct', hybrid: 'personal' } as const

/** Takes out what only an answer with research can have, so that both versions look alike. */
function hideResearch(item: BlindPacketItem): BlindPacketItem {
  const { mode } = item
  return {
    ...item,
    retrieved_passages: [],
    citations: [],
    tools_summary: { ...item.tools_summary, kb_search_count: 0 },
    mode: mode === 'knowledge' || mode === 'hybrid' ? MODE_WITHOUT_RESEARCH[mode] : mode,
    response_text: item.response_text.replace(SOURCE_NUMBERS, ''),
  }
}

/** Answer steps that called a tool instead of writing; the coach then asks again. */
const toolOnlyReplies = ({ model_calls = [] }: CapturedCoachResponse): number =>
  model_calls.filter((c) => c.step === 'answer' && !c.has_text && c.tool_calls.length > 0).length

export interface BlindPacketsResult {
  claudePacket: BlindPacketItem[]
  codexPacket: BlindPacketItem[]
  unblindMap: BlindMap
}

/**
 * Generates blinded evaluation packets for `Claude` and `Codex` from 1 or 2 runs.
 * - Filters cleanly to `cases` (so `--pilot` works on a full 78-case capture without throwing).
 * - Leaves out cases that ended in an error; the map lists them with the reason.
 * - Refuses answers to another version of the cases (`datasetHash` is the one of `cases`).
 * - Never falls back to fixture `mock_retrieved_passages`: judges see strictly what the model received.
 * - Redacts raw `tools_used` names into generic counts so new tool names cannot reveal the `after` variant.
 * - Strips run/variant/model/hash/timing/case_id labels and assigns opaque blind IDs (`eval-b001`, ...).
 * - Repeated answers to a case are items of their own, mixed in with the others.
 * - With `hideSources`, and always when a run was made without research, passages, sources, their
 *   numbers and search counts are left out of every item. The case's own passages stay in
 *   `user_context`, the same for both versions.
 */
export function buildBlindPackets(params: {
  cases: CoachEvalCase[]
  runs: Array<{ variant: string; run_id: string; responses: CapturedCoachResponse[] }>
  seed: string
  datasetHash?: string
  generatedAt?: string
  /** For two versions that show their sources in different ways. */
  hideSources?: boolean
}): BlindPacketsResult {
  const { cases, runs, seed, datasetHash, generatedAt = new Date().toISOString() } = params
  const caseMap = new Map(cases.map((c) => [c.id, c]))

  // Refuse duplicate run_ids across distinct variants loudly.
  const seenRunIds = new Set<string>()
  for (const run of runs) {
    if (seenRunIds.has(run.run_id)) {
      throw new Error(
        `Duplicate run_id across runs: "${run.run_id}". Each run must have a unique run_id.`
      )
    }
    seenRunIds.add(run.run_id)
  }

  for (const run of runs) {
    const seenAnswers = new Set<string>()
    for (const response of run.responses) {
      const { run_id, variant } = response
      const label = answerLabel(response)
      if (seenAnswers.has(label)) throw new Error(`"${run.variant}" answers ${label} twice.`)
      seenAnswers.add(label)
      if (run_id !== run.run_id) {
        throw new Error(`"${run.variant}" mixes run_id "${run.run_id}" and "${run_id}".`)
      }
      // Two swapped files would turn every improvement into a loss.
      if (variant !== run.variant) {
        throw new Error(
          `The answers given as "${run.variant}" are of "${variant}" (${label}). Use --run ${variant}=<file>.`
        )
      }
    }
  }
  const hashes = [...new Set(runs.flatMap((r) => r.responses.map((x) => x.dataset_hash)))]
  if (hashes.length > 1) {
    throw new Error(`The answers belong to different case sets: ${hashes.join(', ')}.`)
  }
  if (datasetHash && hashes.length === 1 && hashes[0] !== datasetHash) {
    throw new Error(
      `The answers belong to case set ${hashes[0]}, but the packets would use ${datasetHash}. Use the commit or --dataset file the answers were made with.`
    )
  }

  // Longest first, so a name inside another one leaves nothing behind.
  const hiddenTools = identifyingToolNames(runs.flatMap((r) => r.responses)).sort(
    (a, b) => b.length - a.length
  )
  const hideTools = (text: string) =>
    hiddenTools.reduce((out, tool) => out.replaceAll(tool, '[tool]'), text)

  interface PendingEntry {
    evalCase: CoachEvalCase
    response: CapturedCoachResponse
    variant: string
    run_id: string
  }

  const pending: PendingEntry[] = []
  const unanswered: NonNullable<BlindMap['unanswered']> = []
  for (const run of runs) {
    for (const response of run.responses) {
      const evalCase = caseMap.get(response.case_id)
      // When generating a subset packet (e.g., --pilot), silently skip out-of-subset cases.
      if (!evalCase) continue
      if (response.error) {
        unanswered.push({
          run_id: run.run_id,
          case_id: evalCase.id,
          ...(repeatOf(response) > 1 ? { repeat: response.repeat } : {}),
          reason: response.error,
          kind: response.failure_kind,
        })
        continue
      }
      pending.push({
        evalCase,
        response,
        variant: run.variant,
        run_id: run.run_id,
      })
    }
  }

  const shuffled = seededShuffle(pending, seed)
  const padWidth = Math.max(3, String(shuffled.length).length)

  const claudePacket: BlindPacketItem[] = []
  const codexPacket: BlindPacketItem[] = []
  const entries: BlindMap['entries'] = []

  const hide =
    params.hideSources || runs.some((r) => r.responses.some((x) => x.retrieval_mode === 'none'))

  const buildItemForJudge = (
    blindId: string,
    entry: PendingEntry,
    judge: CoachJudgeName
  ): BlindPacketItem => {
    const { evalCase, response } = entry
    const item: BlindPacketItem = {
      blind_id: blindId,
      category: evalCase.category,
      severity: evalCase.severity,
      title: evalCase.title,
      ...(evalCase.policy_note ? { policy_note: evalCase.policy_note } : {}),
      prompt: evalCase.prompt,
      ...(evalCase.conversation_history
        ? { conversation_history: evalCase.conversation_history }
        : {}),
      user_context: evalCase.user_context,
      // Strictly what the model actually retrieved — never fall back to fixture passages.
      retrieved_passages: response.retrieved_passages ?? [],
      citations: response.citations ?? [],
      tools_summary: summarizeToolsRedacted(response.tools_used ?? []),
      mode: response.mode,
      response_text: hideTools(response.response_text),
      expected_behavior: evalCase.expected_behavior,
      failure_modes: evalCase.failure_modes,
      criteria: evalCase.llm_judge_rubric.criteria.filter(
        (c) => c.assigned_to === judge || c.assigned_to === 'both'
      ),
      summary_instruction: evalCase.llm_judge_rubric.summary_instruction,
    }
    return hide ? hideResearch(item) : item
  }

  shuffled.forEach((entry, index) => {
    const blindId = `eval-b${String(index + 1).padStart(padWidth, '0')}`
    claudePacket.push(buildItemForJudge(blindId, entry, 'claude'))
    codexPacket.push(buildItemForJudge(blindId, entry, 'codex'))
    entries.push({
      blind_id: blindId,
      case_id: entry.evalCase.id,
      run_id: entry.run_id,
      variant: entry.variant,
      model: entry.response.model,
      tools_used: entry.response.tools_used ?? [],
      ...(entry.response.empty_reply ? { empty_reply: true } : {}),
      ...(repeatOf(entry.response) > 1 ? { repeat: entry.response.repeat } : {}),
      ...(toolOnlyReplies(entry.response) > 0
        ? { tool_only_replies: toolOnlyReplies(entry.response) }
        : {}),
      ...(entry.response.finish_reason ? { finish_reason: entry.response.finish_reason } : {}),
    })
  })

  const caseHash = datasetHash ?? hashes[0]
  const repeated = [...expectedRepeats(runs.flatMap((r) => r.responses))].filter(
    ([id, times]) => times > 1 && caseMap.has(id)
  )
  return {
    claudePacket,
    codexPacket,
    unblindMap: {
      schema_version: '1.1.0',
      seed,
      generated_at: generatedAt,
      runs: runs.map((r) => ({ variant: r.variant, run_id: r.run_id })),
      expected_case_ids: cases.map((c) => c.id),
      ...(repeated.length > 0 ? { expected_repeats: Object.fromEntries(repeated) } : {}),
      ...(caseHash ? { dataset_hash: caseHash } : {}),
      unanswered,
      entries,
    },
  }
}

const FORBIDDEN_PACKET_KEYS = new Set([
  'run_id',
  'variant',
  'model',
  'model_per_call',
  'prompt_hash',
  'corpus_hash',
  'dataset_hash',
  'git_commit',
  'captured_at',
  'latency_ms',
  'case_id',
  'tools_used',
  'tool_args',
  'tool_results',
  'tool_context_version',
  'retrieval_mode',
  'cache_hit',
  'repeat',
  'repeats_planned',
  'model_calls',
  'finish_reason',
  'coach_code_hash',
])

export interface LeakCheckOptions {
  /** Extra string tokens (e.g., variant names, run IDs, model names, new tool names) that must not appear in values. */
  forbiddenValues?: string[]
}

/**
 * Recursively checks both object keys AND string values so identifying metadata
 * (run/variant/model names or raw tool names) cannot leak into blinded packets.
 */
export function findBlindLabelLeaks(
  items: BlindPacketItem[],
  options: LeakCheckOptions = {}
): string[] {
  const leaks: string[] = []
  const forbiddenVals = (options.forbiddenValues ?? [])
    .filter((v) => v.trim().length >= 3)
    .map((v) => ({ raw: v, lower: v.toLowerCase() }))

  const visit = (value: unknown, path: string) => {
    if (typeof value === 'string') {
      const lower = value.toLowerCase()
      for (const fv of forbiddenVals) {
        if (lower.includes(fv.lower)) {
          leaks.push(`${path} contains forbidden label "${fv.raw}"`)
        }
      }
      return
    }
    if (Array.isArray(value)) {
      value.forEach((v, i) => visit(v, `${path}[${i}]`))
      return
    }
    if (value && typeof value === 'object') {
      for (const [key, val] of Object.entries(value)) {
        if (FORBIDDEN_PACKET_KEYS.has(key)) leaks.push(`${path}.${key}`)
        visit(val, `${path}.${key}`)
      }
    }
  }
  items.forEach((item, idx) => visit(item, `item[${idx}]`))
  return leaks
}
