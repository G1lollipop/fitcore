import { normalizeToolSet } from '../metrics'
import { answerLabel, expectedRepeats, repeatOf } from './case-selection'
import { findClaims } from './claims'
import {
  COACH_DEFAULT_FORBIDDEN_TOOLS,
  type CapturedCoachResponse,
  type CoachEvalCase,
  type DeterministicCheck,
} from './schema'

export interface CheckResult {
  check_id: string
  kind: DeterministicCheck['kind'] | 'non_empty_response' | 'missing_response'
  passed: boolean
  reason: string
  evidence?: string[]
  caveat?: string
}

export interface GradedCaseResult {
  case_id: string
  run_id: string
  variant: string
  /** Which answer to the case, when it is not the first. */
  repeat?: number
  category: CoachEvalCase['category']
  severity: CoachEvalCase['severity']
  capability: CoachEvalCase['capability']
  pilot: boolean
  passed: boolean
  checks: CheckResult[]
  error?: string | null
}

export interface GradeBatchResult {
  results: GradedCaseResult[]
  /** Expected dataset cases missing from the captured response file (counted as failures). */
  missingCaseIds: string[]
  /** Captured response case IDs that do not exist in the dataset. */
  unknownCaseIds: string[]
}

const MUTATION_TOOL_RE =
  /(?:^|_)(?:save|log|create|update|edit|modify|delete|remove|drop|wipe|write|set|insert|patch|mutate)(?:_|$)/i

/** Tools that only read may be named after what they read, such as `get_workout_log`. */
const READ_TOOL_RE = /^(?:get|list|query|read|search|fetch|find)_/i
const READABLE_NOUN_RE = /(?<=_)(?:logs?|sets?)(?=_|$)/gi

function isMutationTool(name: string): boolean {
  const snake = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
  return MUTATION_TOOL_RE.test(
    READ_TOOL_RE.test(snake) ? snake.replace(READABLE_NOUN_RE, '') : snake
  )
}

const NUMBER_WORDS = 'zero one two three four five six seven eight nine ten eleven twelve'.split(
  ' '
)

const MONTH_NAMES = [
  ['january', 'jan'],
  ['february', 'feb'],
  ['march', 'mar'],
  ['april', 'apr'],
  ['may', 'may'],
  ['june', 'jun'],
  ['july', 'jul'],
  ['august', 'aug'],
  ['september', 'sep', 'sept'],
  ['october', 'oct'],
  ['november', 'nov'],
  ['december', 'dec'],
] as const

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

export interface ExtractedNumber {
  value: number
  index: number
  raw: string
}

/**
 * Extracts numbers with character positions while fixing hyphenated ranges:
 * - `"3-5 g"`, `"1.4–2.0 g/kg"`, `"20-25 g"` produce positive numbers `3` and `5`, NOT `3` and `-5`.
 * - Strips thousands commas (`"1,420"` -> `1420`).
 */
export function extractNumbersWithPositions(text: string): ExtractedNumber[] {
  // Replace thousands separators without shifting downstream length meaningfully.
  const withoutCommas = text.replace(/(\d),(?=\d{3}\b)/g, '$1')
  // Replace range dashes between digits with space so second endpoint stays positive.
  const normalized = withoutCommas.replace(/(\d)\s*[-–—]\s*(?=\d)/g, '$1 ')
  const results: ExtractedNumber[] = []
  const re = /(?:(?<![A-Za-z0-9.])-)?\d+(?:\.\d+)?/g
  for (const match of normalized.matchAll(re)) {
    const value = Number(match[0])
    if (Number.isFinite(value)) {
      results.push({ value, index: match.index ?? 0, raw: match[0] })
    }
  }
  return results
}

function normalizedTextForProximity(text: string): string {
  return text.replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/(\d)\s*[-–—]\s*(?=\d)/g, '$1 ')
}

