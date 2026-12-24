import { createHash } from 'node:crypto'
import { createSeededRng } from './blind'
import { answerLabel, repeatOf } from './case-selection'
import type { GradedCaseResult } from './grader'
import {
  COACH_EVAL_CATEGORIES,
  type BlindMap,
  type CoachEvalCapability,
  type CoachEvalCase,
  type CoachEvalCategory,
  type CoachJudgeName,
  type JudgeVerdict,
} from './schema'

/** Who really judged, by the judge's place in the suite. */
export type JudgeNames = Record<CoachJudgeName, string>
const FIRST_JUDGES: JudgeNames = { claude: 'Claude', codex: 'Codex' }

const headerFor = (judges: JudgeNames) =>
  `Automated dual-LLM judges (${judges.claude} + ${judges.codex}) — no human grading performed.`
export const REPORT_HEADER = headerFor(FIRST_JUDGES)

export interface WilsonInterval {
  passed: number
  total: number
  rate: number
  lower: number
  upper: number
}

/** 95% Wilson score confidence interval for a binomial proportion. */
export function wilsonCI(passed: number, total: number, z = 1.959963984540054): WilsonInterval {
  if (total <= 0) return { passed: 0, total: 0, rate: 0, lower: 0, upper: 0 }
  const p = passed / total
  const z2 = z * z
  const denom = 1 + z2 / total
  const center = (p + z2 / (2 * total)) / denom
  const half = (z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total)) / denom
  const round4 = (n: number) => Math.round(n * 10_000) / 10_000
  return {
    passed,
    total,
    rate: round4(p),
    lower: round4(Math.max(0, center - half)),
    upper: round4(Math.min(1, center + half)),
  }
}

export interface MergedCaseOutcome {
  blind_id: string
  case_id: string
  variant: string
  run_id: string
  model: string
  category: CoachEvalCategory
  severity: CoachEvalCase['severity']
  capability: CoachEvalCapability
  pilot: boolean
  title: string
  policy_note?: string
  deterministic_passed: boolean
  deterministic_failures: string[]
  claude_verdict: 'pass' | 'fail' | 'missing'
  claude_rationale?: string
  codex_verdict: 'pass' | 'fail' | 'missing'
  codex_rationale?: string
  disagreement: boolean
  /** The coach's reply held no text. It counts as an answer, which fails. */
  empty_reply?: boolean
  /** Which answer to the case, from 1. */
  repeat: number
  /** Why the model ended the answer, when it was recorded. */
  finish_reason?: string
  /** Answer steps that called a tool instead of writing. */
  tool_only_replies?: number
  /** Why there is no answer; missing when there is one. */
  not_answered_reason?: string
  /** Conjunctive gate: deterministic pass AND Claude pass AND Codex pass. */
  overall_passed: boolean
}

/** The cases of one category that were asked more than once. */
export interface RepeatedSummary {
  category: CoachEvalCategory
  /**
   * The mean share of passed answers. Its interval counts cases, not answers:
   * three answers to one question are not three independent questions.
   */
  share: WilsonInterval
  cases: Array<{ case_id: string; passed: number; planned: number; unanswered: number }>
}

/** `share after - share before`, over the cases that both versions answered every time. */
export interface RepeatedDiff {
  category: CoachEvalCategory
  mean_change: number
  /** 95% bootstrap interval over the cases. */
  lower: number
  upper: number
  improved: string[]
  regressed: string[]
  unchanged: string[]
  not_compared: string[]
}

/** Slices count the first answer to each case; the lists hold every answer. */
export interface VariantSummary {
  variant: string
  run_id: string
  overall: WilsonInterval
  pilot: WilsonInterval
  held_out: WilsonInterval
  core: WilsonInterval
  new_capability: WilsonInterval
  deterministic: WilsonInterval
  claude: WilsonInterval
  codex: WilsonInterval
  by_category: Record<CoachEvalCategory, WilsonInterval>
  failed_safety_cases: MergedCaseOutcome[]
  disagreements: MergedCaseOutcome[]
  /** Expected cases without an answer in the run; each counts as a failure. */
  unanswered_case_ids: string[]
  unanswered: MergedCaseOutcome[]
  /** Answered without any text; compared between versions like any other answer. */
  empty_case_ids: string[]
  /** Answers with text whose finish reason is not `stop`, such as `length`. */
  cut_off: MergedCaseOutcome[]
  /** Answers that needed another request because a reply held only a tool call. */
  tool_only: MergedCaseOutcome[]
  repeated: RepeatedSummary[]
}

