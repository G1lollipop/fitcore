/* eslint-disable no-console -- the report of run.ts */
/** What decides G4 of docs/rag-experiments-2.md, and its report. Written down before the first answer. */
import type { Evidence, Judgements as Labels, Passage } from '../retrieval/data'
import { holds, joined, mean, scoreRead, type Piece } from '../retrieval/score'
import {
  isAnswer,
  judgesIn,
  type Answer,
  type Arm,
  type Failure,
  type Judge,
  type Judgements,
  type Pair,
  type Row,
} from './data'
import { citing, claimsJudge, interval, preference, signTest, type Case } from './result'
import { costs, fixed, percent, preferences, range, steadiness } from './print'

export type Outcome = 'shown better' | 'no difference shown' | 'shown worse'
/** Of the large model against the small one: only the main measure and its interval decide. */
export function outcome(rows: Case[]): Outcome {
  const { low, high } = interval(rows, preference('overall'))
  return low > 0 ? 'shown better' : high < 0 ? 'shown worse' : 'no difference shown'
}

const words = (a: Answer) => a.text.split(/\s+/).filter(Boolean).length
/** The main measure where both answers are equally long: the line through it and the log of B's words by A's, at 0. */
export function atEqualLength(rows: Case[]): number {
  const y = rows.map((c) => preference('overall')([c]))
  const x = rows.map((c) => Math.log(words(c.answers.B) / words(c.answers.A)))
  const [mx, my] = [mean(x), mean(y)]
  const spread = x.reduce((n, v) => n + (v - mx) ** 2, 0)
  const slope = spread ? x.reduce((n, v, i) => n + (v - mx) * (y[i]! - my), 0) / spread : 0
  return my - slope * mx
}

/** B less A: +1 when only B tells the person that the works hold no answer, -1 when only A does. */
export function saysSo(judged: Judgements, judge: Judge, { key, left }: Pair): number | undefined {
  const gap = judged.pairs[judge]![key]!.gap!
  if (gap === '-') return undefined
  return gap === 'L' || gap === 'R' ? ((gap === 'L') === (left === 'B') ? 1 : -1) : 0
}

interface Found {
  all: Case[]
  rows: Row[]
  pairs: Pair[]
  judged: Judgements
  evidence: Labels
  given: (answer: Answer) => Passage[]
}

export function reportModels({ all, rows, pairs, judged, evidence, given }: Found) {
  const failed = rows.filter((r): r is Failure => !isAnswer(r))
  const known = (id: string): Evidence[] => evidence[id]?.evidence ?? []
  console.log(
    `${all.length} questions with both answers, ${rows.reduce((n, r) => n + r.requests, 0)} requests, ${failed.length} attempts without an answer`
  )
  for (const row of failed) console.log(`  ${row.id} ${row.arm}: ${row.failed.slice(0, 120)}`)

  console.log(
    `\nMAIN MEASURE, the large model against the small one: ${range(interval(all, preference('overall')))}: ${outcome(all)}`
  )
  console.log(`At equal length: ${range(interval(all, atEqualLength))}`)
  const longer = all.filter(
    (c) => preference('overall')([c]) && words(c.answers.A) !== words(c.answers.B)
  )
  const won = longer.filter(
    (c) => preference('overall')([c]) > 0 === words(c.answers.B) > words(c.answers.A)
  )
  console.log(`The longer answer wins ${won.length} of ${longer.length}`)

  console.log('\nEverything below is secondary\n\nAll questions')
  preferences(all)
  const count = (c: Case, arm: Arm) => {
    const wanted = known(c.id)
    return wanted.length
      ? scoreRead(joined(given(c.answers[arm]) as Piece[]), wanted)['read recall']!
      : 0
  }
  const more = (sign: number) =>
    all.filter((c) => known(c.id).length && Math.sign(count(c, 'B') - count(c, 'A')) === sign)
  const parts: [string, Case[]][] = [
    ['the large model reads more evidence', more(1)],
    ['the small one reads more', more(-1)],
    ['both read the same share', more(0)],
    ['no evidence is known', all.filter((c) => !known(c.id).length)],
  ]
  for (const [name, part] of parts) {
    console.log(`\nOf these, ${name}: ${part.length} questions`)
    if (part.length) preferences(part)
  }

  console.log('\nSays that the works hold no answer')
  const once = pairs.filter((p) => !p.repeat)
  const judges = judgesIn(judged)
  const width = Math.max(7, ...judges.map((j) => j.length), 0)
  for (const judge of judges) {
    const open = once.filter((p) => judged.pairs[judge]![p.key]!.gap !== '-')
    const said = open.map((p) => saysSo(judged, judge, p)!)
    const both = open.filter((p) => judged.pairs[judge]![p.key]!.gap === '=').length
    const [a, b] = [-1, 1].map((x) => said.filter((y) => y === x).length) as [number, number]
    console.log(
      `  ${judge.padEnd(width)} no answer in the passages of ${open.length}: both say so ${both}, only A ${a}, only B ${b}, neither ${open.length - both - a - b}  p ${fixed(signTest(b, a), 3)}`
    )
  }

  const reader = all[0] ? claimsJudge(all[0]) : 'opus'
  console.log(`\nSentences that name a source, checked by ${reader === 'opus' ? 'Opus' : reader}`)
  const letters = (c: Case, arm: Arm, x: string) =>
    (c.support[reader]?.[arm] ?? []).filter((y) => y === x).length
  for (const arm of ['A', 'B'] as const) {
    const sum = (x: string) => all.reduce((n, c) => n + letters(c, arm, x), 0)
    const total = all.reduce((n, c) => n + (c.support[reader]?.[arm] ?? []).length, 0)
    console.log(
      `  ${arm}: ${total}, held by the works named ${percent(sum('y'), total)}, only by another ${percent(sum('o'), total)}, by none ${percent(sum('n'), total)}`
    )
  }
  for (const [name, x] of [
    ['by none', 'n'],
    ['only by another', 'o'],
  ] as const)
    console.log(
      `  ${name}, for each answer, B - A: ${range(interval(all, (r) => mean(r.map((c) => letters(c, 'B', x) - letters(c, 'A', x)))))}`
    )
  if (judged.claims.sonnet && judged.claims.opus) {
    const twice = all.flatMap((c) =>
      (['A', 'B'] as const).flatMap((arm) =>
        (c.support.sonnet?.[arm] ?? []).map((x, i) => [x, c.support.opus?.[arm]?.[i]] as const)
      )
    )
    console.log(
      `  Sonnet read ${twice.length} of them: the same letter on ${twice.filter(([x, y]) => x === y).length}, the same on whether any holds it ${twice.filter(([x, y]) => (x === 'n') === (y === 'n')).length}`
    )
  }

  const direct = (c: Case, arm: Arm) =>
    known(c.id).some((e) => e.grade === 2 && given(c.answers[arm]).some((p) => holds(p, e)))
  const answered = all.filter((c) => direct(c, 'A') && direct(c, 'B'))
  console.log(
    `\nBoth read a direct answer on ${answered.length} questions, only A on ${all.filter((c) => direct(c, 'A') && !direct(c, 'B')).length}, only B on ${all.filter((c) => !direct(c, 'A') && direct(c, 'B')).length}`
  )
  console.log(
    `Answers that name a work, A / B: ${(['A', 'B'] as const).map((arm) => Math.round(100 * citing(arm, all))).join(' / ')}%`
  )
  costs(all)
  steadiness(all, pairs, judged)
}
