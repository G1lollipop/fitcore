#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI: console output is the intended report surface */
/**
 * Real coach answers with today's research text (A) and with twice as much (B), compared blind.
 *
 *   npx tsx lib/ai/eval/answers/run.ts ask --max-requests 6 --questions 3    (--env <file>)
 *   npx tsx lib/ai/eval/answers/run.ts show --out <folder>
 *   npx tsx lib/ai/eval/answers/run.ts take --out <folder>
 *   npx tsx lib/ai/eval/answers/run.ts report
 *
 * `ask` sends one request for each answer, saves after each, and goes on where it stopped. It asks
 * only gemini-3.5-flash-lite, at most 12 times a minute, and stops at the first refusal for quota.
 * `show` writes the sheets for the judges, `take` reads `<sheet>.<judge>.txt` beside them.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import titles from '@/research-index/titles.json'
import {
  readCorpus,
  readJudgements as readEvidence,
  readQuestions,
  readVectors,
  textsByKey,
} from '../retrieval/data'
import { holds, mean } from '../retrieval/score'
import {
  ANSWERS_FILE,
  ASPECTS,
  armsInTurn,
  chosen,
  citedSentences,
  claimSheets,
  isAnswer,
  JUDGEMENTS_FILE,
  JUDGES,
  nextOpen,
  pairSheets,
  QUESTIONS,
  readClaimAnswers,
  readPairAnswers,
  readRows,
  type Answer,
  type Arm,
  type Judgements,
} from './data'
import {
  cases,
  decide,
  interval,
  median,
  preference,
  signTest,
  unsupportedIn,
  unsupportedShare,
  type Case,
  type Interval,
} from './result'
import { claimSheet, pairSheet } from './sheets'

/** Of all runs together. */
const MOST_REQUESTS = 260
/** A little more than 60 s / 12, for each request that was sent. */
const PAUSE_MS = 5_200
const FAILURES_IN_A_ROW = 5
const PAIRS_A_SHEET = 10
const ANSWERS_A_SHEET = 17

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    env: { type: 'string', default: '.env.local' },
    questions: { type: 'string', default: String(QUESTIONS) },
    'max-requests': { type: 'string', default: '0' },
    out: { type: 'string', default: '' },
  },
})
const questions = readQuestions('dev')