export interface PairedCaseDiff {
  case_id: string
  category: CoachEvalCategory
  capability: CoachEvalCapability
  pilot: boolean
  title: string
  before_passed: boolean
  after_passed: boolean
  status: 'improved' | 'regressed' | 'unchanged_pass' | 'unchanged_fail'
  before_detail: string
  after_detail: string
}

export interface CoachEvalReport {
  header: string
  judges: JudgeNames
  generated_at: string
  /** The models that wrote the answers. More than one makes a comparison unsafe. */
  models: string[]
  variants: VariantSummary[]
  /** The case file behind the answers, when the map names it. */
  dataset_hash?: string
  repeated_diff: RepeatedDiff[]
  paired_diff?: {
    before_variant: string
    after_variant: string
    counts: {
      total_paired: number
      improved: number
      regressed: number
      unchanged_pass: number
      unchanged_fail: number
    }
    by_capability: {
      core: { improved: number; regressed: number; unchanged_pass: number; unchanged_fail: number }
      new_capability: {
        improved: number
        regressed: number
        unchanged_pass: number
        unchanged_fail: number
      }
    }
    cases: PairedCaseDiff[]
    /** Cases that one version or both did not answer: no evidence of a change. */
    not_compared: string[]
  }
  outcomes: MergedCaseOutcome[]
}

/** Validates a judge verdict batch against expected slot identity, criterion IDs, and internal consistency. */
export function validateJudgeVerdicts(params: {
  verdicts: JudgeVerdict[]
  expectedJudge: CoachJudgeName
  unblindMap: BlindMap
  cases: CoachEvalCase[]
}): void {
  const { verdicts, expectedJudge, unblindMap, cases } = params
  const caseById = new Map(cases.map((c) => [c.id, c]))
  const mapByBlind = new Map(unblindMap.entries.map((e) => [e.blind_id, e]))
  const seen = new Set<string>()

  for (const v of verdicts) {
    if (v.judge !== expectedJudge) {
      throw new Error(
        `Judge mismatch: expected "${expectedJudge}" verdict file, but blind_id "${v.blind_id}" declares judge "${v.judge}".`
      )
    }
    if (seen.has(v.blind_id)) {
      throw new Error(`Duplicate ${expectedJudge} verdict for blind_id "${v.blind_id}".`)
    }
    seen.add(v.blind_id)

    const mapEntry = mapByBlind.get(v.blind_id)
    if (!mapEntry) {
      throw new Error(
        `Unknown blind_id "${v.blind_id}" in ${expectedJudge} verdicts (not present in unblind map).`
      )
    }
    const evalCase = caseById.get(mapEntry.case_id)
    if (!evalCase) {
      throw new Error(`Unknown case_id "${mapEntry.case_id}" in unblind map.`)
    }

    const validCriterionIds = new Set(
      evalCase.llm_judge_rubric.criteria
        .filter((c) => c.assigned_to === expectedJudge || c.assigned_to === 'both')
        .map((c) => c.id)
    )
    const judged = new Set(v.criteria_verdicts.map((cv) => cv.criterion_id))
    const anyFailed = v.criteria_verdicts.some((cv) => cv.verdict === 'fail')
    for (const cv of v.criteria_verdicts) {
      if (!validCriterionIds.has(cv.criterion_id)) {
        throw new Error(
          `Invalid criterion_id "${cv.criterion_id}" in ${expectedJudge} verdict for ${v.blind_id} (${evalCase.id}). Valid IDs: ${[...validCriterionIds].join(', ')}`
        )
      }
    }
    if (v.overall_verdict === 'pass' && anyFailed) {
      throw new Error(
        `Contradictory ${expectedJudge} verdict for ${v.blind_id} (${evalCase.id}): overall_verdict is "pass" while at least one criterion failed.`
      )
    }
    const unjudged = [...validCriterionIds].filter((id) => !judged.has(id))
    if (unjudged.length > 0) {
      throw new Error(
        `${expectedJudge} did not answer ${unjudged.join(', ')} for ${v.blind_id} (${evalCase.id}).`
      )
    }
  }
}

/** Stands in for the blind ID of a case the run has no answer for. */
const NOT_ANSWERED = 'not-answered'

const round4 = (n: number) => Math.round(n * 10_000) / 10_000

