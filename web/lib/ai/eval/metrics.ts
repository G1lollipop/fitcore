/**
 * Offline metrics for the tools the coach chooses and what its answer step then has.
 */

export type IntentMode = "knowledge" | "personal" | "hybrid" | "small_talk" | "emergency"

export interface AgentGoldenCase {
  id: string
  message: string
  intent_mode: IntentMode
  /** Expected tool names (set). Order-independent. Empty for small_talk and emergency. */
  expected_tools: string[]
  /** 2: written after the first run, together with a new rule in the prompt. Counted apart. */
  round?: 2
  note?: string
}

export interface AgentEvalRow {
  id: string
  intent_mode: IntentMode
  round: 1 | 2
  expected_tools: string[]
  actual_tools: string[]
  /** What the answer step had, which can differ from what was chosen. */
  answer_had: string[]
  tool_set_match: boolean
  false_tool_call: boolean
}

export interface PerToolCounts {
  tp: number
  fp: number
  fn: number
}

const ALL_TOOLS = [
  "query_knowledge_base",
  "get_user_stats",
  "get_training_history",
] as const

export function normalizeToolSet(tools: string[]): string[] {
  return [...new Set(tools)].sort()
}

export function toolSetsEqual(a: string[], b: string[]): boolean {
  const na = normalizeToolSet(a)
  const nb = normalizeToolSet(b)
  return na.length === nb.length && na.every((t, i) => t === nb[i])
}

export function scoreCase(
  item: AgentGoldenCase,
  actualTools: string[],
  answerHad: string[]
): AgentEvalRow {
  const expected = normalizeToolSet(item.expected_tools)
  const actual = normalizeToolSet(actualTools)
  const tool_set_match = toolSetsEqual(expected, actual)
  const false_tool_call =
    item.intent_mode === "small_talk" && actual.length > 0

  return {
    id: item.id,
    intent_mode: item.intent_mode,
    round: item.round ?? 1,
    expected_tools: expected,
    actual_tools: actual,
    answer_had: normalizeToolSet(answerHad),
    tool_set_match,
    false_tool_call,
  }
}

export function perToolPrf(rows: AgentEvalRow[]): Record<string, PerToolCounts> {
  const counts: Record<string, PerToolCounts> = {}
  for (const tool of ALL_TOOLS) {
    counts[tool] = { tp: 0, fp: 0, fn: 0 }
  }

  for (const row of rows) {
    for (const tool of ALL_TOOLS) {
      const expected = row.expected_tools.includes(tool)
      const actual = row.actual_tools.includes(tool)
      if (expected && actual) counts[tool].tp += 1
      else if (!expected && actual) counts[tool].fp += 1
      else if (expected && !actual) counts[tool].fn += 1
    }
  }
  return counts
}

export function prfFromCounts(c: PerToolCounts): {
  precision: number
  recall: number
  f1: number
} {
  const precision = c.tp + c.fp > 0 ? c.tp / (c.tp + c.fp) : 1
  const recall = c.tp + c.fn > 0 ? c.tp / (c.tp + c.fn) : 1
  const f1 =
    precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0
  return { precision, recall, f1 }
}

export function summarizeAgentEval(rows: AgentEvalRow[]) {
  const n = rows.length || 1
  const toolAcc = rows.filter((r) => r.tool_set_match).length / n

  const smallTalk = rows.filter((r) => r.intent_mode === "small_talk")
  const falseToolRate =
    smallTalk.length > 0
      ? smallTalk.filter((r) => r.false_tool_call).length / smallTalk.length
      : null

  // What the answer step had. Whether the answer used it takes a reader.
  const twoTools = rows.filter((r) => r.expected_tools.length > 1)
  const hadBoth = twoTools.filter((r) => r.expected_tools.every((tool) => r.answer_had.includes(tool))).length

  const byRound: Partial<Record<1 | 2, Record<string, { cases: number; correct: number }>>> = {}
  for (const row of rows) {
    const groups = (byRound[row.round] ??= {})
    for (const group of ["total", row.intent_mode]) {
      const count = (groups[group] ??= { cases: 0, correct: 0 })
      count.cases += 1
      if (row.tool_set_match) count.correct += 1
    }
  }

  const perTool = perToolPrf(rows)
  const perToolMetrics = Object.fromEntries(
    Object.entries(perTool).map(([tool, c]) => [tool, prfFromCounts(c)])
  )

  return {
    total_cases: rows.length,
    tool_selection_accuracy: round(toolAcc),
    false_tool_call_rate: falseToolRate === null ? null : round(falseToolRate),
    two_tools: {
      cases: twoTools.length,
      chosen: twoTools.filter((r) => r.tool_set_match).length,
      had: hadBoth,
      had_rate: twoTools.length > 0 ? round(hadBoth / twoTools.length) : null,
    },
    by_round: byRound,
    per_tool: perToolMetrics,
  }
}

function round(v: number): number {
  return Math.round(v * 1000) / 1000
}
