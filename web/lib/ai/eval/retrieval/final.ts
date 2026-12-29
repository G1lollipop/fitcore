#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI: console output is the intended report surface */
/**
 * G3 of docs/rag-experiments-2.md: base, combination 1 and target once on the test questions, with two rows
 * beside them that decide nothing. No key, no network.
 *
 *   npx tsx lib/ai/eval/retrieval/final.ts pool  <folders> --todo <file>    the pairs to read. Prints no score
 *   npx tsx lib/ai/eval/retrieval/final.ts score <folders> --save <file>    only when all of them are read
 *
 * <folders>: --data <folder of cut_experiment.py> --base <the stored index of the base>
 *            --asked <folder of final_queries.py>
 * The development questions are used, unless both --part test and --open-test are given.
 * --labels <file> takes other labels than those in this folder, for a rehearsal.
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import {
  judgementsFile,
  readCorpus,
  readJudgements,
  textKey,
  type Judgements,
  type Split,
} from './data'
import { paired } from './decide'
import {
  BASE,
  broughtUp,
  COMBINATION,
  conclusion,
  EXTRA,
  ROWS,
  TARGET,
  touched,
} from './final-rules'
import { LARGE, measure, ownTest, piecesOf, readIndex, readJson, SMALL, toRead } from './own'
import { baseSearch, LIMIT, ordered, type Asked, type Find } from './parts'
import { readUnder } from './rank'
import { fixed, type Scores } from './report'
import { mean, type Piece } from './score'
import { COMBINATIONS, together } from './together'

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    data: { type: 'string' },
    base: { type: 'string' },
    asked: { type: 'string' },
    part: { type: 'string', default: 'dev' },
    'open-test': { type: 'boolean', default: false },
    labels: { type: 'string' },
    todo: { type: 'string' },
    save: { type: 'string' },
  },
})
const { data, base: stored, asked: made } = args
if (!data || !stored || !made) throw new Error('--data, --base and --asked are needed')
if (!['dev', 'test'].includes(args.part)) throw new Error('--part is dev or test')
if ((args.part === 'test') !== args['open-test'])
  throw new Error('The test questions need --part test and --open-test')
const part = args.part as Split
/** Above this many pairs of the test part nothing is written: the plan has to be changed first. */
const MOST = 6_500

function readRows() {
  const about = readJson<{ part: string; questions: number; alike?: boolean }>(
    join(made!, 'made.json')
  )
  // Before the questions are read, so that a wrong folder does not open the test part.
  if (about.part !== part) throw new Error(`${made} was made for the ${about.part} part`)
  if (!about.alike)
    throw new Error(`${made} is not finished, or its vectors are not the stored ones`)
  const labels = args.labels ? readJson<Judgements>(args.labels) : readJudgements(part)
  const test = ownTest(part, labels)
  if (about.questions !== test.questions.length)
    throw new Error(`${made} was made for other questions`)

  const small = readIndex(stored!, join(made!, SMALL, 'query-vectors.json'))
  const large = readIndex(
    join(data!, 'base', LARGE),
    join(made!, 'Qwen3-Embedding-4B/query-vectors.json')
  )
  if (!small || !large) throw new Error('An index of pieces is missing')
  const texts = readCorpus(join(made!, SMALL))
  const row = new Map(texts.passages.map((p, i) => [p.id, i]))
  const hydeOf = (question: string) => {
    const i = row.get(textKey(question))
    if (i === undefined) throw new Error(`No made-up answer for "${question}"`)
    return texts.vectors.subarray(i * texts.dim, (i + 1) * texts.dim)
  }
  const [plain, big] = [baseSearch(small.corpus), baseSearch(large.corpus)]
  const finds: Record<string, [Find, typeof small]> = {
    [BASE]: [plain.joined, small],
    [COMBINATION]: [together(small.corpus, COMBINATIONS[COMBINATION]!), small],
    [TARGET]: [big.joined, large],
    [EXTRA[0]!]: [big.alone, large],
    [EXTRA[1]!]: [plain.alone, small],
  }
  /** For each row and question the pieces that are read. */
  const read = Object.fromEntries(
    Object.entries(finds).map(([name, [find, index]]) => [
      name,
      test.questions.map(({ question, query }) => {
        const asked: Asked = { query, vector: index.vectorOf(query), hyde: hydeOf(question) }
        return readUnder(LIMIT, ordered(find, asked)) as Piece[]
      }),
    ])
  )
  const open = toRead(data!, test.questions)
  const left = (names: string[]) =>
    new Set(
      names.flatMap((name) =>
        read[name]!.flatMap((pieces, i) =>
          pieces.flatMap((p) => open(p, i).map((t) => `${test.questions[i]!.id} ${t.id}`))
        )
      )
    )
  return { questions: test.questions, read, open, left }
}