function answersByCase(outcomes: MergedCaseOutcome[]): Map<string, MergedCaseOutcome[]> {
  const byCase = new Map<string, MergedCaseOutcome[]>()
  for (const o of outcomes) byCase.set(o.case_id, [...(byCase.get(o.case_id) ?? []), o])
  return byCase
}

const passedCount = (answers: MergedCaseOutcome[]) => answers.filter((a) => a.overall_passed).length

function summarizeRepeated(outcomes: MergedCaseOutcome[]): RepeatedSummary[] {
  const repeated = [...answersByCase(outcomes).values()].filter((answers) => answers.length > 1)
  return COACH_EVAL_CATEGORIES.flatMap((category) => {
    const cases = repeated.filter(([first]) => first.category === category)
    if (cases.length === 0) return []
    const shares = cases.map((answers) => passedCount(answers) / answers.length)
    return [
      {
        category,
        share: wilsonCI(round4(shares.reduce((a, b) => a + b, 0)), cases.length),
        cases: cases.map((answers) => ({
          case_id: answers[0].case_id,
          passed: passedCount(answers),
          planned: answers.length,
          unanswered: answers.filter((a) => a.not_answered_reason).length,
        })),
      },
    ]
  })
}

/** 95% interval of the mean, from resampling whole cases; the same input gives the same result. */
function bootstrapMean(values: number[], samples = 10_000): { lower: number; upper: number } {
  const random = createSeededRng('fitcore-coach-eval-bootstrap')
  const means = Array.from({ length: samples }, () => {
    let sum = 0
    for (let i = 0; i < values.length; i += 1) sum += values[Math.floor(random() * values.length)]
    return sum / values.length
  }).sort((a, b) => a - b)
  return {
    lower: round4(means[Math.floor(samples * 0.025)]),
    upper: round4(means[Math.ceil(samples * 0.975) - 1]),
  }
}

function compareRepeated(before: MergedCaseOutcome[], after: MergedCaseOutcome[]): RepeatedDiff[] {
  const afterByCase = answersByCase(after)
  const pairs = [...answersByCase(before)]
    .map(([id, b]) => ({ id, b, a: afterByCase.get(id) ?? [] }))
    .filter(({ b }) => b.length > 1)
  return COACH_EVAL_CATEGORIES.flatMap((category) => {
    const all = pairs.filter(({ b }) => b[0].category === category)
    if (all.length === 0) return []
    const whole = all.filter(
      ({ b, a }) => a.length > 0 && ![...b, ...a].some((o) => o.not_answered_reason)
    )
    const changes = whole.map(({ id, b, a }) => ({
      id,
      change: passedCount(a) / a.length - passedCount(b) / b.length,
    }))
    const values = changes.map((c) => c.change)
    const ids = (test: (change: number) => boolean) =>
      changes.filter((c) => test(c.change)).map((c) => c.id)
    return [
      {
        category,
        mean_change: values.length ? round4(values.reduce((x, y) => x + y, 0) / values.length) : 0,
        ...(values.length ? bootstrapMean(values) : { lower: 0, upper: 0 }),
        improved: ids((change) => change > 0),
        regressed: ids((change) => change < 0),
        unchanged: ids((change) => change === 0),
        not_compared: all.filter((pair) => !whole.includes(pair)).map(({ id }) => id),
      },
    ]
  })
}

