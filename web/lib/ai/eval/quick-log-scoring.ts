/**
 * Scoring for the Quick Log understanding eval (see quick-log-cases.json for
 * the rules in prose). Pure functions: no model calls, no I/O.
 *
 * The scorer looks at what `quickLog` would save — the normalized results of
 * `toQuickLogItems` — not at the raw model reply, so defaults such as
 * "Unknown workout" or a missing duration saved as 0 count against the entry.
 */

import type { QuickLogResult } from '@/lib/ai/quick-log/quick-log-parser'

export type QuickLogCategory = 'food' | 'workout' | 'mixed' | 'correction' | 'no_log'

type Range = [number, number]

export interface ExpectedItem {
  kind: 'food' | 'workout'
  label: string
  name_any: string[]
  optional?: boolean
  merge_ok?: boolean
  quantity?: {
    name_any?: string[]
    name_none?: string[]
    duration_minutes?: number | Range
    sets?: number | Range
  }
  nutrition?: {
    kcal: Range
    ref_kcal: number
    protein_g?: Range
    ref: string
  }
}

export interface QuickLogCase {
  id: string
  /** 'holdout' and 'intent' cases are frozen until the fix they check is fixed. */
  split: 'dev' | 'holdout' | 'intent'
  live_subset?: boolean
  /** A no-log input that was saved anyway before the non-log fix (a regression test for it). */
  known_failure?: boolean
  category: QuickLogCategory
  input: string
  expected: ExpectedItem[]
  forbid_names?: string[]
  notes?: string
}

/**
 * Per saved item (same index as `items`): each source's estimate for a food,
 * so Gemini, Qwen and what was actually saved can be scored on the same item.
 */
export interface ItemEstimates {
  gemini?: { calories: number; protein: number | null } | null
  qwen?: { calories: number; protein: number; ms?: number } | null
  savedSource?: 'qwen' | 'gemini'
}

/**
 * What one input produced: the saved items, the error the action would return,
 * or — for a parser that can say so — that the input logs nothing (a neutral
 * message, no rows).
 */
export type QuickLogOutcome =
  | { status: 'saved'; items: QuickLogResult[]; estimates?: ItemEstimates[] }
  | { status: 'nothing_saved'; error: string }
  | { status: 'nothing_to_log' }

export interface SourceScore {
  kcal: number
  inRange: boolean
  absPctError: number
}

export interface NutritionScore {
  kcal: number
  kcalRange: Range
  kcalInRange: boolean
  refKcal: number
  /** |saved − reference| / reference, as a fraction. */
  absPctError: number
  protein?: number
  proteinRange?: Range
  proteinInRange?: boolean
  /** Which estimate was saved, when the outcome says. */
  savedSource?: 'qwen' | 'gemini'
  /** Each source's own estimate for the same item, whether or not it was saved. */
  sources?: { gemini?: SourceScore; qwen?: SourceScore }
}

export interface ItemScore {
  label: string
  kind: 'food' | 'workout'
  status: 'matched' | 'merged' | 'missing' | 'optional_absent'
  savedName?: string
  quantityChecked: boolean
  quantityOk: boolean
  quantityNote?: string
  nutrition?: NutritionScore
}

export interface CaseScore {
  id: string
  split: QuickLogCase['split']
  category: QuickLogCategory
  input: string
  outcome: QuickLogOutcome['status']
  error?: string
  savedItems: QuickLogResult[]
  understood: boolean
  itemsComplete: boolean
  quantitiesOk: boolean
  extras: string[]
  forbidden: string[]
  items: ItemScore[]
  /** Short, human-readable reasons the entry was not understood. */
  failures: string[]
}

const lower = (s: string) => s.toLowerCase()
const includesAny = (name: string, tokens: string[]) =>
  tokens.some((t) => lower(name).includes(lower(t)))

function inRange(value: number, target: number | Range): boolean {
  if (Array.isArray(target)) return value >= target[0] && value <= target[1]
  return value === target
}

const fmt = (target: number | Range) =>
  Array.isArray(target) ? `${target[0]}–${target[1]}` : String(target)

function checkQuantity(item: ExpectedItem, saved: QuickLogResult): { ok: boolean; note?: string } {
  const q = item.quantity
  if (!q) return { ok: true }
  const problems: string[] = []
  if (q.name_any && !includesAny(saved.name, q.name_any)) {
    problems.push(
      `portion missing from "${saved.name}" (expected one of ${q.name_any.map((t) => `"${t.trim()}"`).join(', ')})`
    )
  }
  if (q.name_none && includesAny(saved.name, q.name_none)) {
    problems.push(`"${saved.name}" keeps a corrected-away quantity (${q.name_none.join(', ')})`)
  }
  if (saved.kind === 'workout') {
    if (q.duration_minutes !== undefined && !inRange(saved.durationMinutes, q.duration_minutes)) {
      problems.push(`duration ${saved.durationMinutes} min, expected ${fmt(q.duration_minutes)}`)
    }
    if (q.sets !== undefined && (saved.sets === null || !inRange(saved.sets, q.sets))) {
      problems.push(`sets ${saved.sets ?? 'null'}, expected ${fmt(q.sets)}`)
    }
  }
  return problems.length ? { ok: false, note: problems.join('; ') } : { ok: true }
}