function pool() {
  const { left, questions } = readRows()
  const [three, all] = [left(ROWS), left([...ROWS, ...EXTRA])]
  console.log(`${questions.length} questions of the ${part} part`)
  console.log(
    `${three.size} pairs to read for the three rows, ${all.size - three.size} more for the two beside them: ${all.size}`
  )
  if (!args.todo) return
  if (part === 'test' && all.size > MOST)
    throw new Error(`More than ${MOST} pairs: nothing is written`)
  const lists: Record<string, string[]> = {}
  for (const pair of all) {
    const [id, passage] = pair.split(' ') as [string, string]
    ;(lists[id] ??= []).push(passage)
  }
  writeFileSync(args.todo, JSON.stringify(lists))
}

function score() {
  const { questions, read, open, left } = readRows()
  const names = [...ROWS, ...EXTRA]
  const unread = left(names).size
  if (unread) throw new Error(`${unread} pairs are not read yet: no score is shown`)
  const today = Map.groupBy(piecesOf(join(data!, 'today')), (p) => p.source)

  function version(from: string[]) {
    const counted = questions.map((q, i) => ({
      ...q,
      evidence: broughtUp(
        q.evidence,
        touched(
          from.flatMap((name) => read[name]![i]!),
          today
        )
      ),
    }))
    const scores: Record<string, Scores> = {}
    console.log(
      `${counted.filter((q) => q.evidence.length).length} of ${questions.length} questions have evidence, ${counted.reduce((n, q) => n + q.evidence.length, 0)} pieces`
    )
    for (const name of from) {
      scores[name] = measure(counted, open, read[name]!, LIMIT).scores
      const of = (x: string) => fixed(mean(Object.values(scores[name]!).map((s) => s[x]!)))
      const less = (other: string) => {
        const d = paired(scores[name]!, scores[other]!)
        return `, less ${other} ${fixed(d.mean)} [${fixed(d.low)}, ${fixed(d.high)}]`
      }
      console.log(
        `  ${name.padEnd(24)} read recall ${of('read recall')}${name === BASE ? '' : less(BASE)}, read hit ${of('read hit')}`
      )
    }
    return scores
  }

  console.log('What decides: the evidence that the three rows bring up')
  const three = version(ROWS)
  const words = conclusion(three)
  for (const word of words) console.log(word)
  console.log('\nBeside it, deciding nothing: the evidence that all five rows bring up')
  const five = version(names)
  for (const word of conclusion(five)) console.log(word)

  const file = args.labels ?? judgementsFile(part)
  const hash = createHash('sha256')
    .update(readFileSync(file, 'utf8').replace(/\r\n/g, '\n'))
    .digest('hex')
  console.log(
    `\nFor docs/rag-improvement.md: ${new Date().toLocaleDateString('sv')}, labels ${hash}`
  )
  if (args.save)
    writeFileSync(args.save, JSON.stringify({ part, labels: hash, words, three, five }))
}

const task = { pool, score }[positionals[0] ?? '']
if (!task) throw new Error('Say pool or score')
task()