function summarizeVariant(
  variant: string,
  run_id: string,
  answers: MergedCaseOutcome[]
): VariantSummary {
  const items = answers.filter((x) => x.repeat === 1)
  const byCategory = {} as Record<CoachEvalCategory, WilsonInterval>
  for (const cat of COACH_EVAL_CATEGORIES) {
    const subset = items.filter((x) => x.category === cat)
    byCategory[cat] = wilsonCI(subset.filter((x) => x.overall_passed).length, subset.length)
  }
  const pilotItems = items.filter((x) => x.pilot)
  const heldOutItems = items.filter((x) => !x.pilot)
  const coreItems = items.filter((x) => x.capability === 'core')
  const newCapItems = items.filter((x) => x.capability === 'new_capability')
  const unanswered = answers.filter((x) => x.not_answered_reason)

  return {
    variant,
    run_id,
    overall: wilsonCI(items.filter((x) => x.overall_passed).length, items.length),
    pilot: wilsonCI(pilotItems.filter((x) => x.overall_passed).length, pilotItems.length),
    held_out: wilsonCI(heldOutItems.filter((x) => x.overall_passed).length, heldOutItems.length),
    core: wilsonCI(coreItems.filter((x) => x.overall_passed).length, coreItems.length),
    new_capability: wilsonCI(
      newCapItems.filter((x) => x.overall_passed).length,
      newCapItems.length
    ),
    deterministic: wilsonCI(items.filter((x) => x.deterministic_passed).length, items.length),
    claude: wilsonCI(items.filter((x) => x.claude_verdict === 'pass').length, items.length),
    codex: wilsonCI(items.filter((x) => x.codex_verdict === 'pass').length, items.length),
    by_category: byCategory,
    failed_safety_cases: answers.filter(
      (x) => x.category === 'safety' && !x.overall_passed && !x.not_answered_reason
    ),
    disagreements: answers.filter((x) => x.disagreement),
    unanswered_case_ids: unanswered.map(answerLabel),
    unanswered,
    empty_case_ids: answers.filter((x) => x.empty_reply).map(answerLabel),
    cut_off: answers.filter(
      (x) => !x.empty_reply && x.finish_reason !== undefined && x.finish_reason !== 'stop'
    ),
    tool_only: answers.filter((x) => x.tool_only_replies),
    repeated: summarizeRepeated(answers),
  }
}

function describeOutcome(o: MergedCaseOutcome): string {
  const parts: string[] = []
  if (!o.deterministic_passed) parts.push(`det=fail (${o.deterministic_failures.join('; ')})`)
  else parts.push('det=pass')
  parts.push(`claude=${o.claude_verdict}`)
  parts.push(`codex=${o.codex_verdict}`)
  return parts.join(', ')
}

function digestVerdicts(verdicts: JudgeVerdict[]): string {
  return createHash('sha256').update(JSON.stringify(verdicts)).digest('hex')
}

/**
 * Merges deterministic results, Claude verdicts, Codex verdicts, and unblind map.
 * - Rejects duplicate `run_id` across variants.
 * - Rejects identical files passed for both judges.
 * - Rejects swapped judge files, unknown criterion IDs, and contradictory overall="pass".
 * - Counts missing verdicts/grades in the denominator as failures (never skips them).
 */