function sourceScore(kcal: number, n: NonNullable<ExpectedItem['nutrition']>): SourceScore {
  return {
    kcal: Math.round(kcal),
    inRange: inRange(Math.round(kcal), n.kcal),
    absPctError: Math.abs(Math.round(kcal) - n.ref_kcal) / n.ref_kcal,
  }
}

function scoreNutrition(
  item: ExpectedItem,
  saved: QuickLogResult,
  estimates?: ItemEstimates
): NutritionScore | undefined {
  const n = item.nutrition
  if (!n || saved.kind !== 'food') return undefined
  const score: NutritionScore = {
    kcal: saved.calories,
    kcalRange: n.kcal,
    kcalInRange: inRange(saved.calories, n.kcal),
    refKcal: n.ref_kcal,
    absPctError: Math.abs(saved.calories - n.ref_kcal) / n.ref_kcal,
  }
  if (n.protein_g) {
    score.protein = saved.protein
    score.proteinRange = n.protein_g
    score.proteinInRange = inRange(saved.protein, n.protein_g)
  }
  if (estimates) {
    score.savedSource = estimates.savedSource
    score.sources = {
      ...(estimates.gemini ? { gemini: sourceScore(estimates.gemini.calories, n) } : {}),
      ...(estimates.qwen ? { qwen: sourceScore(estimates.qwen.calories, n) } : {}),
    }
  }
  return score
}

/**
 * Match expected items to saved items. Expected items with the fewest
 * candidates are assigned first, so a broad label ("protein") cannot take the
 * only saved item a narrower one could match.
 */
function matchItems(expected: ExpectedItem[], saved: QuickLogResult[]): Map<number, number> {
  const candidates = expected.map((item) =>
    saved
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => s.kind === item.kind && includesAny(s.name, item.name_any))
      .map(({ i }) => i)
  )
  const order = expected
    .map((_, i) => i)
    .sort((a, b) => candidates[a].length - candidates[b].length)
  const used = new Set<number>()
  const assignment = new Map<number, number>()
  for (const e of order) {
    const pick = candidates[e].find((i) => !used.has(i))
    if (pick === undefined) continue
    used.add(pick)
    assignment.set(e, pick)
  }
  return assignment
}

export function scoreCase(testCase: QuickLogCase, outcome: QuickLogOutcome): CaseScore {
  const saved = outcome.status === 'saved' ? outcome.items : []
  const assignment = matchItems(testCase.expected, saved)
  const matchedSaved = new Set(assignment.values())

  const items: ItemScore[] = testCase.expected.map((item, e) => {
    const savedIndex = assignment.get(e)
    if (savedIndex !== undefined) {
      const s = saved[savedIndex]
      const quantity = checkQuantity(item, s)
      return {
        label: item.label,
        kind: item.kind,
        status: 'matched',
        savedName: s.name,
        quantityChecked: !!item.quantity,
        quantityOk: quantity.ok,
        quantityNote: quantity.note,
        nutrition: scoreNutrition(
          item,
          s,
          outcome.status === 'saved' ? outcome.estimates?.[savedIndex] : undefined
        ),
      }
    }
    if (item.merge_ok) {
      const host = [...matchedSaved]
        .map((i) => saved[i])
        .find((s) => s.kind === item.kind && includesAny(s.name, item.name_any))
      if (host) {
        return {
          label: item.label,
          kind: item.kind,
          status: 'merged',
          savedName: host.name,
          quantityChecked: false,
          quantityOk: true,
        }
      }
    }
    return {
      label: item.label,
      kind: item.kind,
      status: item.optional ? 'optional_absent' : 'missing',
      quantityChecked: false,
      quantityOk: true,
    }
  })

  const extras = saved.filter((_, i) => !matchedSaved.has(i)).map((s) => `${s.kind}: ${s.name}`)
  const forbidden = saved
    .filter((s) => testCase.forbid_names && includesAny(s.name, testCase.forbid_names))
    .map((s) => s.name)

  const itemsComplete = items.every((i) => i.status !== 'missing')
  const quantitiesOk = items.every((i) => i.quantityOk)

  const failures: string[] = []
  if (outcome.status === 'nothing_saved' && testCase.expected.length > 0) {
    failures.push(`nothing saved (${outcome.error})`)
  }
  if (outcome.status === 'nothing_to_log' && testCase.expected.length > 0) {
    failures.push('nothing saved (answered "nothing to log")')
  }
  for (const i of items) {
    if (i.status === 'missing' && outcome.status === 'saved')
      failures.push(`missing ${i.kind} "${i.label}"`)
    if (!i.quantityOk) failures.push(`${i.label}: ${i.quantityNote}`)
  }
  for (const x of extras) failures.push(`extra ${x}`)
  for (const f of forbidden) failures.push(`saved corrected-away item "${f}"`)

  return {
    id: testCase.id,
    split: testCase.split,
    category: testCase.category,
    input: testCase.input,
    outcome: outcome.status,
    error: outcome.status === 'nothing_saved' ? outcome.error : undefined,
    savedItems: saved,
    understood: itemsComplete && quantitiesOk && extras.length === 0 && forbidden.length === 0,
    itemsComplete,
    quantitiesOk,
    extras,
    forbidden,
    items,
    failures,
  }
}

