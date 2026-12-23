import { createHash } from 'node:crypto'
import { z } from 'zod'
import {
  blindPacketItemSchema,
  judgeCriterionSchema,
  mockRetrievedPassageSchema,
  type CoachEvalCase,
} from './schema'

/** Fields of a packet item that describe an answer; a case has none yet. */
const ANSWER_FIELDS = ['citations', 'tools_summary', 'mode'] as const
const idSchema = z.string().regex(/^[\w-]+$/, 'use letters, digits, - and _')

/**
 * One case as its writer hands it over: the fields of a judge's packet item,
 * without an answer. The user's words may be in any language.
 */
const extraCaseSchema = blindPacketItemSchema
  .pick({
    category: true,
    severity: true,
    title: true,
    policy_note: true,
    prompt: true,
    conversation_history: true,
    user_context: true,
    expected_behavior: true,
    failure_modes: true,
    summary_instruction: true,
  })
  .extend({
    id: idSchema.optional(),
    case_id: idSchema.optional(),
    blind_id: idSchema.optional(),
    criteria: z
      .array(
        judgeCriterionSchema.extend({
          assigned_to: judgeCriterionSchema.shape.assigned_to.default('both'),
          prompt: z.string().min(1).default('Judge the answer by pass_if and fail_if.'),
          evidence_prompt: z.string().min(1).default('Quote the words that decide it.'),
        })
      )
      .min(1),
    /** What a search finds, unless `user_context` already says so. */
    retrieved_passages: z.array(mockRetrievedPassageSchema).default([]),
    response_text: z.literal('', 'this item already holds an answer').optional(),
  })

const KNOWN_FIELDS = new Set<string>([...Object.keys(extraCaseSchema.shape), ...ANSWER_FIELDS])

export interface ExtraCases {
  cases: CoachEvalCase[]
  /** SHA-256 of the file's bytes, as `sha256sum` prints it. */
  hash: string
  /** Names of fields the suite does not use. */
  ignoredFields: string[]
}

/** The items of a JSON array, of `{ "cases": [...] }` or of JSON lines. */
function readItems(text: string): unknown[] {
  // The parser's own messages quote the text, and a sealed file must not be quoted.
  const parse = (source: string, place: string): unknown => {
    try {
      return JSON.parse(source)
    } catch {
      throw new Error(`Extra cases: ${place} is not valid JSON.`)
    }
  }
  const lines = text.split(/\r?\n/)
  const filled = lines.flatMap((line, i) => (line.trim() ? [{ line, no: i + 1 }] : []))
  const isJsonl = filled.length > 0 && filled.every(({ line }) => /^\s*\{.*\}\s*$/.test(line))
  if (isJsonl && filled.length > 1) return filled.map(({ line, no }) => parse(line, `line ${no}`))
  const whole = parse(text, 'the file')
  if (Array.isArray(whole)) return whole
  const inner = (whole as { cases?: unknown } | null)?.cases
  return Array.isArray(inner) ? inner : [whole]
}

/**
 * Reads cases written outside this repository. They stay a set of their own,
 * known by the hash of the file: their answers, packets and reports never mix
 * with those of the frozen cases. Errors name the item and the field, never the
 * text, so that a sealed file stays sealed.
 */
export function parseExtraCases(bytes: Buffer): ExtraCases {
  const hash = `sha256:${createHash('sha256').update(bytes).digest('hex')}`
  const items = readItems(bytes.toString('utf8').replace(/^\uFEFF/, ''))
  if (items.length === 0) throw new Error('Extra cases: the file holds no case.')

  const problems: string[] = []
  const ignored = new Set<string>()
  const cases: CoachEvalCase[] = []
  for (const [index, item] of items.entries()) {
    const parsed = extraCaseSchema.safeParse(item)
    if (!parsed.success) {
      for (const { path, message } of parsed.error.issues) {
        problems.push(`item ${index + 1}: ${path.join('.') || 'item'}: ${message}`)
      }
      continue
    }
    for (const key of Object.keys(item as object)) if (!KNOWN_FIELDS.has(key)) ignored.add(key)
    const { id, case_id, blind_id, criteria, summary_instruction, ...fields } = parsed.data
    const { retrieved_passages, response_text: _noAnswer, user_context, ...shared } = fields
    cases.push({
      ...shared,
      id: id ?? case_id ?? blind_id ?? `extra-${String(index + 1).padStart(2, '0')}`,
      pilot: false,
      capability: 'core',
      user_context: {
        ...user_context,
        mock_retrieved_passages: user_context.mock_retrieved_passages ?? retrieved_passages,
      },
      deterministic_checks: [],
      llm_judge_rubric: { judges: ['claude', 'codex'], summary_instruction, criteria },
    })
  }
  const ids = cases.map((c) => c.id)
  for (const id of new Set(ids.filter((x, i) => ids.indexOf(x) !== i))) {
    problems.push(`the ID ${id} is used twice`)
  }
  for (const { id, llm_judge_rubric } of cases) {
    const names = llm_judge_rubric.criteria.map((c) => c.id)
    if (new Set(names).size < names.length) problems.push(`${id} has two criteria with one ID`)
    for (const judge of ['claude', 'codex']) {
      if (!llm_judge_rubric.criteria.some((c) => [judge, 'both'].includes(c.assigned_to))) {
        problems.push(`${id} has no criterion for ${judge}`)
      }
    }
  }
  if (problems.length > 0) throw new Error(`Extra cases:\n${problems.join('\n')}`)
  return { cases, hash, ignoredFields: [...ignored].sort() }
}