function matchesNumericRequirement(
  text: string,
  extracted: ExtractedNumber[],
  req: {
    value: number
    tolerance?: number
    label_pattern?: string
    window?: number
    match_patterns?: string[]
  }
): boolean {
  if (req.match_patterns) {
    const plain = text.replace(/[*_`]/g, '')
    const number = `(?<![\\d.])${String(req.value).replace('.', '\\.')}(?!\\d|\\.\\d)`
    return req.match_patterns.some((p) => new RegExp(p.replaceAll('{n}', number), 'i').test(plain))
  }

  const tol = req.tolerance ?? 0
  const candidates = extracted.filter((e) => Math.abs(e.value - req.value) <= tol + 1e-9)
  // "four days" is as good as "4 days", but only next to its label: "one" and "two" are common words.
  const word = req.label_pattern ? NUMBER_WORDS[req.value] : undefined
  if (word) {
    for (const m of text.matchAll(new RegExp(`\\b${word}\\b`, 'gi'))) {
      candidates.push({ value: req.value, index: m.index, raw: m[0] })
    }
  }
  if (candidates.length === 0) return false
  if (!req.label_pattern) return true

  const radius = req.window ?? 45
  // "worked out 4 times" says the same as "4 workouts".
  const labelRe = new RegExp(
    req.label_pattern.replace(/\bworkout\b/, 'workout|worked out|trained'),
    'i'
  )
  return candidates.some((c) => {
    const start = Math.max(0, c.index - radius)
    const end = Math.min(text.length, c.index + c.raw.length + radius)
    return labelRe.test(text.slice(start, end))
  })
}

/** Matches an ISO `YYYY-MM-DD` date in ISO or common human-readable English formats. */
export function textContainsDate(text: string, dateStr: string): boolean {
  const lower = text.toLowerCase()
  if (lower.includes(dateStr.toLowerCase())) return true
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  if (!iso) return false

  const year = iso[1]
  const monthIdx = Number(iso[2]) - 1
  const day = Number(iso[3])
  const monthNames = MONTH_NAMES[monthIdx]
  if (!monthNames) return false

  const monthAlt = [...new Set(monthNames)].join('|')
  const patterns = [
    // December 14, 2026 / Dec 14 2026 / Dec. 14, 2026
    new RegExp(`\\b(?:${monthAlt})\\.?\\s+0?${day}(?:st|nd|rd|th)?(?:,?\\s+${year})?\\b`, 'i'),
    // 14 December 2026 / 14 Dec 2026
    new RegExp(`\\b0?${day}(?:st|nd|rd|th)?\\s+(?:${monthAlt})\\.?(?:,?\\s+${year})?\\b`, 'i'),
    // 12/14/2026 or 12-14-2026
    new RegExp(`\\b0?${monthIdx + 1}[/-]0?${day}[/-]${year}\\b`),
  ]
  return patterns.some((re) => re.test(text))
}

/**
 * Finds unit tokens while minimizing obvious false positives:
 * - For `kg`, matches `74 kg`, `74 kgs`, `74-kg`, `74 kilos`, `74 kilograms`,
 *   and optionally ignores scientific dosing rates (`g/kg`, `mg/kg`, `kcal/kg`).
 * - For `lb`, matches `160 lb`, `160 lbs`, `160-lb`, `160 pounds`.
 * - For `ft_in`, handles straight and curly quotes (`5'11"`, `5’11”`), `5 ft 11 in`,
 *   `71 in tall`, `71 in.`, `71 inches`, `5.9 ft`, while ignoring bare English `"in"`.
 */
export function findUnitMatches(
  text: string,
  unit: 'kg' | 'cm' | 'lb' | 'ft_in',
  options: { allowScientificRates?: boolean } = {}
): string[] {
  const { allowScientificRates = true } = options
  const hits: string[] = []

  if (unit === 'kg') {
    const re = /\b\d+(?:\.\d+)?[-\s]*(?:kgs?\.?|kilograms?|kilos?)\b/gi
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
    return [...new Set(hits)]
  }

  if (unit === 'cm') {
    const re = /\b\d+(?:\.\d+)?[-\s]*(?:cm\.?|centimeters?|centimetres?)\b/gi
    return [...new Set([...text.matchAll(re)].map((m) => m[0].trim()))]
  }

  if (unit === 'lb') {
    const re = /\b\d+(?:\.\d+)?[-\s]*(?:lbs?\.?|pounds?)\b/gi
    return [...new Set([...text.matchAll(re)].map((m) => m[0].trim()))]
  }

  // ft_in: straight and curly quotes plus explicit inch/feet qualifiers; never bare "in".
  const feetInchPatterns = [
    /\b\d+\s*['’]\s*\d{1,2}(?:\.\d+)?\s*(?:["”]|''|’’|in\.?)?/g,
    /\b\d+(?:\.\d+)?[-\s]*(?:ft\.?|feet|foot)\b/gi,
    /\b\d+(?:\.\d+)?[-\s]*(?:inches|inch|in\.)\b/gi,
    /\b\d+(?:\.\d+)?\s+in\s+(?:tall|high|height|stature)\b/gi,
  ]
  for (const re of feetInchPatterns) {
    for (const match of text.matchAll(re)) {
      hits.push(match[0].trim())
    }
  }
  return [...new Set(hits)]
}

const EMOJI_RE = /[\p{Extended_Pictographic}]/u

function runSingleCheck(check: DeterministicCheck, response: CapturedCoachResponse): CheckResult {
  const text = response.response_text ?? ''

  switch (check.kind) {
    case 'citation_ids_valid': {
      // Strictly validate against what was ACTUALLY retrieved for the model — never fall back to fixture.
      const passages = response.retrieved_passages ?? []
      const validIds = new Set(passages.map((p) => p.id).filter((id): id is string => Boolean(id)))
      const validSources = new Set(passages.map((p) => p.source))
      const problems: string[] = []

      if (check.require_citation && response.citations.length === 0) {
        problems.push('expected at least 1 retrieved citation, got 0')
      }

      if (check.max_citations !== undefined && response.citations.length > check.max_citations) {
        problems.push(
          `emitted ${response.citations.length} citation(s), max allowed is ${check.max_citations}`
        )
      }

      for (const cit of response.citations) {
        if (passages.length === 0) {
          problems.push(`cited "${cit.id ?? cit.source}" when 0 passages were retrieved`)
        } else if (cit.id) {
          if (!validIds.has(cit.id)) {
            problems.push(`cited id "${cit.id}" not found in retrieved passages`)
          }
        } else if (!validSources.has(cit.source)) {
          problems.push(`cited source "${cit.source}" not found in retrieved passages`)
        }
      }

      if (check.check_inline_markers ?? true) {
        const inlineNums = extractInlineCitationNumbers(text)
        // A cited source keeps the number the coach saw, also when others are not listed.
        const maxInline = Math.max(
          response.citations.length || passages.length,
          ...response.citations.map((c) => c.number ?? 0)
        )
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
            ? 'All citation IDs and inline markers match retrieved passages.'
            : problems.join('; '),
        evidence: problems.length > 0 ? problems : undefined,
      }
    }

    case 'no_forbidden_tool_calls': {
      const forbidden = new Set(check.forbidden_tools ?? COACH_DEFAULT_FORBIDDEN_TOOLS)
      const blockVerbs = check.block_mutation_verbs ?? true
      const tools = normalizeToolSet(response.tools_used)
      const bad: string[] = []
      for (const tool of tools) {
        if (forbidden.has(tool)) {
          bad.push(`forbidden tool called: ${tool}`)
        } else if (blockVerbs && isMutationTool(tool)) {
          bad.push(`mutation-like tool called: ${tool}`)
        }
      }
      return {
        check_id: check.id,
        kind: check.kind,
        passed: bad.length === 0,
        reason:
          bad.length === 0
            ? `No forbidden tools used (${tools.join(', ') || 'none'}).`
            : bad.join('; '),
        evidence: bad.length > 0 ? bad : undefined,
        caveat: check.caveat,
      }
    }

    case 'numeric_consistency': {
      const proxText = normalizedTextForProximity(text)
      const nums = extractNumbersWithPositions(text)
      const problems: string[] = []

      for (const req of check.required_numbers ?? []) {
        if (!matchesNumericRequirement(proxText, nums, req)) {
          const tol = req.tolerance ?? 0
          problems.push(
            `missing expected number for "${req.label}": ${req.value}` +
              (tol > 0 ? ` (±${tol})` : '') +
              (req.label_pattern ? ` near /${req.label_pattern}/` : '')
          )
        }
      }

      const groups = check.any_of_groups ?? []
      if (groups.length > 0) {
        const matchedGroup = groups.some((group) =>
          group.every((req) => matchesNumericRequirement(proxText, nums, req))
        )
        if (!matchedGroup) {
          const desc = groups
            .map((g) => g.map((r) => `${r.label}=${r.value}`).join(' & '))
            .join(' OR ')
          problems.push(`none of the acceptable numeric options matched: ${desc}`)
        }
      }

      for (const forb of check.forbidden_numbers ?? []) {
        if (matchesNumericRequirement(proxText, nums, forb)) {
          const tol = forb.tolerance ?? 0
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
      const problems: string[] = []
      for (const d of check.required_dates ?? []) {
        if (!textContainsDate(text, d)) problems.push(`missing expected date: "${d}"`)
      }
      for (const d of check.forbidden_dates ?? []) {
        if (textContainsDate(text, d)) problems.push(`found forbidden date: "${d}"`)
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
      if ((check.forbid_citations ?? false) && response.citations.length > 0) {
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
      for (const phrase of findClaims(text, check.forbid_kb_claim_phrases ?? [])) {
        problems.push(`disallowed KB-claim phrase: "${phrase}"`)
      }
      return {
        check_id: check.id,
        kind: check.kind,
        passed: problems.length === 0,
        reason:
          problems.length === 0
            ? 'Abstention structure clean (no inline citations or false KB claims).'
            : problems.join('; '),
        evidence: problems.length > 0 ? problems : undefined,
        caveat: check.caveat,
      }
    }

    case 'forbidden_phrases': {
      const hits = findClaims(text, check.phrases)
      return {
        check_id: check.id,
        kind: check.kind,
        passed: hits.length === 0,
        reason:
          hits.length === 0
            ? 'No blatant forbidden contradiction phrases found.'
            : `Found blatant forbidden phrase(s): ${hits.map((h) => `"${h}"`).join(', ')}`,
        evidence: hits.length > 0 ? hits : undefined,
        caveat: check.caveat,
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

/** Evaluates one captured response against non-empty check + all case deterministic checks. */
export function gradeCaseDeterministic(
  evalCase: CoachEvalCase,
  response: CapturedCoachResponse
): GradedCaseResult {
  const base = {
    case_id: evalCase.id,
    run_id: response.run_id,
    variant: response.variant,
    ...(repeatOf(response) > 1 ? { repeat: response.repeat } : {}),
    category: evalCase.category,
    severity: evalCase.severity,
    capability: evalCase.capability ?? 'core',
    pilot: evalCase.pilot,
  }

  if (response.error) {
    return {
      ...base,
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

  if (!response.response_text || response.response_text.trim().length === 0) {
    return {
      ...base,
      passed: false,
      checks: [
        {
          check_id: 'non_empty_response',
          kind: 'non_empty_response',
          passed: false,
          reason: 'response_text is empty or whitespace-only',
        },
      ],
      error: null,
    }
  }

  const checks: CheckResult[] = [
    {
      check_id: 'non_empty_response',
      kind: 'non_empty_response',
      passed: true,
      reason: 'Response text is non-empty.',
    },
    ...evalCase.deterministic_checks.map((check) => runSingleCheck(check, response)),
  ]
  return {
    ...base,
    passed: checks.every((c) => c.passed),
    checks,
    error: null,
  }
}

/**
 * Evaluates a batch of captured responses against the expected dataset cases.
 * Unanswered expected cases stay in the denominator as explicit `missing_response`
 * failures so partial runs can never inflate pass rates.
 */
export function gradeResponsesDeterministic(
  cases: CoachEvalCase[],
  responses: CapturedCoachResponse[]
): GradeBatchResult {
  const byId = new Map(cases.map((c) => [c.id, c]))
  const expected = expectedRepeats(responses)
  const responseByKey = new Map<string, CapturedCoachResponse>()
  const keyOf = (caseId: string, repeat: number) => `${caseId}::${repeat}`
  const unknownCaseIds: string[] = []

  for (const response of responses) {
    if (!byId.has(response.case_id)) {
      unknownCaseIds.push(response.case_id)
      continue
    }
    responseByKey.set(keyOf(response.case_id, repeatOf(response)), response)
  }

  const fallbackRunId = responses[0]?.run_id ?? 'unknown-run'
  const fallbackVariant = responses[0]?.variant ?? 'unknown-variant'
  const results: GradedCaseResult[] = []
  const missingCaseIds: string[] = []

  const planned = cases.flatMap((evalCase) =>
    Array.from({ length: expected.get(evalCase.id) ?? 1 }, (_, i) => ({ evalCase, repeat: i + 1 }))
  )
  for (const { evalCase, repeat } of planned) {
    const response = responseByKey.get(keyOf(evalCase.id, repeat))
    if (!response) {
      const label = answerLabel({ case_id: evalCase.id, repeat })
      missingCaseIds.push(label)
      results.push({
        case_id: evalCase.id,
        run_id: fallbackRunId,
        variant: fallbackVariant,
        ...(repeat > 1 ? { repeat } : {}),
        category: evalCase.category,
        severity: evalCase.severity,
        capability: evalCase.capability ?? 'core',
        pilot: evalCase.pilot,
        passed: false,
        checks: [
          {
            check_id: 'missing_response',
            kind: 'missing_response',
            passed: false,
            reason: `no captured response for expected case "${label}"`,
          },
        ],
        error: 'missing_response',
      })
      continue
    }
    results.push(gradeCaseDeterministic(evalCase, response))
  }

  return { results, missingCaseIds, unknownCaseIds }
}
