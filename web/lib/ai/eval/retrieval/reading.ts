/** The sheets of a round for its readers: one for each, a blind tenth, and how both readings agree. */
import { randomNumbers } from './score'

const SHEET = 185_000 // characters: what one reader can read with care
/** A first sheet with this many pieces that the second reader found and the first had as 0 is read again. */
export const AGAIN = 3

interface Block {
  text: string
  pairs: number
}

/** The questions of a passage stand above it, and long names keep the passages of all sheets apart. */
function blocksOf(all: string): { first: string; blocks: Block[] } {
  const [head = '', ...parts] = all.split(/^(?==== P)/m)
  const [first = '', ...asked] = head.split('\n')
  const question = new Map(asked.filter(Boolean).map((l) => [l.split(' ', 1)[0]!, l]))
  const blocks = parts.map((part, i) => {
    const [name = '', ...lines] = part.trimEnd().split('\n')
    const [, , key, ...ids] = name.split(' ')
    const top = `=== P${String(i + 1).padStart(4, '0')} ${key} ${ids.join(' ')}`
    const text = [top, ...ids.map((id) => `? ${question.get(id)!}`), ...lines].join('\n') + '\n'
    return { text, pairs: ids.length }
  })
  return { first, blocks }
}

function sheetsOf(first: string, blocks: Block[]): string[] {
  const size = blocks.reduce((n, b) => n + b.text.length, 0)
  const count = Math.max(1, Math.round(size / SHEET))
  const sheets: string[] = Array.from({ length: count }, () => '')
  let before = 0
  for (const { text } of blocks) {
    sheets[Math.min(count - 1, Math.floor((before / size) * count))] += text
    before += text.length
  }
  return sheets.map((text) => `${first}\n\n${text}`)
}

/** What `pool.ts show` wrote, as a sheet for each first reader and the sheets of the blind tenth. */
export function split(all: string, seed = 20261229): { sheets: string[]; second: string[] } {
  const { first, blocks } = blocksOf(all)
  const next = randomNumbers(seed)
  const drawn = blocks.map((b) => [next(), b] as const).sort((a, b) => a[0] - b[0])
  const tenth = blocks.reduce((n, b) => n + b.pairs, 0) / 10
  const some: Block[] = []
  let pairs = 0
  for (const [, block] of drawn) {
    if (pairs >= tenth) break
    some.push(block)
    pairs += block.pairs
  }
  return { sheets: sheetsOf(first, blocks), second: sheetsOf(`SECOND ${first}`, some) }
}

/** The highest grade by passage (its key) and question, and what is wrong or missing. */
export function readAnswers(sheet: string, answers: string) {
  const shown = new Map<string, { key: string; ids: string[]; sentences: number }>()
  for (const part of sheet.split(/^=== (?=P)/m).slice(1)) {
    const [name, key, ...ids] = part.split('\n', 1)[0]!.trim().split(' ')
    const sentences = Math.max(0, ...[...part.matchAll(/^(\d+)\|/gm)].map((m) => Number(m[1])))
    shown.set(name!, { key: key!, ids, sentences })
  }
  const grades = new Map<string, number>()
  const wrong: string[] = []
  for (const line of answers.split(/\r?\n/).filter((l) => l.trim())) {
    const m = /^(P\d+) (r\d+) (?:0|([12]) (\d+)(?:-(\d+))?)$/.exec(line.trim())
    const passage = m && shown.get(m[1]!)
    const [from, to] = [Number(m?.[4] ?? 1), Number(m?.[5] ?? m?.[4] ?? 1)]
    if (!passage?.ids.includes(m![2]!) || from < 1 || to < from || to > passage.sentences) {
      wrong.push(line)
      continue
    }
    const pair = `${passage.key} ${m![2]}`
    const grade = Number(m![3] ?? 0)
    if (grades.has(pair) && !(grade && grades.get(pair))) wrong.push(line)
    grades.set(pair, Math.max(grade, grades.get(pair) ?? 0))
  }
  const missing = [...shown].flatMap(([name, { key, ids }]) =>
    ids.filter((id) => !grades.has(`${key} ${id}`)).map((id) => `${name} ${id}`)
  )
  return { grades, wrong, missing }
}

/** How the second readers agree with the first, and which first sheets are read again. */
export function compare(first: ReadonlyMap<string, number>[], second: ReadonlyMap<string, number>) {
  const pairs = first.flatMap((grades, sheet) =>
    [...grades].flatMap(([pair, a]) =>
      second.has(pair) ? [{ sheet, pair, a, b: second.get(pair)! }] : []
    )
  )
  const share = (of: (typeof pairs)[number][]) => of.length / pairs.length
  const same = share(pairs.filter(({ a, b }) => a > 0 === b > 0))
  const [some, other] = [share(pairs.filter((p) => p.a)), share(pairs.filter((p) => p.b))]
  const chance = some * other + (1 - some) * (1 - other)
  const missed = first.map((_, i) => pairs.filter((p) => p.sheet === i && !p.a && p.b).length)
  return {
    pairs: pairs.length,
    'same grade': share(pairs.filter(({ a, b }) => a === b)),
    'kappa, evidence or none': (same - chance) / (1 - chance),
    higher: pairs.filter(({ a, b }) => b > a).length,
    lower: pairs.filter(({ a, b }) => b < a).length,
    missed,
    again: missed.flatMap((n, i) => (n >= AGAIN ? [i] : [])),
  }
}
