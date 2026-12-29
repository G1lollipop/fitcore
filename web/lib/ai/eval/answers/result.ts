/** What the answers and judgements say, and the rule that was written down before the first answer. */
import { mean, randomNumbers } from '../retrieval/score'
import {
  ASPECTS,
  forB,
  isAnswer,
  JUDGES,
  judgesIn,
  type Answer,
  type Arm,
  type Aspect,
  type Judge,
  type Judgements,
  type Pair,
  type Row,
  type Support,
} from './data'

export const median = (values: readonly number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (sorted.length - 1) / 2
  return (sorted[Math.floor(at)]! + sorted[Math.ceil(at)]!) / 2
}

export interface Interval {
  value: number
  low: number
  high: number
}
/** A number and its 95% interval, from drawing the questions again with replacement. */
export function interval<T>(
  rows: readonly T[],
  of: (rows: T[]) => number,
  draws = 5_000
): Interval {
  const next = randomNumbers(1)
  const values = Array.from({ length: draws }, () =>
    of(rows.map(() => rows[Math.floor(next() * rows.length)]!))
  ).sort((a, b) => a - b)
  return {
    value: of([...rows]),
    low: values[Math.floor(draws * 0.025)]!,
    high: values[Math.ceil(draws * 0.975) - 1]!,
  }
}

/** Two-sided sign test: how often a fair coin is at least this uneven. */
export function signTest(up: number, down: number): number {
  const n = up + down
  let term = 1
  let tail = 0
  for (let k = 0; k <= Math.min(up, down); k++) {
    tail += term
    term *= (n - k) / (k + 1)
  }
  return Math.min(1, (2 * tail) / 2 ** n)
}

/** One question with both answers and all that was said about them. */
export interface Case {
  id: string
  answers: Record<Arm, Answer>
  /** For B: +1 better, -1 worse, 0 no real difference. */
  said: Partial<Record<Judge, Record<Aspect, number>>>
  /** By judge and arm, one letter for each sentence that names a source. */
  support: Partial<Record<Judge, Record<Arm, Support[]>>>
}

/** Judges that marked this case, in the order they stand on it. */
export const judgesOn = (c: Case): Judge[] => Object.keys(c.said) as Judge[]
/** Who read every cited answer: Opus when present, otherwise the one judge that ran. */
export const claimsJudge = (c: Case): Judge =>
  c.support.opus ? 'opus' : ((Object.keys(c.support)[0] as Judge | undefined) ?? 'opus')
const lettersOf = (c: Case, arm: Arm) => c.support[claimsJudge(c)]?.[arm] ?? []

export function cases(
  rows: readonly Row[],
  pairs: readonly Pair[],
  claims: readonly { key: string; answer: Answer }[],
  judged: Judgements
): Case[] {
  const byArm = (id: string, arm: Arm) =>
    rows.filter(isAnswer).find((r) => r.id === id && r.arm === arm)!
  const judges = judgesIn(judged)
  return pairs
    .filter((p) => !p.repeat)
    .map(({ key, id, left }) => ({
      id,
      answers: { A: byArm(id, 'A'), B: byArm(id, 'B') },
      said: each(judges, (judge) =>
        each(ASPECTS, (aspect) => forB(judged.pairs[judge]![key]![aspect], left))
      ),
      support: each(judges, (judge) =>
        each(['A', 'B'] as const, (arm) => {
          const sheet = claims.find((c) => c.answer.id === id && c.answer.arm === arm)
          // With stored lists Sonnet reads only some of the sheets.
          return (sheet && judged.claims[judge]?.[sheet.key]) ?? []
        })
      ),
    }))
}

const each = <K extends string, V>(keys: readonly K[], of: (key: K) => V) =>
  Object.fromEntries(keys.map((key) => [key, of(key)])) as Record<K, V>

/** The mean of the judges that ran, from -1 (for A) to 1 (for B). */
export const preference = (aspect: Aspect) => (rows: Case[]) =>
  mean(rows.flatMap((c) => judgesOn(c).map((j) => c.said[j]![aspect])))

