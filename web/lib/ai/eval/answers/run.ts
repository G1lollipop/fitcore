#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI: console output is the intended report surface */
/**
 * Two real coach answers to each question, A and B, compared blind. `--test limit` (round 3, the
 * default): 12,000 or 24,000 characters of research. `--test rules` (round 4): the old or the new
 * wording of when a sentence gets the number of a source. `--test trial-1` to `trial-4`: only the
 * claims of a wording; 3 and 4 (round 5) have words of the passage beside each number.
 *
 *   npx tsx lib/ai/eval/answers/run.ts ask --test rules --max-requests 6 --questions 3    (--env <file>)
 *   npx tsx lib/ai/eval/answers/run.ts show --test rules --out <folder>
 *   npx tsx lib/ai/eval/answers/run.ts take --test rules --out <folder>
 *   npx tsx lib/ai/eval/answers/run.ts report --test rules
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
  ASPECTS,
  armsInTurn,
  asCounted,
  chosen,
  citedSentences,
  claimSheets,
  isAnswer,
  JUDGES,
  nextOpen,
  pairSheets,
  readClaimAnswers,
  readPairAnswers,
  readReasons,
  readRows,
  rowsOf,
  TESTS,
  type Answer,
  type Arm,
  type Judgements,
  type Test,
} from './data'
import {
  cases,
  citing,
  decide,
  decideRules,
  interval,
  median,
  preference,
  shareDifference,
  signTest,
  unsupportedIn,
  unsupportedShare,
  type Case,
  type Interval,
} from './result'
import { claimSheet, pairSheet } from './sheets'

/** A little more than 60 s / 12, for each request that was sent. */
const PAUSE_MS = 5_200
const FAILURES_IN_A_ROW = 5
const PAIRS_A_SHEET = 10
const ANSWERS_A_SHEET = 17

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    env: { type: 'string', default: '.env.local' },
    test: { type: 'string', default: 'limit' },
    questions: { type: 'string' },
    'max-requests': { type: 'string', default: '0' },
    out: { type: 'string', default: '' },
  },
})
if (!Object.hasOwn(TESTS, values.test))
  throw new Error(`--test is one of ${Object.keys(TESTS).join(', ')}`)
const test: Test = TESTS[values.test as keyof typeof TESTS]
const ARMS = ['A', 'B'] as const
const wanted = Number(values.questions ?? test.questions)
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

  const rows = rowsOf(test)
  const before = readRows(test.answers).reduce((n, r) => n + r.requests, 0)
  const maxRequests = Math.min(Number(values['max-requests']), test.mostRequests - before)
  const { createCoach } = await import('./turn')
  const coach = await createCoach({ arms: test.arms, vectors: readVectors().vectors, maxRequests })
  let failures = 0
  while (!coach.stop && coach.sent < maxRequests && failures < FAILURES_IN_A_ROW) {
    const open = nextOpen(questions, rows, wanted, test.from)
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
      appendFileSync(test.answers, `${JSON.stringify(row)}\n`)
    }
    failures = isAnswer(row) || row.newSearch ? 0 : failures + 1
    console.log(
      `${question.id} ${arm} ${isAnswer(row) ? `${row.firstTextMs} ms, ${row.tokens.in} in, ${row.tokens.out} out` : row.failed.slice(0, 200)}`
    )
    await new Promise((done) =>
      setTimeout(done, Math.max(0, began + PAUSE_MS * Math.max(1, row.requests) - Date.now()))
    )
  }
  const left = nextOpen(questions, rows, wanted, test.from)
  console.log(
    `${before + coach.sent} requests in all, ${rows.filter(isAnswer).length} answers, ${left ? 'not finished' : 'finished'}${coach.stop ? `: ${coach.stop.message.slice(0, 400)}` : ''}`
  )
}

