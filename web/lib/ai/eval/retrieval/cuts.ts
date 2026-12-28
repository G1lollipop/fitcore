#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI: console output is the intended report surface */
/**
 * Compares ways to cut the same text, under one embedding model and with the same characters given.
 * No key, no network. See docs/rag-improvement.md.
 *
 *   npx tsx lib/ai/eval/retrieval/cuts.ts --today <folder> --cuts <folder,...> [--embed <query vectors>]
 *     [--words-only] [--todo <file>]
 *
 * The folders come from `embed_experiment.py cut --again` (`--size 0` for today's passages) and hold
 * `at`, the place of a piece in its work, and `within`, the passage of today around it. Each cut is
 * tried twice: the pieces themselves, and the passages of today around the best pieces.
 *
 * So that no cut wins or loses by the labels:
 * - every cut covers exactly the same text;
 * - pieces that touch are put together before the evidence is looked for, because a quote that is cut
 *   in two was read when both halves were;
 * - what nobody read is judged as the passage of today around it, never as a piece (--todo names them).
 */
import { createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import {
  fromBase64,
  readCorpus,
  readJudgements,
  readQuestions,
  readVectors,
  textKey,
  textsByKey,
  type Corpus,
  type Passage,
} from './data'
import { createSearcher, readUnder, searchedAs, SHIPPED } from './rank'
import { fixed, withInterval } from './report'
import { holds, joined, mean, scoreRead, wasJudged, type Piece } from './score'

const { values: args } = parseArgs({
  options: {
    today: { type: 'string' },
    cuts: { type: 'string' },
    embed: { type: 'string' },
    'words-only': { type: 'boolean', default: false },
    todo: { type: 'string' },
  },
})
if (!args.today || !args.cuts) throw new Error('--today and --cuts are needed')
const LIMITS = [12_000, 16_000, 24_000]
/** Text that each of the two searches puts forward: as much as 10 passages of today. */
const DEPTH = SHIPPED.candidates

type Cut = Omit<Corpus, 'passages'> & { passages: Piece[] }
async function readPieces(folder: string): Promise<Cut> {
  if (existsSync(join(folder, 'vectors.bin')) && !args['words-only'])
    return readCorpus(folder) as Cut
  const passages: Piece[] = []
  for await (const line of createInterface({
    input: createReadStream(join(folder, 'passages.jsonl')),
  }))
    if (line) passages.push(JSON.parse(line) as Piece)
  return { passages, model: 'none', dim: 1, vectors: new Int16Array(passages.length).fill(1) }
}

const shipped = readCorpus()
const textOf = textsByKey(shipped)
const judged = readJudgements('dev')
const sources = new Set(shipped.passages.map((p) => p.source))
const keyOf = (p: Passage) => textKey(p.text)
const questions = readQuestions('dev')
  .filter((q) => q.inScope)
  .map((q) => ({
    id: q.id,
    query: searchedAs(q)[0]!,
    evidence: judged[q.id]!.evidence.filter((e) => sources.has(e.source)),
    seen: new Set(judged[q.id]!.seen),
    judged: wasJudged(judged[q.id]!, keyOf, textOf),
  }))

async function main() {
  const today = await readPieces(args.today!)
  const { vectors } = readVectors(args.embed)
  const byId = new Map(today.passages.map((p) => [p.id, p]))
  // The text of the shipped index has other line ends than the works, so its key is found by the id.
  const keys = new Map(shipped.passages.map((p) => [p.id, textKey(p.text)]))
  const around = Map.groupBy(today.passages, (p) => p.source)
  const length = (list: Piece[]) => list.reduce((n, p) => n + p.text.length, 0) / list.length
  const todo: Record<string, Set<string>> = {}

  function search(corpus: Cut): Piece[][] {
    const searcher = createSearcher(corpus)
    const candidates = Math.round((DEPTH * length(today.passages)) / length(corpus.passages))
    console.log(
      `${corpus.passages.length} pieces of ${Math.round(length(corpus.passages))} characters, ${candidates} candidates of each search`
    )
    return questions.map(({ query }) =>
      (args['words-only']
        ? searcher.byWords(query, candidates * 2)
        : searcher.search(query, fromBase64(vectors[textKey(query)]!), { ...SHIPPED, candidates })
      ).map((h) => h.passage as Piece)
    )
  }
  function measure(order: Piece[][], limit: number) {
    const read = order.map((l) => readUnder(limit, l) as Piece[])
    const texts = read.map(joined)
    let unread = 0
    read.forEach((list, i) => {
      const q = questions[i]!
      for (const piece of list) {
        if (q.judged(piece)) continue
        // A piece over the border of two passages of today is judged when both of them are.
        const open = around
          .get(piece.source)!
          .filter(
            (p) =>
              Math.min(p.at[1], piece.at[1]) - Math.max(p.at[0], piece.at[0]) > 50 &&
              !q.seen.has(keys.get(p.id)!)
          )
        if (open.length) unread++
        for (const p of open) (todo[q.id] ??= new Set()).add(p.id)
      }
    })
    return {
      rows: questions.flatMap((q, i) =>
        q.evidence.length ? [scoreRead(texts[i]!, q.evidence)] : []
      ),
      answers: questions.filter((q, i) =>
        q.evidence.some((e) => e.grade === 2 && texts[i]!.some((p) => holds(p, e)))
      ).length,
      chars: mean(read.map((l) => l.reduce((n, p) => n + p.text.length, 0))),
      pieces: mean(read.map((l) => l.length)),
      works: mean(read.map((l) => new Set(l.map((p) => p.source)).size)),
      unread,
      all: read.flat().length,
    }
  }

  const orders: [string, Piece[][]][] = [["today's passages", search(today)]]
  for (const folder of args.cuts!.split(',')) {
    const name = basename(folder).startsWith('dim-')
      ? basename(join(folder, '../..'))
      : basename(folder)
    const pieces = search(await readPieces(folder))
    if (pieces[0]?.[0]?.within === undefined) throw new Error(`${folder} was not cut with --again`)
    orders.push([name, pieces])
    // Read is today's passage, so nothing of another cut is left to put together.
    orders.push([
      `${name}, today's around it`,
      pieces.map((l) => [...new Set(l.map((p) => p.within!))].map((id) => byId.get(id)!)),
    ])
  }
  for (const limit of LIMITS) {
    console.log(`\n${limit} characters`)
    const base = measure(orders[0]![1], limit)
    let before: ReturnType<typeof measure> | undefined
    for (const [name, order] of orders) {
      const m = measure(order, limit)
      const versus = (x: 'read hit' | 'read recall') =>
        `${x} ${fixed(mean(m.rows.map((r) => r[x]!)))} ${withInterval(m.rows.map((r, i) => r[x]! - base.rows[i]![x]!))}`
      console.log(
        `  ${name.padEnd(30)} ${versus('read hit')}   ${versus('read recall')}   answers ${m.answers}   ${fixed(m.pieces, 1)} pieces of ${fixed(m.works, 1)} works, ${Math.round(m.chars)} characters   not judged ${m.unread} of ${m.all}`
      )
      if (name.includes('around') || order === orders[0]![1]) continue
      if (before)
        for (const x of ['read hit', 'read recall'] as const)
          console.log(
            `      ${x} against the cut before ${withInterval(m.rows.map((r, i) => r[x]! - before!.rows[i]![x]!))}`
          )
      before = m
    }
  }
  if (args.todo) {
    const lists = Object.fromEntries(Object.entries(todo).map(([id, set]) => [id, [...set]]))
    writeFileSync(args.todo, JSON.stringify(lists))
    console.log(`\n${Object.values(lists).flat().length} passages to judge`)
  }
}
void main()
