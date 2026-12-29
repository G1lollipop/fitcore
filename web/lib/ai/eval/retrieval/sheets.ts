#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI: console output is the intended report surface */
/**
 * The sheets of a round for its readers. The rules are in docs/rag-experiments-2.md.
 *
 *   npx tsx lib/ai/eval/retrieval/sheets.ts split   --folder <folder> --sheet <what pool.ts show wrote>
 *   npx tsx lib/ai/eval/retrieval/sheets.ts check   --folder <folder>    which answers are complete
 *   npx tsx lib/ai/eval/retrieval/sheets.ts compare --folder <folder>    before any score: who is read again
 *
 * The folder holds sheets/s01.txt with answers/a01.txt, and second/m01.txt with second-answers/m01.txt.
 * It stays outside git. The labels are taken from complete answers with `pool.ts take`.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { compare, readAnswers, split } from './reading'

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: { folder: { type: 'string' }, sheet: { type: 'string' } },
})
if (!args.folder) throw new Error('--folder is needed')
const folder = args.folder

function write() {
  const { sheets, second } = split(readFileSync(args.sheet!, 'utf8'))
  for (const [name, letter, texts] of [
    ['sheets', 's', sheets],
    ['second', 'm', second],
  ] as const) {
    if (existsSync(join(folder, name))) throw new Error(`${name} is there already`)
    mkdirSync(join(folder, name), { recursive: true })
    mkdirSync(join(folder, name === 'sheets' ? 'answers' : 'second-answers'), { recursive: true })
    texts.forEach((text, i) =>
      writeFileSync(join(folder, name, `${letter}${String(i + 1).padStart(2, '0')}.txt`), text)
    )
    const pairs = texts.map((text) => readAnswers(text, '').missing.length)
    console.log(`${name}: ${texts.length} sheets, ${pairs.reduce((a, b) => a + b, 0)} pairs`)
  }
}

/** Every sheet of a kind with its answers. */
const readAll = (sheets: string, answers: string, letter: string) =>
  readdirSync(join(folder, sheets))
    .sort()
    .map((name) => {
      const file = join(folder, answers, name.replace(/^\w/, letter))
      const sheet = readFileSync(join(folder, sheets, name), 'utf8')
      return { name, ...readAnswers(sheet, existsSync(file) ? readFileSync(file, 'utf8') : '') }
    })
const readBoth = () => [readAll('sheets', 'answers', 'a'), readAll('second', 'second-answers', 'm')]

function check() {
  for (const { name, grades, wrong, missing } of readBoth().flat())
    console.log(`${name}: ${grades.size} pairs, ${missing.length} missing, ${wrong.length} wrong`)
}

function agree() {
  const [first, second] = readBoth() as [ReturnType<typeof readAll>, ReturnType<typeof readAll>]
  const open = [...first, ...second].filter((s) => s.missing.length || s.wrong.length)
  if (open.length) throw new Error(`Not complete: ${open.map((s) => s.name).join(', ')}`)
  const all = new Map(second.flatMap(({ grades }) => [...grades]))
  const { again, missed, ...rest } = compare(
    first.map((s) => s.grades),
    all
  )
  console.log(rest)
  console.log(`Missed by sheet: ${missed.join(' ')}`)
  console.log(`To be read again: ${again.map((i) => first[i]!.name).join(', ') || 'none'}`)
}

const task = { split: write, check, compare: agree }[positionals[0] ?? '']
if (!task) throw new Error('Say split, check or compare')
task()