/** The questions with both answers, and how they stand on the sheets. */
function prepared() {
  const rows = rowsOf(test)
  const asked = chosen(questions, rows, wanted, test.from).filter((q) =>
    ARMS.every((arm) => rows.some((r) => isAnswer(r) && r.id === q.id && r.arm === arm))
  )
  const ids = new Set(asked.map((q) => q.id))
  const passages = textsByKey(readCorpus())
  const given = (answer: Answer) => answer.given.map((key) => passages.get(key)!)
  const written = rows.filter(isAnswer).filter((r) => ids.has(r.id))
  const answers = written.map((r) => asCounted(r, test.arms[r.arm], given(r)))
  return {
    rows,
    written,
    asked,
    answers,
    given,
    answerOf: (id: string, arm: Arm) => answers.find((r) => r.id === id && r.arm === arm)!,
    questionOf: (id: string) => asked.find((q) => q.id === id)!,
    pairs: test.trial ? [] : pairSheets([...ids], PAIRS_A_SHEET),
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
  const judged = {
    pairs: { opus: {}, sonnet: {} },
    claims: { opus: {}, sonnet: {} },
    reasons: { opus: {}, sonnet: {} },
  } satisfies Judgements
  const missing: string[] = []
  const read = (name: string, judge: (typeof JUDGES)[number], into: (text: string) => void) => {
    const file = join(values.out, `${name}.${judge}.txt`)
    if (!existsSync(file)) return void missing.push(`${name}.${judge}`)
    try {
      const text = readFileSync(file, 'utf8')
      into(text)
      Object.assign(judged.reasons[judge], readReasons(text))
    } catch (error) {
      missing.push(`${name}.${judge}: ${(error as Error).message}`)
    }
  }
  for (const judge of JUDGES) {
    pairs.forEach((sheet, i) =>
      read(sheetName('pairs', i), judge, (text) =>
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
      read(sheetName('claims', i), judge, (text) => {
        const counts = sheet.map((c) => [c.key, citedSentences(c.answer).length] as const)
        Object.assign(judged.claims[judge], readClaimAnswers(text, Object.fromEntries(counts)))
      })
    )
  }
  if (missing.length) throw new Error(`Not taken:\n${missing.join('\n')}`)
  const lines = (entries: object) =>
    Object.entries(entries)
      .map(([k, v]) => `   ${JSON.stringify(k)}: ${JSON.stringify(v)}`)
      .join(',\n')
  const part = (name: 'pairs' | 'claims' | 'reasons') =>
    ` "${name}": {\n${JUDGES.map((j) => `  "${j}": {\n${lines(judged[name][j])}\n  }`).join(',\n')}\n }`
  writeFileSync(
    test.judgements,
    `{\n${part('pairs')},\n${part('claims')},\n${part('reasons')}\n}\n`
  )
  console.log(
    `Taken: ${pairs.flat().length} pairs and ${claims.flat().length} answers for each judge`
  )
}

/** In a trial no pairs are judged, so every preference is 0. */
const NO_DIFFERENCE = { overall: '=', answers: '=', correct: '=', useful: '=' } as const
const asPair = (id: string) => ({ key: id, id, left: 'A' as Arm, repeat: false })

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

/** Beside the judgements: the numbers the model wrote, those the app counted, and who still names a work. */
function markers(direct: string[]) {
  const { written, answers } = prepared()
  console.log('Numbers of works')
  for (const arm of ARMS) {
    const raw = written.filter((a) => a.arm === arm).map((a) => a.raw)
    const mine = answers.filter((a) => a.arm === arm)
    const marks = raw.join('\n').match(/\[\s*\d{1,2}(?:\s*[,;]\s*\d{1,2})*\s*[:\]]/g) ?? []
    const alone = marks.filter((m) => m.endsWith(']')).length
    const naming = mine.filter((a) => direct.includes(a.id) && a.cited.length).length
    console.log(
      `  ${arm}: ${marks.length} markers, ${alone} without words; a work is listed for ${naming} of ${direct.length} questions that a passage answers`
    )
  }
}

function report() {
  const { rows, asked, pairs, claims, given, answers, answerOf } = prepared()
  const evidence = readEvidence('dev')
  if (test.trial) {
    const answered = (id: string, arm: Arm) =>
      given(answerOf(id, arm)).some((p) =>
        evidence[id]!.evidence.some((e) => e.grade === 2 && holds(p, e))
      )
    markers(asked.map((q) => q.id).filter((id) => ARMS.every((arm) => answered(id, arm))))
    if (!existsSync(test.judgements)) return console.log('No judge has read the sentences.')
  }
  const judged = JSON.parse(readFileSync(test.judgements, 'utf8')) as Judgements
  const shownOnce = test.trial ? asked.map((q) => asPair(q.id)) : pairs.flat()
  if (test.trial)
    for (const judge of JUDGES)
      judged.pairs[judge] = Object.fromEntries(shownOnce.map((p) => [p.key, NO_DIFFERENCE]))
  const all = cases(answers, shownOnce, claims.flat(), judged)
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
  for (const arm of ARMS)
    console.log(
      `  ${arm}: ${failed.filter((r) => r.arm === arm && 'newSearch' in r).length} left out for a new search, ${failed.filter((r) => r.arm === arm && !('newSearch' in r)).length} failed`
    )

  if (!test.trial) {
    console.log('\nWhich answer is better: all questions')
    preferences(all)
  }
  const adds = all.filter((c) => hasAnswer(c.id, 'B', ['A']))
  const parts: [string, Case[]][] = [
    ['B adds a passage with a direct answer', adds],
    ['B adds none', all.filter((c) => !adds.includes(c))],
    ['only B has such a passage', all.filter((c) => hasAnswer(c.id, 'B') && !hasAnswer(c.id, 'A'))],
  ]
  for (const [name, part] of test.trial ? [] : parts) {
    console.log(`\n${name}: ${part.length} questions`)
    if (part.length) preferences(part)
  }

  console.log('\nSentences that name a source')
  for (const arm of ARMS) {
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
  const points = (r: Case[]) => 100 * shareDifference(r)
  console.log(`  share, B - A: ${range(interval(all, points), 1)} points`)
  const bothCite = all.filter((c) => ARMS.every((arm) => c.support.opus[arm].length))
  const ofAnswer = (c: Case, arm: Arm) => unsupportedIn(c, arm) / c.support.opus[arm].length
  const paired = (r: Case[]) => 100 * mean(r.map((c) => ofAnswer(c, 'B') - ofAnswer(c, 'A')))
  console.log(
    `  share within an answer, B - A, the ${bothCite.length} questions where both name a source: ${range(interval(bothCite, paired), 1)} points`
  )
  const supported = (c: Case, arm: Arm) => c.support.opus[arm].length - unsupportedIn(c, arm)
  const more = (r: Case[]) => mean(r.map((c) => supported(c, 'B') - supported(c, 'A')))
  console.log(`  supported for each answer, B - A: ${range(interval(all, more))}`)

  const direct = all.filter((c) => hasAnswer(c.id, 'A') && hasAnswer(c.id, 'B'))
  const others = all.filter((c) => !direct.includes(c))
  console.log('\nAnswers that name a work, A / B')
  for (const [name, part] of [
    ['a passage answers the question', direct],
    ['none does, or only in one arm', others],
  ] as const)
    console.log(
      `  ${name}: ${ARMS.map((arm) => percent(Math.round(citing(arm, part) * part.length), part.length)).join(' / ')} of ${part.length}, B - A ${range(
        interval(part, (r) => 100 * (citing('B', r) - citing('A', r))),
        0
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

  if (test.trial) return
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
    ARMS.flatMap((arm) =>
      c.support.opus[arm].map((x, i) => [x === 'n', c.support.sonnet[arm][i] === 'n'] as const)
    )
  )
  console.log(
    `  unsupported or not: same on ${letters.filter(([x, y]) => x === y).length} of ${letters.length}`
  )
  console.log('\nThe rule says', values.test === 'rules' ? decideRules(all, direct) : decide(all))
}

const task = { ask, show, take, report }[positionals[0] ?? '']
if (!task) throw new Error('Say ask, show, take or report')
Promise.resolve()
  .then(task)
  .catch((err: Error) => {
    console.error(err.message)
    process.exitCode = 1
  })