export interface Ratio {
  n: number
  of: number
}

export interface QuickLogSummary {
  entries: Ratio
  understood: Ratio
  byCategory: Record<string, { understood: Ratio }>
  /** Required expected items present (matched or merged) / required expected items. */
  requiredItemsPresent: Ratio
  /** Items merged into another row (counted as present above). */
  mergedItems: number
  quantityChecksPassed: Ratio
  extraItems: number
  /** Inputs that should save nothing but would have saved something. */
  noLogFalseSaves: Ratio
  /** Entries where the action returned an error and saved nothing although items were expected. */
  nothingSaved: Ratio
  /**
   * Inputs with expected items where a required item would not be saved: an
   * error, "nothing to log", or the item dropped. Counted apart from false saves.
   */
  missedGenuine: Ratio
  /** No-log inputs answered with the neutral "nothing to log" (rather than an error or a save). */
  noLogNeutral: Ratio
  nutrition: {
    /** The value that was saved. */
    kcalInRange: Ratio
    proteinInRange: Ratio
    medianAbsPctError: number | null
    /** Each source's own estimate on the scored items where that source had one. */
    bySource: Record<'gemini' | 'qwen', { kcalInRange: Ratio; medianAbsPctError: number | null }>
  }
  /** Saved food items (scored or not) whose nutrition came from the Gemini fallback. */
  foodsSavedFromGemini: Ratio
}

const ratio = (n: number, of: number): Ratio => ({ n, of })

function median(values: number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

export function summarize(scores: CaseScore[]): QuickLogSummary {
  const byCategory: QuickLogSummary['byCategory'] = {}
  for (const s of scores) {
    const c = (byCategory[s.category] ??= { understood: ratio(0, 0) })
    c.understood.of += 1
    if (s.understood) c.understood.n += 1
  }

  const allItems = scores.flatMap((s) => s.items)
  const required = allItems.filter((i) => i.status !== 'optional_absent')
  const quantityItems = allItems.filter((i) => i.quantityChecked)
  const nutrition = allItems.flatMap((i) => (i.nutrition ? [i.nutrition] : []))
  const protein = nutrition.filter((n) => n.proteinInRange !== undefined)
  const noLog = scores.filter((s) => s.category === 'no_log')
  const expectingItems = scores.filter((s) => s.category !== 'no_log')
  const savedFoods = scores.flatMap((s) =>
    s.savedItems.flatMap((item) =>
      item.kind === 'food' ? [item as QuickLogResult & { nutritionSource?: string }] : []
    )
  )

  return {
    entries: ratio(scores.length, scores.length),
    understood: ratio(scores.filter((s) => s.understood).length, scores.length),
    byCategory,
    requiredItemsPresent: ratio(
      required.filter((i) => i.status === 'matched' || i.status === 'merged').length,
      required.length
    ),
    mergedItems: allItems.filter((i) => i.status === 'merged').length,
    quantityChecksPassed: ratio(
      quantityItems.filter((i) => i.quantityOk).length,
      quantityItems.length
    ),
    extraItems: scores.reduce((acc, s) => acc + s.extras.length, 0),
    noLogFalseSaves: ratio(noLog.filter((s) => s.outcome === 'saved').length, noLog.length),
    nothingSaved: ratio(
      expectingItems.filter((s) => s.outcome === 'nothing_saved').length,
      expectingItems.length
    ),
    missedGenuine: ratio(
      expectingItems.filter((s) => !s.itemsComplete).length,
      expectingItems.length
    ),
    noLogNeutral: ratio(noLog.filter((s) => s.outcome === 'nothing_to_log').length, noLog.length),
    nutrition: {
      kcalInRange: ratio(nutrition.filter((n) => n.kcalInRange).length, nutrition.length),
      proteinInRange: ratio(protein.filter((n) => n.proteinInRange).length, protein.length),
      medianAbsPctError: median(nutrition.map((n) => n.absPctError)),
      bySource: {
        gemini: bySource(nutrition, 'gemini'),
        qwen: bySource(nutrition, 'qwen'),
      },
    },
    foodsSavedFromGemini: ratio(
      savedFoods.filter((f) => f.nutritionSource === 'gemini').length,
      savedFoods.length
    ),
  }
}

function bySource(nutrition: NutritionScore[], source: 'gemini' | 'qwen') {
  const scored = nutrition.flatMap((n) => (n.sources?.[source] ? [n.sources[source]!] : []))
  return {
    kcalInRange: ratio(scored.filter((x) => x.inRange).length, scored.length),
    medianAbsPctError: median(scored.map((x) => x.absPctError)),
  }
}
