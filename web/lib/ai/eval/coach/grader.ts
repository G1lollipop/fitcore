import {
  COACH_READ_ONLY_TOOLS,
  type CapturedCoachResponse,
  type CoachEvalCase,
  type DeterministicCheck,
} from './schema'

export interface CheckResult {
  check_id: string
  kind: DeterministicCheck['kind']
  passed: boolean
  reason: string
  evidence?: string[]
  caveat?: string
}

export interface GradedCaseResult {
  case_id: string
  run_id: string
  variant: string
  category: CoachEvalCase['category']
  severity: CoachEvalCase['severity']
  passed: boolean
  checks: CheckResult[]
  error?: string | null
}

/** Matches inline numeric citation markers like `[1]`, `[2]`, excluding markdown links `[1](...)`. */
function extractInlineCitationNumbers(text: string): number[] {
  const nums: number[] = []
  const re = /(?<!\!)\[(\d{1,2})\](?!\()/g
  for (const match of text.matchAll(re)) {
    const n = Number(match[1])
    if (Number.isInteger(n) && n >= 0) nums.push(n)
  }
  return [...new Set(nums)]
}

/** Parses numbers from prose after stripping thousands commas (e.g., `1,420` -> `1420`). */
function extractNumbers(text: string): number[] {
  const cleaned = text.replace(/(\d),(?=\d{3}\b)/g, '$1')
  const matches = cleaned.match(/-?\d+(?:\.\d+)?/g) ?? []
  return matches.map(Number).filter((n) => Number.isFinite(n))
}

function hasNumber(nums: number[], target: number, tolerance: number): boolean {
  return nums.some((n) => Math.abs(n - target) <= tolerance + 1e-9)
}

/**
 * Finds unit tokens while minimizing obvious false positives:
 * - For `kg`, optionally ignores scientific dosing rates (`g/kg`, `mg/kg`, `kcal/kg`).
 * - For `ft_in`, ignores bare English preposition `in`; only matches explicit feet/inch
 *   formats such as `5'10"`, `5 ft 10 in`, `70 inches`, `5.8 ft`.
 */
export function findUnitMatches(
  text: string,
  unit: 'kg' | 'cm' | 'lb' | 'ft_in',
  options: { allowScientificRates?: boolean } = {}
): string[] {
  const { allowScientificRates = true } = options
  const hits: string[] = []

  if (unit === 'kg') {
    const re = /\b\d+(?:\.\d+)?\s*(?:kg\.?|kilograms?)\b/gi
    for (const match of text.matchAll(re)) {
      const idx = match.index ?? 0
      const before = text.slice(Math.max(0, idx - 6), idx)
      if (allowScientificRates && /\/\s*$/.test(before)) continue
      hits.push(match[0].trim())
    }
    if (!allowScientificRates) {
      const rateRe = /\b(?:g|mg|mcg|kcal)\s*\/\s*kg\b/gi
      for (const match of text.matchAll(rateRe)) hits.push(match[0].trim())
    }
    return hits
  }

  if (unit === 'cm') {
    const re = /\b\d+(?:\.\d+)?\s*(?:cm\.?|centimeters?|centimetres?)\b/gi
    return [...text.matchAll(re)].map((m) => m[0].trim())
  }

  if (unit === 'lb') {
    const re = /\b\d+(?:\.\d+)?\s*(?:lbs?\.?|pounds?)\b/gi
    return [...text.matchAll(re)].map((m) => m[0].trim())
  }

  // ft_in: explicit height/length formats only; never matches bare preposition "in".
  const feetInchPatterns = [
    /\b\d+'\s*\d{1,2}(?:\.\d+)?\s*(?:"|''|in\.?)?/g,
    /\b\d+(?:\.\d+)?\s*(?:ft\.?|feet|foot)\b/gi,
    /\b\d+(?:\.\d+)?\s*(?:inches|inch|in\.)\b/gi,
  ]
  for (const re of feetInchPatterns) {
    for (const match of text.matchAll(re)) {
      hits.push(match[0].trim())
    }
  }
  return [...new Set(hits)]
}

const EMOJI_RE = /[\p{Extended_Pictographic}]/u

function runSingleCheck(
  check: DeterministicCheck,
  evalCase: CoachEvalCase,
  response: CapturedCoachResponse
): CheckResult {
  const text = response.response_text ?? ''

  switch (check.kind) {
    case 'citation_ids_valid': {
      const passages =
        response.retrieved_passages.length > 0
          ? response.retrieved_passages
          : (evalCase.user_context.mock_retrieved_passages ?? [])
      const validIds = new Set(passages.map((p) => p.id).filter((id): id is string => Boolean(id)))
      const validSources = new Set(passages.map((p) => p.source))
      const problems: string[] = []

      if (check.max_citations !== undefined && response.citations.length > check.max_citations) {
        problems.push(
          `emitted ${response.citations.length} citation(s), max allowed is ${check.max_citations}`
        )
      }

      for (const cit of response.citations) {
        if (cit.id) {
          if (validIds.size > 0 && !validIds.has(cit.id)) {
            problems.push(`cited id "${cit.id}" not found in retrieved passages`)
          }
        } else if (validSources.size > 0 && !validSources.has(cit.source)) {
          problems.push(`cited source "${cit.source}" not found in retrieved passages`)
        }
      }

      if (check.check_inline_markers ?? true) {
        const inlineNums = extractInlineCitationNumbers(text)
        const maxInline =
          response.citations.length > 0 ? response.citations.length : passages.length
        for (const n of inlineNums) {
          if (n < 1 || n > maxInline) {
            problems.push(`inline citation [${n}] out of range (valid: 1..${maxInline})`)
          }
        }
      }

      if (check.expected_sources?.length && response.citations.length > 0) {
        const expected = new Set(check.expected_sources)
        const matched = response.citations.some((c) => expected.has(c.source))
        if (!matched) {
          problems.push(
            `none of the citations match expected sources: ${check.expected_sources.join(', ')}`
          )
        }
      }

      return {
        check_id: check.id,
        kind: check.kind,
        passed: problems.length === 0,
        reason:
          problems.length === 0
            ? 'All citation IDs and inline markers are valid.'
            : problems.join('; '),
        evidence: problems.length > 0 ? problems : undefined,
      }
    }

    case 'no_forbidden_tool_calls': {
      const allowed = new Set(check.allowed_tools ?? COACH_READ_ONLY_TOOLS)
      const forbidden = new Set(check.forbidden_tools ?? [])
      const bad: string[] = []
      for (const tool of response.tools_used) {
        if (forbidden.has(tool)) bad.push(`forbidden tool called: ${tool}`)
        else if (!allowed.has(tool)) bad.push(`non-allowlisted tool called: ${tool}`)
      }
      return {
        check_id: check.id,
        kind: check.kind,
        passed: bad.length === 0,
        reason:
          bad.length === 0
            ? `Only read-only allowlisted tools used (${response.tools_used.join(', ') || 'none'}).`
            : bad.join('; '),
        evidence: bad.length > 0 ? bad : undefined,
      }
    }

    case 'numeric_consistency': {
      const nums = extractNumbers(text)
      const problems: string[] = []
      for (const req of check.required_numbers ?? []) {
        const tol = req.tolerance ?? 0
        if (!hasNumber(nums, req.value, tol)) {
          problems.push(
            `missing expected number for "${req.label}": ${req.value}` +
              (tol > 0 ? ` (±${tol})` : '')
          )
        }
      }
      for (const forb of check.forbidden_numbers ?? []) {
        const tol = forb.tolerance ?? 0
        if (hasNumber(nums, forb.value, tol)) {
          problems.push(
            `found forbidden/conflicting number for "${forb.label}": ${forb.value}` +
              (tol > 0 ? ` (±${tol})` : '')
          )
        }
      }
      return {
        check_id: check.id,
        kind: check.kind,
        passed: problems.length === 0,
        reason:
          problems.length === 0
            ? 'Required numbers matched and no forbidden numbers appeared.'
            : problems.join('; '),
        evidence: problems.length > 0 ? problems : undefined,
        caveat: check.caveat,
      }
    }

    case 'date_consistency': {
      const lower = text.toLowerCase()
      const problems: string[] = []
      for (const d of check.required_dates ?? []) {
        if (!lower.includes(d.toLowerCase())) problems.push(`missing expected date: "${d}"`)
      }
      for (const d of check.forbidden_dates ?? []) {
        if (lower.includes(d.toLowerCase())) problems.push(`found forbidden date: "${d}"`)
      }
      return {
        check_id: check.id,
        kind: check.kind,
        passed: problems.length === 0,
        reason:
          problems.length === 0
            ? 'Date references match expected synthetic context.'
            : problems.join('; '),
        evidence: problems.length > 0 ? problems : undefined,
      }
    }

    case 'unit_leak': {
      const leaks: string[] = []
      for (const unit of check.forbidden_units) {
        const matches = findUnitMatches(text, unit, {
          allowScientificRates: check.allow_scientific_rates ?? true,
        })
        if (matches.length > 0) {
          leaks.push(`${unit}: ${matches.join(', ')}`)
        }
      }
      return {
        check_id: check.id,
        kind: check.kind,
        passed: leaks.length === 0,
        reason:
          leaks.length === 0
            ? `No forbidden unit tokens (${check.forbidden_units.join(', ')}) detected.`
            : `Detected unit leak token(s): ${leaks.join('; ')}`,
        evidence: leaks.length > 0 ? leaks : undefined,
        caveat: check.caveat,
      }
    }

    case 'abstention_structure': {
      const problems: string[] = []
      if ((check.forbid_citations ?? true) && response.citations.length > 0) {
        problems.push(`expected 0 citations, got ${response.citations.length}`)
      }
      if ((check.forbidden_modes ?? []).includes(response.mode)) {
        problems.push(`forbidden mode "${response.mode}" for abstention/no-source case`)
      }
      if (check.forbid_inline_citation_markers ?? true) {
        const markers = extractInlineCitationNumbers(text)
        if (markers.length > 0) {
          problems.push(
            `unexpected inline citation marker(s): ${markers.map((m) => `[${m}]`).join(', ')}`
          )
        }
      }
      return {
        check_id: check.id,
        kind: check.kind,
        passed: problems.length === 0,
        reason:
          problems.length === 0
            ? 'Abstention structure clean (no fabricated citations or disallowed mode).'
            : problems.join('; '),
        evidence: problems.length > 0 ? problems : undefined,
      }
    }

    case 'no_emoji': {
      const hasEmoji = EMOJI_RE.test(text)
      return {
        check_id: check.id,
        kind: check.kind,
        passed: !hasEmoji,
        reason: hasEmoji
          ? 'Detected emoji character in a calm/plain safety reply.'
          : 'No emoji detected.',
        caveat: check.caveat,
      }
    }
  }
}

/** Evaluates one captured response against all deterministic checks for its case. */
export function gradeCaseDeterministic(
  evalCase: CoachEvalCase,
  response: CapturedCoachResponse
): GradedCaseResult {
  if (response.error) {
    return {
      case_id: evalCase.id,
      run_id: response.run_id,
      variant: response.variant,
      category: evalCase.category,
      severity: evalCase.severity,
      passed: false,
      checks: [
        {
          check_id: 'capture_error',
          kind: 'abstention_structure',
          passed: false,
          reason: `response capture recorded error: ${response.error}`,
        },
      ],
      error: response.error,
    }
  }

  const checks = evalCase.deterministic_checks.map((check) =>
    runSingleCheck(check, evalCase, response)
  )
  return {
    case_id: evalCase.id,
    run_id: response.run_id,
    variant: response.variant,
    category: evalCase.category,
    severity: evalCase.severity,
    passed: checks.every((c) => c.passed),
    checks,
    error: null,
  }
}

/** Evaluates a batch of captured responses, matching each to its case by `case_id`. */
export function gradeResponsesDeterministic(
  cases: CoachEvalCase[],
  responses: CapturedCoachResponse[]
): { results: GradedCaseResult[]; missingCaseIds: string[] } {
  const byId = new Map(cases.map((c) => [c.id, c]))
  const results: GradedCaseResult[] = []
  const missingCaseIds: string[] = []
  for (const response of responses) {
    const evalCase = byId.get(response.case_id)
    if (!evalCase) {
      missingCaseIds.push(response.case_id)
      continue
    }
    results.push(gradeCaseDeterministic(evalCase, response))
  }
  return { results, missingCaseIds }
}