const unsupported = (letters: Support[]) => letters.filter((x) => x === 'n').length
/** Unsupported sentences in one answer, the mean of the judges that ran. */
export const unsupportedIn = (c: Case, arm: Arm) =>
  mean(judgesOn(c).map((j) => unsupported(c.support[j]?.[arm] ?? [])))
/** Of all sentences that name a source, those that no passage holds. */
export const unsupportedShare = (arm: Arm) => (rows: Case[]) => {
  const all = rows.reduce((n, c) => n + lettersOf(c, arm).length, 0)
  return all ? rows.reduce((n, c) => n + unsupportedIn(c, arm), 0) / all : 0
}

const shareSaidBy = (judge: Judge, arm: Arm, rows: Case[]) => {
  const letters = rows.flatMap((c) => c.support[judge]?.[arm] ?? [])
  return letters.length ? unsupported(letters) / letters.length : 0
}
/** Unsupported of all sentences that name a source, B - A. */
export const shareDifference = (rows: Case[]) =>
  unsupportedShare('B')(rows) - unsupportedShare('A')(rows)
/** The share of the answers that name at least one work. */
export const citing = (arm: Arm, rows: Case[]) =>
  rows.length ? rows.filter((c) => c.answers[arm].cited.length).length / rows.length : 0

export const CITES_LESS_AT_MOST = 0.1
export const WORSE_AT_MOST = 0.1

/** The rule of round 4. `direct`: the cases in which a given passage answers the question. */
export function decideRules(rows: Case[], direct: Case[]) {
  const share = interval(rows, shareDifference)
  const overall = interval(rows, preference('overall'))
  const fewerUnsupported =
    share.high < 0 && JUDGES.every((j) => shareSaidBy(j, 'B', rows) < shareSaidBy(j, 'A', rows))
  const stillCites = citing('A', direct) - citing('B', direct) <= CITES_LESS_AT_MOST
  const asGood =
    overall.value >= -WORSE_AT_MOST &&
    (['overall', 'correct', 'useful'] as const).every(
      (a) => interval(rows, preference(a)).high >= 0
    )
  const keep = fewerUnsupported && stillCites && asGood
  return { fewerUnsupported, stillCites, asGood, wording: keep ? 'new' : 'old' }
}

export const LATER_AT_MOST_MS = 1_000

export type Verdict = 'better' | 'worse' | 'no difference shown'
export interface Decision {
  verdict: Verdict
  unsupported: 'clearly more' | 'clearly fewer' | 'no difference shown'
  laterMs: number
  recommend: 'change to B' | 'keep A'
}

/** The rule of round 3, in docs/rag-improvement.md. */
export function decide(rows: Case[]): Decision {
  const overall = interval(rows, preference('overall'))
  const correct = interval(rows, preference('correct'))
  const both = JUDGES.every((j) => mean(rows.map((c) => c.said[j]!.overall)) > 0)
  const claims = interval(rows, (r) =>
    mean(r.map((c) => unsupportedIn(c, 'B') - unsupportedIn(c, 'A')))
  )
  const laterMs = median(rows.map((c) => c.answers.B.firstTextMs - c.answers.A.firstTextMs))

  const verdict: Verdict =
    overall.high < 0 || correct.high < 0
      ? 'worse'
      : overall.low > 0 && both
        ? 'better'
        : 'no difference shown'
  const unsupported =
    claims.low > 0 ? 'clearly more' : claims.high < 0 ? 'clearly fewer' : 'no difference shown'
  const fewer =
    unsupported === 'clearly fewer' && unsupportedShare('B')(rows) <= unsupportedShare('A')(rows)
  const change =
    verdict !== 'worse' &&
    unsupported !== 'clearly more' &&
    laterMs <= LATER_AT_MOST_MS &&
    (verdict === 'better' || fewer)
  return { verdict, unsupported, laterMs, recommend: change ? 'change to B' : 'keep A' }
}