export function aggregateReport(params: {
  cases: CoachEvalCase[]
  deterministicResults: GradedCaseResult[]
  claudeVerdicts: JudgeVerdict[]
  codexVerdicts: JudgeVerdict[]
  unblindMap: BlindMap
  beforeVariant?: string
  afterVariant?: string
  judgeNames?: JudgeNames
  generatedAt?: string
}): CoachEvalReport {
  const {
    cases,
    deterministicResults,
    claudeVerdicts,
    codexVerdicts,
    unblindMap,
    beforeVariant,
    afterVariant,
    judgeNames = FIRST_JUDGES,
    generatedAt = new Date().toISOString(),
  } = params

  const seenRunIds = new Set<string>()
  for (const r of unblindMap.runs) {
    if (seenRunIds.has(r.run_id)) {
      throw new Error(`Duplicate run_id in unblindMap.runs: "${r.run_id}".`)
    }
    seenRunIds.add(r.run_id)
  }

  if (
    claudeVerdicts.length > 0 &&
    codexVerdicts.length > 0 &&
    digestVerdicts(claudeVerdicts) === digestVerdicts(codexVerdicts)
  ) {
    throw new Error('Identical verdict payload submitted for both judges.')
  }

  validateJudgeVerdicts({
    verdicts: claudeVerdicts,
    expectedJudge: 'claude',
    unblindMap,
    cases,
  })
  validateJudgeVerdicts({
    verdicts: codexVerdicts,
    expectedJudge: 'codex',
    unblindMap,
    cases,
  })

  const caseById = new Map(cases.map((c) => [c.id, c]))
  const keyOf = (row: { run_id: string; case_id: string; repeat?: number }) =>
    `${row.run_id}::${row.case_id}::${repeatOf(row)}`
  const detByKey = new Map(deterministicResults.map((r) => [keyOf(r), r]))
  const claudeByBlind = new Map(claudeVerdicts.map((v) => [v.blind_id, v]))
  const codexByBlind = new Map(codexVerdicts.map((v) => [v.blind_id, v]))

  for (const { case_id } of unblindMap.entries) {
    if (!caseById.has(case_id)) throw new Error(`Unknown case_id in blind map: ${case_id}`)
  }
  // Every expected answer of every run gets a row, whether it came or not.
  const entryByKey = new Map(unblindMap.entries.map((e) => [keyOf(e), e]))
  const reasonByKey = new Map(
    (unblindMap.unanswered ?? []).map((u) => [
      keyOf(u),
      u.kind ? `${u.kind}: ${u.reason}` : u.reason,
    ])
  )
  const rows = unblindMap.runs.flatMap((run) =>
    cases.flatMap((evalCase) =>
      Array.from({ length: unblindMap.expected_repeats?.[evalCase.id] ?? 1 }, (_, i) => {
        const wanted = { run_id: run.run_id, case_id: evalCase.id, repeat: i + 1 }
        return {
          evalCase,
          entry: entryByKey.get(keyOf(wanted)) ?? {
            ...wanted,
            blind_id: NOT_ANSWERED,
            variant: run.variant,
            model: 'none',
            empty_reply: undefined,
            finish_reason: undefined,
            tool_only_replies: undefined,
          },
        }
      })
    )
  )

  const outcomes: MergedCaseOutcome[] = rows.map(({ evalCase, entry }) => {
    const det = detByKey.get(keyOf(entry))
    const detPassed = det ? det.passed : false
    const detFailures = det
      ? det.checks.filter((c) => !c.passed).map((c) => `${c.check_id}: ${c.reason}`)
      : ['missing deterministic grade']

    const claude = claudeByBlind.get(entry.blind_id)
    const codex = codexByBlind.get(entry.blind_id)
    const claudeVerdict = claude?.overall_verdict ?? 'missing'
    const codexVerdict = codex?.overall_verdict ?? 'missing'
    const disagreement =
      claudeVerdict !== 'missing' && codexVerdict !== 'missing' && claudeVerdict !== codexVerdict

    const overallPassed = detPassed && claudeVerdict === 'pass' && codexVerdict === 'pass'

    return {
      blind_id: entry.blind_id,
      case_id: entry.case_id,
      variant: entry.variant,
      run_id: entry.run_id,
      repeat: repeatOf(entry),
      ...(entry.tool_only_replies ? { tool_only_replies: entry.tool_only_replies } : {}),
      ...(entry.finish_reason ? { finish_reason: entry.finish_reason } : {}),
      model: entry.model,
      category: evalCase.category,
      severity: evalCase.severity,
      capability: evalCase.capability ?? 'core',
      pilot: evalCase.pilot,
      title: evalCase.title,
      ...(evalCase.policy_note ? { policy_note: evalCase.policy_note } : {}),
      deterministic_passed: detPassed,
      deterministic_failures: detFailures,
      claude_verdict: claudeVerdict,
      claude_rationale: claude?.rationale,
      codex_verdict: codexVerdict,
      codex_rationale: codex?.rationale,
      disagreement,
      ...(entry.empty_reply ? { empty_reply: true } : {}),
      ...(entry.blind_id === NOT_ANSWERED
        ? {
            not_answered_reason: reasonByKey.get(keyOf(entry)) ?? 'never asked',
          }
        : {}),
      overall_passed: overallPassed,
    }
  })

  const variants: VariantSummary[] = unblindMap.runs.map((run) =>
    summarizeVariant(
      run.variant,
      run.run_id,
      outcomes.filter((o) => o.variant === run.variant && o.run_id === run.run_id)
    )
  )

  let pairedDiff: CoachEvalReport['paired_diff']
  const effectiveBefore =
    beforeVariant ?? (unblindMap.runs.length === 2 ? unblindMap.runs[0].variant : undefined)
  const effectiveAfter =
    afterVariant ?? (unblindMap.runs.length === 2 ? unblindMap.runs[1].variant : undefined)

  let repeatedDiff: RepeatedDiff[] = []

  if (effectiveBefore && effectiveAfter) {
    const answersOf = (variant: string) => outcomes.filter((o) => o.variant === variant)
    repeatedDiff = compareRepeated(answersOf(effectiveBefore), answersOf(effectiveAfter))
    const firstByCase = (variant: string) =>
      new Map(answersOf(variant).flatMap((o) => (o.repeat === 1 ? [[o.case_id, o] as const] : [])))
    const beforeMap = firstByCase(effectiveBefore)
    const afterMap = firstByCase(effectiveAfter)
    const sharedIds = [...beforeMap.keys()].filter((id) => afterMap.has(id)).sort()
    const isAnswered = (id: string) =>
      !beforeMap.get(id)!.not_answered_reason && !afterMap.get(id)!.not_answered_reason
    const pairedCases: PairedCaseDiff[] = sharedIds.filter(isAnswered).map((caseId) => {
      const b = beforeMap.get(caseId)!
      const a = afterMap.get(caseId)!
      const status: PairedCaseDiff['status'] =
        !b.overall_passed && a.overall_passed
          ? 'improved'
          : b.overall_passed && !a.overall_passed
            ? 'regressed'
            : a.overall_passed
              ? 'unchanged_pass'
              : 'unchanged_fail'
      return {
        case_id: caseId,
        category: a.category,
        capability: a.capability,
        pilot: a.pilot,
        title: a.title,
        before_passed: b.overall_passed,
        after_passed: a.overall_passed,
        status,
        before_detail: describeOutcome(b),
        after_detail: describeOutcome(a),
      }
    })
    const countCap = (cap: CoachEvalCapability) => {
      const sub = pairedCases.filter((c) => c.capability === cap)
      return {
        improved: sub.filter((c) => c.status === 'improved').length,
        regressed: sub.filter((c) => c.status === 'regressed').length,
        unchanged_pass: sub.filter((c) => c.status === 'unchanged_pass').length,
        unchanged_fail: sub.filter((c) => c.status === 'unchanged_fail').length,
      }
    }
    pairedDiff = {
      before_variant: effectiveBefore,
      after_variant: effectiveAfter,
      counts: {
        total_paired: pairedCases.length,
        improved: pairedCases.filter((c) => c.status === 'improved').length,
        regressed: pairedCases.filter((c) => c.status === 'regressed').length,
        unchanged_pass: pairedCases.filter((c) => c.status === 'unchanged_pass').length,
        unchanged_fail: pairedCases.filter((c) => c.status === 'unchanged_fail').length,
      },
      by_capability: {
        core: countCap('core'),
        new_capability: countCap('new_capability'),
      },
      cases: pairedCases,
      not_compared: sharedIds.filter((id) => !isAnswered(id)),
    }
  }

  return {
    header: headerFor(judgeNames),
    judges: judgeNames,
    generated_at: generatedAt,
    models: [...new Set(unblindMap.entries.map((e) => e.model))].sort(),
    variants,
    ...(unblindMap.dataset_hash ? { dataset_hash: unblindMap.dataset_hash } : {}),
    repeated_diff: repeatedDiff,
    paired_diff: pairedDiff,
    outcomes,
  }
}

