#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI: console output is the intended report surface */
/**
 * Adds in-scope questions and draws which part each belongs to.
 *
 *   npx tsx lib/ai/eval/retrieval/add.ts <file with a line "topic|style|question" for each>
 *
 * The draw: inside each topic in the order of a hash of the question, then the second and fourth of
 * every five go to the test part. Questions that are already in a part stay there. Adding to the test
 * part changes its hash, so it is allowed only while nobody has labelled or opened it.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { judgementsFile, readQuestions, SPLITS, writeQuestions, type Question } from './data'

if (existsSync(judgementsFile('test'))) throw new Error('The test part has labels: it is closed')
const place = (text: string) =>
  createHash('sha256').update(`fitcore-retrieval-split-1:${text}`).digest('hex')
const parts = { dev: readQuestions('dev'), test: readQuestions('test') }
const all = [...parts.dev, ...parts.test]
const known = new Set(all.map((q) => q.question.toLowerCase()))
const last = Math.max(...all.map((q) => Number(q.id.slice(1))))
const added = readFileSync(process.argv[2]!, 'utf8')
  .trim()
  .split(/\r?\n/)
  .map((line, i): Question => {
    const [topic, style, question] = line.split('|')
    if (!topic || !question || !['short', 'vague', 'specific'].includes(style!))
      throw new Error(`Cannot read: ${line}`)
    if (known.has(question.toLowerCase())) throw new Error(`Already there: ${question}`)
    known.add(question.toLowerCase())
    const id = `r${String(last + i + 1).padStart(3, '0')}`
    return { id, question, topic, style: style as Question['style'], inScope: true }
  })
const key = (q: Question) => `${q.topic} ${place(q.question)}`
added
  .sort((a, b) => (key(a) < key(b) ? -1 : 1))
  .forEach((q, n) => parts[[1, 3].includes(n % 5) ? 'test' : 'dev'].push(q))
for (const split of SPLITS) {
  writeQuestions(
    split,
    parts[split].sort((a, b) => (a.id < b.id ? -1 : 1))
  )
  console.log(`${split}: ${parts[split].filter((q) => q.inScope).length} in scope`)
}
