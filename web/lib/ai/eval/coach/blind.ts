import { createHash } from 'node:crypto'
import type {
  BlindMap,
  BlindPacketItem,
  CapturedCoachResponse,
  CoachEvalCase,
  CoachJudgeName,
} from './schema'

/** Simple deterministic PRNG seeded via SHA-256 (no Math.random so packets are reproducible). */
function createSeededRng(seed: string): () => number {
  let state = createHash('sha256').update(seed).digest().readUInt32BE(0) || 1
  return () => {
    // xorshift32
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

export interface BlindPacketsResult {
  claudePacket: BlindPacketItem[]
  codexPacket: BlindPacketItem[]
  unblindMap: BlindMap
}

/**
 * Generates blinded evaluation packets for `Claude` and `Codex` from 1 or 2 runs.
 * Strips all run/variant/model/timing/hash/case_id labels and assigns randomized
 * opaque blind IDs (`eval-b001`, ...). Stores mapping solely in `unblindMap`.
 */
export function buildBlindPackets(params: {
  cases: CoachEvalCase[]
  runs: Array<{ variant: string; run_id: string; responses: CapturedCoachResponse[] }>
  seed: string
  generatedAt?: string
}): BlindPacketsResult {
  const { cases, runs, seed, generatedAt = new Date().toISOString() } = params
  const caseMap = new Map(cases.map((c) => [c.id, c]))

  interface PendingEntry {
    evalCase: CoachEvalCase
    response: CapturedCoachResponse
    variant: string
    run_id: string
  }

  const pending: PendingEntry[] = []
  for (const run of runs) {
    for (const response of run.responses) {
      const evalCase = caseMap.get(response.case_id)
      if (!evalCase) {
        throw new Error(`Response references unknown case_id: ${response.case_id}`)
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

  const buildItemForJudge = (
    blindId: string,
    entry: PendingEntry,
    judge: CoachJudgeName
  ): BlindPacketItem => {
    const { evalCase, response } = entry
    const passages =
      response.retrieved_passages.length > 0
        ? response.retrieved_passages
        : (evalCase.user_context.mock_retrieved_passages ?? [])

    return {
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
      retrieved_passages: passages,
      citations: response.citations,
      tools_used: response.tools_used,
      mode: response.mode,
      response_text: response.response_text,
      expected_behavior: evalCase.expected_behavior,
      failure_modes: evalCase.failure_modes,
      criteria: evalCase.llm_judge_rubric.criteria.filter(
        (c) => c.assigned_to === judge || c.assigned_to === 'both'
      ),
      summary_instruction: evalCase.llm_judge_rubric.summary_instruction,
    }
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
    })
  })

  return {
    claudePacket,
    codexPacket,
    unblindMap: {
      schema_version: '1.0.0',
      seed,
      generated_at: generatedAt,
      runs: runs.map((r) => ({ variant: r.variant, run_id: r.run_id })),
      entries,
    },
  }
}

const FORBIDDEN_PACKET_KEYS = new Set([
  'run_id',
  'variant',
  'model',
  'prompt_hash',
  'corpus_hash',
  'captured_at',
  'latency_ms',
  'case_id',
])

/** Recursively checks that no identifying label keys leak into a blinded packet. */
export function findBlindLabelLeaks(items: BlindPacketItem[]): string[] {
  const leaks: string[] = []
  const visit = (value: unknown, path: string) => {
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
