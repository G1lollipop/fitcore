/* eslint-disable no-console -- the report of run.ts */
/** The parts of the report that every comparison of answers has. */
import { mean } from '../retrieval/score'
import { ASPECTS, judgesIn, type Answer, type Arm, type Judgements, type Pair } from './data'
import {
  interval,
  judgesOn,
  median,
  preference,
  signTest,
  type Case,
  type Interval,
} from './result'

export const fixed = (x: number, digits = 2) => x.toFixed(digits)
export const signed = (x: number, digits = 2) => (x > 0 ? '+' : '') + fixed(x, digits)
export const range = ({ value, low, high }: Interval, digits = 2) =>
  `${signed(value, digits)} [${signed(low, digits)}, ${signed(high, digits)}]${low > 0 || high < 0 ? ' *' : ''}`
export const percent = (part: number, all: number) => `${part} (${Math.round((100 * part) / all)}%)`

export function preferences(rows: Case[]) {
  const judges = rows[0] ? judgesOn(rows[0]) : []
  const width = Math.max(7, ...judges.map((j) => j.length), 0)
  for (const aspect of ASPECTS) {
    console.log(`  ${aspect}`)
    for (const judge of judges) {
      const said = rows.map((c) => c.said[judge]![aspect])
      const [a, b] = [-1, 1].map((x) => said.filter((y) => y === x).length) as [number, number]
      console.log(
        `    ${judge.padEnd(width)} A ${percent(a, rows.length)}  B ${percent(b, rows.length)}  = ${percent(rows.length - a - b, rows.length)}  p ${fixed(signTest(b, a), 3)}`
      )
    }
    const who = judges.length > 1 ? 'both' : (judges[0] ?? 'none')
    console.log(`    ${who}, B against A: ${range(interval(rows, preference(aspect)))}`)
  }
}

/** What each answer took, A and B, and the paired differences. */
export function costs(all: Case[]) {
  console.log('\nCost: median A, median B, median of the paired differences with its interval')
  const words = (a: Answer) => a.text.split(/\s+/).filter(Boolean).length
  const costs: [string, (a: Answer) => number][] = [
    ['first text, ms', (a) => a.firstTextMs],
    ['first sentence shown, ms', (a) => a.firstShownMs],
    ['whole answer, ms', (a) => a.totalMs],
    ['tokens in', (a) => a.tokens.in],
    ['tokens out', (a) => a.tokens.out],
    ['tokens in all', (a) => a.tokens.all],
    ['words shown', words],
    ['passages given', (a) => a.given.length],
    ['works given', (a) => a.works],
    ['works cited', (a) => a.cited.length],
  ]
  for (const [name, of] of costs) {
    const by = (arm: Arm) => all.map((c) => of(c.answers[arm])).sort((a, b) => a - b)
    const late = (arm: Arm) => by(arm)[Math.ceil(all.length * 0.95) - 1]!
    const diff = interval(all, (r) => median(r.map((c) => of(c.answers.B) - of(c.answers.A))))
    console.log(
      `  ${name.padEnd(26)} ${median(by('A'))}  ${median(by('B'))}  ${range(diff, 0)}  mean ${fixed(mean(by('A')), 1)} / ${fixed(mean(by('B')), 1)}  95% below ${late('A')} / ${late('B')}`
    )
  }
}

/** How steady the judges are, and how often they agree on the overall verdict. */
export function steadiness(all: Case[], shown: Pair[], judged: Judgements) {
  console.log('\nThe judges')
  const judges = judgesIn(judged)
  for (const judge of judges) {
    const side = (key: string) => judged.pairs[judge]![key]!.overall
    const firsts = shown.filter((p) => !p.repeat)
    const count = (x: string) => firsts.filter((p) => side(p.key) === x).length
    const again = shown
      .filter((p) => p.repeat)
      .map((p) => [side(firsts.find((f) => f.id === p.id)!.key), side(p.key)] as const)
    // The sides were swapped, so the same letter twice is a change of mind towards one side.
    console.log(
      `  ${judge}: left ${count('L')}, right ${count('R')}, = ${count('=')}; of ${again.length} shown again: same verdict ${again.filter(([x, y]) => (x === '=' ? y === '=' : y !== '=' && x !== y)).length}, same side ${again.filter(([x, y]) => x === y && x !== '=').length}, one of the two "=" ${again.filter(([x, y]) => (x === '=') !== (y === '=')).length}`
    )
  }
  if (judges.includes('opus') && judges.includes('sonnet')) {
    const same = all.filter((c) => c.said.opus!.overall === c.said.sonnet!.overall).length
    const against = all.filter((c) => c.said.opus!.overall * c.said.sonnet!.overall < 0).length
    console.log(`  overall: same verdict on ${same} of ${all.length}, opposite on ${against}`)
  }
}
