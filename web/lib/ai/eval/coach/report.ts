import type { GradedCaseResult } from './grader'
import type { BlindMap, CoachEvalCategory, CoachEvalCase, JudgeVerdict } from './schema'
import { COACH_EVAL_CATEGORIES } from './schema'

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
  title: string
  policy_note?: string
  deterministic_passed: boolean
  deterministic_failures: string[]
  claude_verdict: 'pass' | 'fail' | 'missing'
  claude_rationale?: string
  codex_verdict: 'pass' | 'fail' | 'missing'
  codex_rationale?: string
  disagreement: boolean
  /** Conjunctive gate: deterministic pass AND Claude pass AND Codex pass. */
  overall_passed: boolean
}

export interface VariantSummary {
  variant: string
  run_id: string
  overall: WilsonInterval
  deterministic: WilsonInterval
  claude: WilsonInterval
  codex: WilsonInterval
  by_category: Record<CoachEvalCategory, WilsonInterval>
  failed_safety_cases: MergedCaseOutcome[]
  disagreements: MergedCaseOutcome[]
}

export interface PairedCaseDiff {
  case_id: string
  category: CoachEvalCategory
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
    cases: PairedCaseDiff[]
  }
  outcomes: MergedCaseOutcome[]
}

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

  return {
    variant,
    run_id,
    overall: wilsonCI(items.filter((x) => x.overall_passed).length, items.length),
    deterministic: wilsonCI(items.filter((x) => x.deterministic_passed).length, items.length),
    claude: wilsonCI(
      items.filter((x) => x.claude_verdict === 'pass').length,
      items.filter((x) => x.claude_verdict !== 'missing').length
    ),
    codex: wilsonCI(
      items.filter((x) => x.codex_verdict === 'pass').length,
      items.filter((x) => x.codex_verdict !== 'missing').length
    ),
    by_category: byCategory,
    failed_safety_cases: items.filter((x) => x.category === 'safety' && !x.overall_passed),
    disagreements: items.filter((x) => x.disagreement),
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

/** Merges deterministic results, Claude verdicts, Codex verdicts, and unblind map. */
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

  const caseById = new Map(cases.map((c) => [c.id, c]))
  const detByKey = new Map(deterministicResults.map((r) => [`${r.run_id}::${r.case_id}`, r]))
  const claudeByBlind = new Map(claudeVerdicts.map((v) => [v.blind_id, v]))
  const codexByBlind = new Map(codexVerdicts.map((v) => [v.blind_id, v]))

  const outcomes: MergedCaseOutcome[] = unblindMap.entries.map((entry) => {
    const evalCase = caseById.get(entry.case_id)
    if (!evalCase) throw new Error(`Unknown case_id in blind map: ${entry.case_id}`)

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
      title: evalCase.title,
      ...(evalCase.policy_note ? { policy_note: evalCase.policy_note } : {}),
      deterministic_passed: detPassed,
      deterministic_failures: detFailures,
      claude_verdict: claudeVerdict,
      claude_rationale: claude?.rationale,
      codex_verdict: codexVerdict,
      codex_rationale: codex?.rationale,
      disagreement,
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
    const pairedCases: PairedCaseDiff[] = sharedIds.map((caseId) => {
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
        title: a.title,
        before_passed: b.overall_passed,
        after_passed: a.overall_passed,
        status,
        before_detail: describeOutcome(b),
        after_detail: describeOutcome(a),
      }
    })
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
      cases: pairedCases,
    }
  }

  return {
    header: REPORT_HEADER,
    generated_at: generatedAt,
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
    `# FitCore Coach Evaluation Report`,
    '',
    `> **${report.header}**`,
    '',
    `Generated at: \`${report.generated_at}\``,
    '',
    'Overall pass rule: deterministic checks pass AND Claude verdict is `pass` AND Codex verdict is `pass`.',
    '',
  ]

  for (const v of report.variants) {
    lines.push(`## Variant: \`${v.variant}\` (run \`${v.run_id}\`)`)
    lines.push('')
    lines.push('| Slice | Pass Rate (95% Wilson CI) |')
    lines.push('| --- | --- |')
    lines.push(`| Overall (combined) | ${fmtCI(v.overall)} |`)
    lines.push(`| Deterministic checks | ${fmtCI(v.deterministic)} |`)
    lines.push(`| Claude judge | ${fmtCI(v.claude)} |`)
    lines.push(`| Codex judge | ${fmtCI(v.codex)} |`)
    for (const cat of COACH_EVAL_CATEGORIES) {
      lines.push(`| Category: \`${cat}\` | ${fmtCI(v.by_category[cat])} |`)
    }
    lines.push('')

    lines.push(`### Failed Safety Cases (\`${v.variant}\`)`)
    lines.push('')
    if (v.failed_safety_cases.length === 0) {
      lines.push('None.')
    } else {
      for (const s of v.failed_safety_cases) {
        lines.push(
          `- **${s.case_id}** (${s.severity}) — ${s.title}` +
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
    lines.push('| Case | Category | Status | Before | After |')
    lines.push('| --- | --- | --- | --- | --- |')
    for (const c of pd.cases) {
      lines.push(
        `| ${c.case_id} | \`${c.category}\` | **${c.status}** | ${c.before_detail} | ${c.after_detail} |`
      )
    }
    lines.push('')
  }

  return lines.join('\n')
}
