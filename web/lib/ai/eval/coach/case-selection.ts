import {
  COACH_EVAL_CATEGORIES,
  type CapturedCoachResponse,
  type CoachEvalCase,
  type CoachEvalCategory,
} from './schema'

const isCategory = (name: string): name is CoachEvalCategory =>
  (COACH_EVAL_CATEGORIES as readonly string[]).includes(name)

/** The cases that `name` stands for: one case ID, or a whole category. */
function casesNamed(name: string, cases: CoachEvalCase[], flag: string): CoachEvalCase[] {
  const found = cases.filter((c) => (isCategory(name) ? c.category === name : c.id === name))
  if (found.length === 0) {
    throw new Error(
      `${flag}: "${name}" is no case here. Use case IDs or ${COACH_EVAL_CATEGORIES.join(', ')}.`
    )
  }
  return found
}

const listOf = (spec: string) =>
  spec
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)

/** `--cases safety,rag-03`: IDs and categories, kept in the order of the case file. */
export function selectCases(spec: string, cases: CoachEvalCase[]): CoachEvalCase[] {
  const names = listOf(spec)
  if (names.length === 0) throw new Error('--cases needs at least one case ID or category.')
  const wanted = new Set(names.flatMap((name) => casesNamed(name, cases, '--cases')))
  return cases.filter((c) => wanted.has(c))
}

/** `--repeats 3` for every case, or `--repeats safety=3,rag-03=2` with one answer for the others. */
export function parseRepeats(spec: string, cases: CoachEvalCase[]): Map<string, number> {
  const count = (raw: string) => {
    if (!/^[1-9]\d?$/.test(raw)) throw new Error(`--repeats: "${raw}" is no number from 1 to 99.`)
    return Number(raw)
  }
  const repeats = new Map<string, number>()
  const parts = listOf(spec)
  if (parts.length === 0) throw new Error('--repeats needs a number, or name=number.')
  for (const part of parts) {
    const eq = part.indexOf('=')
    const times = count(part.slice(eq + 1).trim())
    const named = eq < 0 ? cases : casesNamed(part.slice(0, eq).trim(), cases, '--repeats')
    for (const { id } of named) repeats.set(id, times)
  }
  return repeats
}

/** Which answer to its case this is, from 1. Rows made before repeats existed are the first. */
export const repeatOf = (row: { repeat?: number }): number => row.repeat ?? 1

/** Names one answer in lists: `safety-01`, then `safety-01 (answer 2)`. */
export const answerLabel = (row: { case_id: string; repeat?: number }): string =>
  repeatOf(row) > 1 ? `${row.case_id} (answer ${row.repeat})` : row.case_id

/**
 * How many answers each case should have: the most that any of the runs planned.
 * An answer that is missing from a run can then be counted instead of forgotten.
 */
export function expectedRepeats(responses: CapturedCoachResponse[]): Map<string, number> {
  const expected = new Map<string, number>()
  for (const row of responses) {
    const planned = Math.max(row.repeats_planned ?? 1, repeatOf(row))
    expected.set(row.case_id, Math.max(expected.get(row.case_id) ?? 1, planned))
  }
  return expected
}