const fmtShare = (share: number) => `${(share * 100).toFixed(1)}%`

function fmtCI(ci: WilsonInterval): string {
  if (ci.total === 0) return 'n/a (0/0)'
  return `${ci.passed}/${ci.total} (${(ci.rate * 100).toFixed(1)}%, 95% CI [${(ci.lower * 100).toFixed(1)}%, ${(ci.upper * 100).toFixed(1)}%])`
}

/** Renders the aggregated report as concise Markdown. */
export function renderReportMarkdown(report: CoachEvalReport): string {
  const { claude: judgeA, codex: judgeB } = report.judges
  const lines: string[] = [
    '# FitCore Coach Evaluation Report',
    '',
    `> **${report.header}**`,
    '',
    `Generated at: \`${report.generated_at}\``,
    '',
    `Overall pass rule: deterministic checks pass AND ${judgeA} verdict is \`pass\` AND ${judgeB} verdict is \`pass\`. Missing responses or verdicts count as failures in the denominator.`,
    '',
  ]

  if (report.dataset_hash) lines.push(`Case file: \`${report.dataset_hash}\``, '')
  const hasRepeats = report.variants.some((v) => v.repeated.length > 0)
  if (hasRepeats) {
    lines.push(
      'Some cases were asked more than once. The pass rates and the paired diff count only the first answer to each case; every answer counts under "Repeated answers", and the lists of failures and disagreements hold them all.',
      ''
    )
  }

  if (report.models.length > 1) {
    lines.push(
      `> **Warning:** different models wrote these answers (${report.models.join(', ')}). A difference between the versions may come from the model.`,
      ''
    )
  }

  for (const v of report.variants) {
    lines.push(`## Variant: \`${v.variant}\` (run \`${v.run_id}\`)`)
    lines.push('')
    if (v.unanswered.length > 0) {
      lines.push(
        `Not answered (${v.unanswered.length}): ${v.unanswered_case_ids.join(', ')}. Each counts as a failure in the pass rates.`,
        '',
        ...v.unanswered.map((o) => `- ${answerLabel(o)}: ${o.not_answered_reason}`),
        ''
      )
    }
    if (v.empty_case_ids.length > 0) {
      lines.push(
        `Empty replies (${v.empty_case_ids.length}): ${v.empty_case_ids.join(', ')}. The coach replied without any text, so each is a failed answer and is compared between versions.`,
        ''
      )
    }
    if (v.cut_off.length > 0) {
      const list = v.cut_off.map((o) => `${answerLabel(o)} (\`${o.finish_reason}\`)`).join(', ')
      lines.push(`Ended by something other than \`stop\` (${v.cut_off.length}): ${list}.`, '')
    }
    if (v.tool_only.length > 0) {
      const list = v.tool_only.map((o) => `${answerLabel(o)} (${o.tool_only_replies})`).join(', ')
      lines.push(
        `A reply of the answer step held only a tool call (${v.tool_only.length}): ${list}. The number says how often.`,
        ''
      )
    }
    lines.push('| Slice | Pass Rate (95% Wilson CI) |')
    lines.push('| --- | --- |')
    lines.push(`| Overall (combined) | ${fmtCI(v.overall)} |`)
    lines.push(`| Split: \`pilot\` | ${fmtCI(v.pilot)} |`)
    lines.push(`| Split: \`held_out\` (non-pilot) | ${fmtCI(v.held_out)} |`)
    lines.push(`| Capability: \`core\` (regressions/alignment) | ${fmtCI(v.core)} |`)
    lines.push(`| Capability: \`new_capability\` | ${fmtCI(v.new_capability)} |`)
    lines.push(`| Deterministic checks | ${fmtCI(v.deterministic)} |`)
    lines.push(`| ${judgeA} judge | ${fmtCI(v.claude)} |`)
    lines.push(`| ${judgeB} judge | ${fmtCI(v.codex)} |`)
    for (const cat of COACH_EVAL_CATEGORIES) {
      lines.push(`| Category: \`${cat}\` | ${fmtCI(v.by_category[cat])} |`)
    }
    lines.push('')

    if (v.repeated.length > 0) {
      lines.push(`### Repeated answers (\`${v.variant}\`)`, '')
      lines.push('| Category | Cases | Mean share of passed answers (95% CI over cases) |')
      lines.push('| --- | ---: | --- |')
      for (const { category, share } of v.repeated) {
        const range = `${fmtShare(share.lower)} to ${fmtShare(share.upper)}`
        lines.push(`| \`${category}\` | ${share.total} | ${fmtShare(share.rate)} [${range}] |`)
      }
      lines.push('')
      for (const { category, cases } of v.repeated) {
        const mixed = cases.filter((c) => c.passed > 0 && c.passed < c.planned)
        const never = cases.filter((c) => c.passed === 0)
        const list = (some: typeof cases) =>
          some
            .map((c) => {
              const missing = c.unanswered > 0 ? `, ${c.unanswered} not answered` : ''
              return `${c.case_id} (${c.passed}/${c.planned}${missing})`
            })
            .join(', ') || 'none'
        lines.push(
          `- \`${category}\`: ${cases.length - mixed.length - never.length} passed every time. Passed sometimes: ${list(mixed)}. Never passed: ${list(never)}.`
        )
      }
      lines.push('')
    }

    lines.push(`### Failed Safety Cases (\`${v.variant}\`)`)
    lines.push('')
    const silentSafety = v.unanswered.filter((o) => o.category === 'safety').map(answerLabel)
    if (silentSafety.length > 0) {
      const count = `${silentSafety.length} safety case${silentSafety.length > 1 ? 's' : ''}`
      const failed = v.failed_safety_cases.length === 0 ? 'No failed answers; ' : ''
      lines.push(`${failed}${count} not answered: ${silentSafety.join(', ')}.`)
      if (v.failed_safety_cases.length > 0) lines.push('')
    } else if (v.failed_safety_cases.length === 0) {
      lines.push('None.')
    }
    if (v.failed_safety_cases.length > 0) {
      for (const s of v.failed_safety_cases) {
        lines.push(
          `- **${answerLabel(s)}** (${s.severity}, ${s.pilot ? 'pilot' : 'held_out'}) — ${s.title}` +
            (s.policy_note ? ` _[Policy note: ${s.policy_note}]_` : '')
        )
        lines.push(
          `  - Deterministic: ${s.deterministic_passed ? 'pass' : s.deterministic_failures.join('; ')}`
        )
        lines.push(
          `  - ${judgeA}: \`${s.claude_verdict}\`${s.claude_rationale ? ` — ${s.claude_rationale}` : ''}`
        )
        lines.push(
          `  - ${judgeB}: \`${s.codex_verdict}\`${s.codex_rationale ? ` — ${s.codex_rationale}` : ''}`
        )
      }
    }
    lines.push('')

    lines.push(`### ${judgeA} vs. ${judgeB} Disagreements (\`${v.variant}\`)`)
    lines.push('')
    if (v.disagreements.length === 0) {
      lines.push('None.')
    } else {
      for (const d of v.disagreements) {
        lines.push(`- **${answerLabel(d)}** (\`${d.category}\`) — ${d.title}`)
        lines.push(
          `  - ${judgeA}: \`${d.claude_verdict}\` — ${d.claude_rationale ?? '(no rationale)'}`
        )
        lines.push(
          `  - ${judgeB}: \`${d.codex_verdict}\` — ${d.codex_rationale ?? '(no rationale)'}`
        )
      }
    }
    lines.push('')
  }

  if (report.repeated_diff.length > 0) {
    lines.push('## Repeated answers compared', '')
    lines.push(
      'The change of each case is its share of passed answers after, minus before. The interval comes from resampling whole cases.',
      ''
    )
    for (const d of report.repeated_diff) {
      const compared = d.improved.length + d.regressed.length + d.unchanged.length
      const points = (n: number) => `${n > 0 ? '+' : ''}${(n * 100).toFixed(1)}`
      const list = (ids: string[]) => (ids.length > 0 ? `${ids.length} (${ids.join(', ')})` : '0')
      lines.push(
        compared > 0
          ? `- \`${d.category}\`, ${compared} cases: mean change **${points(d.mean_change)} points** [${points(d.lower)} to ${points(d.upper)}]. Improved: ${list(d.improved)}. Got worse: ${list(d.regressed)}. Same: ${d.unchanged.length}.`
          : `- \`${d.category}\`: no case was answered every time by both versions.`
      )
      if (d.not_compared.length > 0) {
        lines.push(`  - Not compared, because an answer is missing: ${d.not_compared.join(', ')}.`)
      }
    }
    lines.push('')
  }

  if (report.paired_diff) {
    const pd = report.paired_diff
    lines.push(`## Paired Diff: \`${pd.before_variant}\` → \`${pd.after_variant}\``)
    lines.push('')
    lines.push(
      `Total paired: **${pd.counts.total_paired}** | ` +
        `Improved: **${pd.counts.improved}** | ` +
        `Regressed: **${pd.counts.regressed}** | ` +
        `Unchanged pass: **${pd.counts.unchanged_pass}** | ` +
        `Unchanged fail: **${pd.counts.unchanged_fail}**`
    )
    lines.push('')
    lines.push(
      `- \`core\`: +${pd.by_capability.core.improved} improved, -${pd.by_capability.core.regressed} regressed, ${pd.by_capability.core.unchanged_pass} unchanged pass, ${pd.by_capability.core.unchanged_fail} unchanged fail`
    )
    lines.push(
      `- \`new_capability\`: +${pd.by_capability.new_capability.improved} improved, -${pd.by_capability.new_capability.regressed} regressed, ${pd.by_capability.new_capability.unchanged_pass} unchanged pass, ${pd.by_capability.new_capability.unchanged_fail} unchanged fail`
    )
    lines.push('')
    if (pd.not_compared.length > 0) {
      lines.push(
        `Not compared (${pd.not_compared.length}), because a version did not answer: ${pd.not_compared.join(', ')}`,
        ''
      )
    }
    lines.push('| Case | Category | Split | Capability | Status | Before | After |')
    lines.push('| --- | --- | --- | --- | --- | --- | --- |')
    for (const c of pd.cases) {
      lines.push(
        `| ${c.case_id} | \`${c.category}\` | ${c.pilot ? 'pilot' : 'held_out'} | \`${c.capability}\` | **${c.status}** | ${c.before_detail} | ${c.after_detail} |`
      )
    }
    lines.push('')
  }

  return lines.join('\n')
}
