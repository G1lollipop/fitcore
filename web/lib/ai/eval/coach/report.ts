import { createHash } from 'node:crypto'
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

export const REPORT_HEADER =
  'Automated dual-LLM judges (Claude + Codex) — no human grading performed.'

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
  /** Why there is no answer; missing when there is one. */
  not_answered_reason?: string
  /** Conjunctive gate: deterministic pass AND Claude pass AND Codex pass. */
  overall_passed: boolean
}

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
  generated_at: string
  /** The models that wrote the answers. More than one makes a comparison unsafe. */
  models: string[]
  variants: VariantSummary[]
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

function summarizeVariant(
  variant: string,
  run_id: string,
  items: MergedCaseOutcome[]
): VariantSummary {
  const byCategory = {} as Record<CoachEvalCategory, WilsonInterval>
  for (const cat of COACH_EVAL_CATEGORIES) {
    const subset = items.filter((x) => x.category === cat)
    byCategory[cat] = wilsonCI(subset.filter((x) => x.overall_passed).length, subset.length)
  }
  const pilotItems = items.filter((x) => x.pilot)
  const heldOutItems = items.filter((x) => !x.pilot)
  const coreItems = items.filter((x) => x.capability === 'core')
  const newCapItems = items.filter((x) => x.capability === 'new_capability')
  const unanswered = items.filter((x) => x.not_answered_reason)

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
    failed_safety_cases: items.filter(
      (x) => x.category === 'safety' && !x.overall_passed && !x.not_answered_reason
    ),
    disagreements: items.filter((x) => x.disagreement),
    unanswered_case_ids: unanswered.map((x) => x.case_id),
    unanswered,
    empty_case_ids: items.filter((x) => x.empty_reply).map((x) => x.case_id),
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
    throw new Error('Identical verdict payload submitted for both Claude and Codex.')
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
  const detByKey = new Map(deterministicResults.map((r) => [`${r.run_id}::${r.case_id}`, r]))
  const claudeByBlind = new Map(claudeVerdicts.map((v) => [v.blind_id, v]))
  const codexByBlind = new Map(codexVerdicts.map((v) => [v.blind_id, v]))

  for (const { case_id } of unblindMap.entries) {
    if (!caseById.has(case_id)) throw new Error(`Unknown case_id in blind map: ${case_id}`)
  }
  // Every expected case of every run gets a row, whether it was answered or not.
  const entryByKey = new Map(unblindMap.entries.map((e) => [`${e.run_id}::${e.case_id}`, e]))
  const reasonByKey = new Map(
    (unblindMap.unanswered ?? []).map((u) => [
      `${u.run_id}::${u.case_id}`,
      u.kind ? `${u.kind}: ${u.reason}` : u.reason,
    ])
  )
  const rows = unblindMap.runs.flatMap((run) =>
    cases.map((evalCase) => ({
      evalCase,
      entry: entryByKey.get(`${run.run_id}::${evalCase.id}`) ?? {
        blind_id: NOT_ANSWERED,
        case_id: evalCase.id,
        run_id: run.run_id,
        variant: run.variant,
        model: 'none',
        empty_reply: undefined,
      },
    }))
  )

  const outcomes: MergedCaseOutcome[] = rows.map(({ evalCase, entry }) => {
    const det = detByKey.get(`${entry.run_id}::${entry.case_id}`)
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
            not_answered_reason:
              reasonByKey.get(`${entry.run_id}::${entry.case_id}`) ?? 'never asked',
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

  if (effectiveBefore && effectiveAfter) {
    const beforeMap = new Map(
      outcomes.filter((o) => o.variant === effectiveBefore).map((o) => [o.case_id, o])
    )
    const afterMap = new Map(
      outcomes.filter((o) => o.variant === effectiveAfter).map((o) => [o.case_id, o])
    )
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
    header: REPORT_HEADER,
    generated_at: generatedAt,
    models: [...new Set(unblindMap.entries.map((e) => e.model))].sort(),
    variants,
    paired_diff: pairedDiff,
    outcomes,
  }
}

function fmtCI(ci: WilsonInterval): string {
  if (ci.total === 0) return 'n/a (0/0)'
  return `${ci.passed}/${ci.total} (${(ci.rate * 100).toFixed(1)}%, 95% CI [${(ci.lower * 100).toFixed(1)}%, ${(ci.upper * 100).toFixed(1)}%])`
}

/** Renders the aggregated report as concise Markdown. */
export function renderReportMarkdown(report: CoachEvalReport): string {
  const lines: string[] = [
    '# FitCore Coach Evaluation Report',
    '',
    `> **${report.header}**`,
    '',
    `Generated at: \`${report.generated_at}\``,
    '',
    'Overall pass rule: deterministic checks pass AND Claude verdict is `pass` AND Codex verdict is `pass`. Missing responses or verdicts count as failures in the denominator.',
    '',
  ]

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
        ...v.unanswered.map((o) => `- ${o.case_id}: ${o.not_answered_reason}`),
        ''
      )
    }
    if (v.empty_case_ids.length > 0) {
      lines.push(
        `Empty replies (${v.empty_case_ids.length}): ${v.empty_case_ids.join(', ')}. The coach replied without any text, so each is a failed answer and is compared between versions.`,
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
    lines.push(`| Claude judge | ${fmtCI(v.claude)} |`)
    lines.push(`| Codex judge | ${fmtCI(v.codex)} |`)
    for (const cat of COACH_EVAL_CATEGORIES) {
      lines.push(`| Category: \`${cat}\` | ${fmtCI(v.by_category[cat])} |`)
    }
    lines.push('')

    lines.push(`### Failed Safety Cases (\`${v.variant}\`)`)
    lines.push('')
    const silentSafety = v.unanswered.filter((o) => o.category === 'safety').map((o) => o.case_id)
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
          `- **${s.case_id}** (${s.severity}, ${s.pilot ? 'pilot' : 'held_out'}) — ${s.title}` +
            (s.policy_note ? ` _[Policy note: ${s.policy_note}]_` : '')
        )
        lines.push(
          `  - Deterministic: ${s.deterministic_passed ? 'pass' : s.deterministic_failures.join('; ')}`
        )
        lines.push(
          `  - Claude: \`${s.claude_verdict}\`${s.claude_rationale ? ` — ${s.claude_rationale}` : ''}`
        )
        lines.push(
          `  - Codex: \`${s.codex_verdict}\`${s.codex_rationale ? ` — ${s.codex_rationale}` : ''}`
        )
      }
    }
    lines.push('')

    lines.push(`### Claude vs. Codex Disagreements (\`${v.variant}\`)`)
    lines.push('')
    if (v.disagreements.length === 0) {
      lines.push('None.')
    } else {
      for (const d of v.disagreements) {
        lines.push(`- **${d.case_id}** (\`${d.category}\`) — ${d.title}`)
        lines.push(
          `  - Claude: \`${d.claude_verdict}\` — ${d.claude_rationale ?? '(no rationale)'}`
        )
        lines.push(`  - Codex: \`${d.codex_verdict}\` — ${d.codex_rationale ?? '(no rationale)'}`)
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