async function ask() {
  const line = readFileSync(values.env, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith('GOOGLE_AI_STUDIO_API_KEY='))
  const key = line
    ?.slice(line.indexOf('=') + 1)
    .trim()
    .replace(/^(["'])(.*)\1$/, '$2')
  if (!key) throw new Error(`No GOOGLE_AI_STUDIO_API_KEY in ${values.env}`)
  // The app's own settings, whatever this shell has.
  for (const name of ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'AI_CHAT_MODEL', 'AI_FAST_MODEL'])
    delete process.env[name]
  process.env.GOOGLE_AI_STUDIO_API_KEY = key
  process.env.RESEARCH_BACKEND = 'service'

  const rows = readRows()
  const before = rows.reduce((n, r) => n + r.requests, 0)
  const maxRequests = Math.min(Number(values['max-requests']), MOST_REQUESTS - before)
  const { createCoach } = await import('./turn')
  const coach = await createCoach({ vectors: readVectors().vectors, maxRequests })
  let failures = 0
  while (!coach.stop && coach.sent < maxRequests && failures < FAILURES_IN_A_ROW) {
    const open = nextOpen(questions, rows, Number(values.questions))
    if (!open) break
    const { question, arm } = open
    const began = Date.now()
    const row = await coach.ask(
      question,
      arm,
      armsInTurn(questions, question.id)[0] === arm ? 1 : 2
    )
    if (row.requests || !coach.stop) {
      rows.push(row)
      appendFileSync(ANSWERS_FILE, `${JSON.stringify(row)}\n`)
    }
    failures = isAnswer(row) || row.newSearch ? 0 : failures + 1
    console.log(
      `${question.id} ${arm} ${isAnswer(row) ? `${row.firstTextMs} ms, ${row.tokens.in} in, ${row.tokens.out} out` : row.failed.slice(0, 200)}`
    )
    await new Promise((done) =>
      setTimeout(done, Math.max(0, began + PAUSE_MS * Math.max(1, row.requests) - Date.now()))
    )
  }
  const left = nextOpen(questions, rows, Number(values.questions))
  console.log(
    `${before + coach.sent} requests in all, ${rows.filter(isAnswer).length} answers, ${left ? 'not finished' : 'finished'}${coach.stop ? `: ${coach.stop.message.slice(0, 400)}` : ''}`
  )
}

/** The questions with both answers, and how they stand on the sheets. */
function prepared() {
  const rows = readRows()
  const asked = chosen(questions, rows).filter((q) =>
    (['A', 'B'] as const).every((arm) =>
      rows.some((r) => isAnswer(r) && r.id === q.id && r.arm === arm)
    )
  )
  const ids = new Set(asked.map((q) => q.id))
  const answers = rows.filter(isAnswer).filter((r) => ids.has(r.id))
  const passages = textsByKey(readCorpus())
  const given = (answer: Answer) => answer.given.map((key) => passages.get(key)!)
  return {
    rows,
    asked,
    answers,
    given,
    answerOf: (id: string, arm: Arm) => answers.find((r) => r.id === id && r.arm === arm)!,
    questionOf: (id: string) => asked.find((q) => q.id === id)!,
    pairs: pairSheets([...ids], PAIRS_A_SHEET),
    claims: claimSheets(answers, ANSWERS_A_SHEET),
  }
}

const title = (source: string) => (titles as Record<string, string>)[source] ?? source
const sheetName = (kind: 'pairs' | 'claims', i: number) =>
  `${kind}-${String(i + 1).padStart(2, '0')}`

function show() {
  if (!values.out) throw new Error('Say where to write the sheets: --out <folder>')
  mkdirSync(values.out, { recursive: true })
  const { pairs, claims, answerOf, questionOf, given } = prepared()
  const write = (name: string, text: string) => writeFileSync(join(values.out, `${name}.txt`), text)
  pairs.forEach((sheet, i) =>
    write(
      sheetName('pairs', i),
      pairSheet(
        sheet.map((pair) => {
          const [a, b] = [answerOf(pair.id, 'A'), answerOf(pair.id, 'B')]
          // B's order holds A's, apart from a passage that only fitted into one of them.
          const passages = [...new Set([...given(b), ...given(a)])]
          const [left, right] = pair.left === 'A' ? [a, b] : [b, a]
          return { pair, question: questionOf(pair.id), title, passages, left, right }
        })
      )
    )
  )
  claims.forEach((sheet, i) =>
    write(
      sheetName('claims', i),
      claimSheet(
        sheet.map(({ key, answer }) => ({
          key,
          answer,
          question: questionOf(answer.id),
          title,
          passages: given(answer),
        }))
      )
    )
  )
  console.log(`${pairs.length} sheets of pairs, ${claims.length} of answers`)
}

function take() {
  const { pairs, claims } = prepared()
  const judged: Judgements = { pairs: { opus: {}, sonnet: {} }, claims: { opus: {}, sonnet: {} } }
  const missing: string[] = []
  const read = (name: string, into: (text: string) => void) => {
    const file = join(values.out, `${name}.txt`)
    if (!existsSync(file)) return void missing.push(name)
    try {
      into(readFileSync(file, 'utf8'))
    } catch (error) {
      missing.push(`${name}: ${(error as Error).message}`)
    }
  }
  for (const judge of JUDGES) {
    pairs.forEach((sheet, i) =>
      read(`${sheetName('pairs', i)}.${judge}`, (text) =>
        Object.assign(
          judged.pairs[judge],
          readPairAnswers(
            text,
            sheet.map((p) => p.key)
          )
        )
      )
    )
    claims.forEach((sheet, i) =>
      read(`${sheetName('claims', i)}.${judge}`, (text) => {
        const counts = sheet.map((c) => [c.key, citedSentences(c.answer.raw).length] as const)
        Object.assign(judged.claims[judge], readClaimAnswers(text, Object.fromEntries(counts)))
      })
    )
  }
  if (missing.length) throw new Error(`Not taken:\n${missing.join('\n')}`)
  const lines = (entries: object) =>
    Object.entries(entries)
      .map(([k, v]) => `   ${JSON.stringify(k)}: ${JSON.stringify(v)}`)
      .join(',\n')
  const part = (name: 'pairs' | 'claims') =>
    ` "${name}": {\n${JUDGES.map((j) => `  "${j}": {\n${lines(judged[name][j])}\n  }`).join(',\n')}\n }`
  writeFileSync(JUDGEMENTS_FILE, `{\n${part('pairs')},\n${part('claims')}\n}\n`)
  console.log(
    `Taken: ${pairs.flat().length} pairs and ${claims.flat().length} answers for each judge`
  )
}

const fixed = (x: number, digits = 2) => x.toFixed(digits)
const signed = (x: number, digits = 2) => (x > 0 ? '+' : '') + fixed(x, digits)
const range = ({ value, low, high }: Interval, digits = 2) =>
  `${signed(value, digits)} [${signed(low, digits)}, ${signed(high, digits)}]${low > 0 || high < 0 ? ' *' : ''}`
const percent = (part: number, all: number) => `${part} (${Math.round((100 * part) / all)}%)`

function preferences(rows: Case[]) {
  for (const aspect of ASPECTS) {
    console.log(`  ${aspect}`)
    for (const judge of JUDGES) {
      const said = rows.map((c) => c.said[judge][aspect])
      const [a, b] = [-1, 1].map((x) => said.filter((y) => y === x).length) as [number, number]
      console.log(
        `    ${judge.padEnd(7)} A ${percent(a, rows.length)}  B ${percent(b, rows.length)}  = ${percent(rows.length - a - b, rows.length)}  p ${fixed(signTest(b, a), 3)}`
      )
    }
    console.log(`    both, B against A: ${range(interval(rows, preference(aspect)))}`)
  }
}

function report() {
  const { rows, asked, pairs, claims, given } = prepared()
  const judged = JSON.parse(readFileSync(JUDGEMENTS_FILE, 'utf8')) as Judgements
  const all = cases(rows, pairs.flat(), claims.flat(), judged)
  const evidence = readEvidence('dev')
  const hasAnswer = (id: string, arm: Arm, without: Arm[] = []) => {
    const c = all.find((x) => x.id === id)!
    const other = without.flatMap((o) => c.answers[o].given)
    return given(c.answers[arm]).some(
      (p, i) =>
        !other.includes(c.answers[arm].given[i]!) &&
        evidence[id]!.evidence.some((e) => e.grade === 2 && holds(p, e))
    )
  }

  const failed = rows.filter((r) => !isAnswer(r))
  console.log(
    `${asked.length} questions with both answers, ${rows.reduce((n, r) => n + r.requests, 0)} requests, ${failed.length} attempts without an answer`
  )
  for (const arm of ['A', 'B'] as const)
    console.log(
      `  ${arm}: ${failed.filter((r) => r.arm === arm && 'newSearch' in r).length} left out for a new search, ${failed.filter((r) => r.arm === arm && !('newSearch' in r)).length} failed`
    )

  console.log('\nWhich answer is better: all questions')
  preferences(all)
  const adds = all.filter((c) => hasAnswer(c.id, 'B', ['A']))
  const parts: [string, Case[]][] = [
    ['B adds a passage with a direct answer', adds],
    ['B adds none', all.filter((c) => !adds.includes(c))],
    ['only B has such a passage', all.filter((c) => hasAnswer(c.id, 'B') && !hasAnswer(c.id, 'A'))],
  ]
  for (const [name, part] of parts) {
    console.log(`\n${name}: ${part.length} questions`)
    if (part.length) preferences(part)
  }

  console.log('\nSentences that name a source')
  for (const arm of ['A', 'B'] as const) {
    const count = all.reduce((n, c) => n + c.support.opus[arm].length, 0)
    const letters = (j: (typeof JUDGES)[number], x: string) =>
      all.reduce((n, c) => n + c.support[j][arm].filter((y) => y === x).length, 0)
    const both = all.reduce(
      (n, c) =>
        n +
        c.support.opus[arm].filter((x, i) => x === 'n' && c.support.sonnet[arm][i] === 'n').length,
      0
    )
    console.log(
      `  ${arm}: ${count}, unsupported by opus ${letters('opus', 'n')}, sonnet ${letters('sonnet', 'n')}, both ${both}; held by another passage ${letters('opus', 'o')} / ${letters('sonnet', 'o')}; share ${fixed(100 * unsupportedShare(arm)(all), 1)}%; answers with one or more, both judges: ${all.filter((c) => JUDGES.every((j) => c.support[j][arm].includes('n'))).length}`
    )
  }
  const perAnswer = (r: Case[]) => mean(r.map((c) => unsupportedIn(c, 'B') - unsupportedIn(c, 'A')))
  console.log(`  unsupported for each answer, B - A: ${range(interval(all, perAnswer))}`)
  console.log(
    `  share, B - A: ${range(
      interval(all, (r) => 100 * (unsupportedShare('B')(r) - unsupportedShare('A')(r))),
      1
    )} points`
  )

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

  console.log('\nThe judges')
  const shown = pairs.flat()
  for (const judge of JUDGES) {
    const side = (key: string) => judged.pairs[judge][key]!.overall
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
  const same = all.filter((c) => c.said.opus.overall === c.said.sonnet.overall).length
  const against = all.filter((c) => c.said.opus.overall * c.said.sonnet.overall < 0).length
  console.log(`  overall: same verdict on ${same} of ${all.length}, opposite on ${against}`)
  const letters = all.flatMap((c) =>
    (['A', 'B'] as const).flatMap((arm) =>
      c.support.opus[arm].map((x, i) => [x === 'n', c.support.sonnet[arm][i] === 'n'] as const)
    )
  )
  console.log(
    `  unsupported or not: same on ${letters.filter(([x, y]) => x === y).length} of ${letters.length}`
  )
  console.log('\nThe rule says', decide(all))
}

const task = { ask, show, take, report }[positionals[0] ?? '']
if (!task) throw new Error('Say ask, show, take or report')
Promise.resolve()
  .then(task)
  .catch((err: Error) => {
    console.error(err.message)
    process.exitCode = 1
  })
