/* eslint-disable no-console -- CLI: console output is the intended report surface */
/** How run.ts and nfcorpus.ts print scores and the difference between two settings. */
import { bootstrap, detectable } from './score'

/** By question, then by measure. */
export type Scores = Record<string, Record<string, number>>

export const fixed = (x: number, digits = 3) => (Number.isFinite(x) ? x.toFixed(digits) : '-')
export const column = (scores: Scores, name: string) =>
  Object.values(scores).map((row) => row[name]!)

export function table(title: string, rows: Record<string, unknown>) {
  console.log(`\n${title}`)
  for (const [name, value] of Object.entries(rows))
    console.log(`  ${name.padEnd(50)} ${String(value)}`)
}

/** `0.592 [0.531, 0.652]`: the mean and its 95% interval. */
export function withInterval(values: readonly number[]): string {
  const { mean, low, high } = bootstrap(values)
  return `${fixed(mean)} [${fixed(low)}, ${fixed(high)}]`
}

export function difference(now: Scores, before: Scores) {
  const both = Object.keys(now).filter((id) => before[id])
  const names = Object.keys(Object.values(now)[0] ?? {})
  console.log(
    `\nDifference on ${both.length} questions (95% interval; smallest true difference found 4 times in 5)`
  )
  for (const name of names) {
    const deltas = both.map((id) => now[id]![name]! - before[id]![name]!)
    const { mean: d, low, high } = bootstrap(deltas)
    const deviation = Math.sqrt(
      deltas.reduce((sum, x) => sum + (x - d) ** 2, 0) / (deltas.length - 1)
    )
    const up = deltas.filter((x) => x > 0).length
    const down = deltas.filter((x) => x < 0).length
    const sign = (x: number) => (x < 0 ? '' : '+') + fixed(x)
    console.log(
      `  ${name.padEnd(12)} ${sign(d)} [${sign(low)}, ${sign(high)}]  better ${up}, worse ${down}  detectable ${deviation ? fixed(detectable(deviation, both.length)) : '-'}${low > 0 || high < 0 ? '  *' : ''}`
    )
  }
}
