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
 * `--test models` (G4 of docs/rag-experiments-2.md): what the small or the large embedding model finds
 * for the test questions. It also needs --pieces <folder of the base's passages.jsonl>. Its lists are made with
 *
 *   npx tsx lib/ai/eval/answers/run.ts lists --test models --data <folder> --base <folder> --asked <folder>
 *
 * `--rehearse <folder>` keeps everything there and asks a stand-in: no key, no network.
 * `ask` sends one request for each answer, saves after each, and goes on where it stopped. It asks
 * only gemini-3.5-flash-lite, at most 10 times a minute, and stops at the first refusal for quota.
 * `show` writes the sheets for the judges, `take` reads `<sheet>.<judge>.txt` beside them.
 * `--judge grok-4.7` takes that one judge from `<sheet>.grok.txt`; left out, opus and sonnet.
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
  type Passage,
} from '../retrieval/data'
import { holds, mean, type Piece } from '../retrieval/score'
import {
  ASPECTS,
  armsInTurn,
  asCounted,
  chosen,
  citedSentences,
  claimSheets,
  fileOf,
  isAnswer,
  JUDGES,
  judgesIn,
  judgesTaken,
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
  type Judge,
  type Judgements,
  type Test,
} from './data'
import {
  cases,
  citing,
  decide,
  decideRules,
  interval,
  preference,
  shareDifference,
  unsupportedIn,
  unsupportedShare,
  type Case,
} from './result'
import { makeLists, readPieces, type Lists } from './lists'
import { reportModels } from './models'
import { costs, fixed, percent, preferences, range, steadiness } from './print'
import { claimSheet, pairSheet } from './sheets'
import { standIn } from './stand-in'

/** A little more than 60 s / 10, for each request that was sent. */
const PAUSE_MS = 6_200
const FAILURES_IN_A_ROW = 5
const PAIRS_A_SHEET = 10
const ANSWERS_A_SHEET = 17
/** With stored lists every answer has 24,000 characters. */
const FULL_ANSWERS_A_SHEET = 13

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    env: { type: 'string', default: '.env.local' },
    test: { type: 'string', default: 'limit' },
    questions: { type: 'string' },
    'max-requests': { type: 'string', default: '0' },
    out: { type: 'string', default: '' },
    pieces: { type: 'string', default: '' },
    data: { type: 'string', default: '' },
    base: { type: 'string', default: '' },
    asked: { type: 'string', default: '' },
    rehearse: { type: 'string' },
    judge: { type: 'string' },
  },
})
if (!Object.hasOwn(TESTS, values.test))
  throw new Error(`--test is one of ${Object.keys(TESTS).join(', ')}`)
const chosenTest: Test = TESTS[values.test as keyof typeof TESTS]
const { rehearse } = values
if (rehearse && !chosenTest.stored) throw new Error('--rehearse is only for --test models')
const test: Test = rehearse
  ? {
      ...chosenTest,
      answers: join(rehearse, 'answers.jsonl'),
      judgements: join(rehearse, 'judgements.json'),
    }
  : chosenTest
const ARMS = ['A', 'B'] as const
const wanted = Number(values.questions ?? test.questions)
const part = test.stored ? 'test' : 'dev'
const questions = readQuestions(part)

/** Every text that an answer can have been given, and with stored lists what each arm is given. */
function readTexts() {
  if (!test.stored) return { texts: textsByKey(readCorpus()) }
  if (!values.pieces) throw new Error('Say where the pieces are: --pieces <folder>')
  const texts = readPieces(values.pieces)
  const lists = JSON.parse(readFileSync(test.stored.lists, 'utf8')) as Lists
  const listOf = (id: string, arm: Arm) =>
    lists[id]![arm].map((key) => {
      const piece = texts.get(key)
      if (!piece) throw new Error(`${values.pieces} does not hold the piece ${key}`)
      return piece
    })
  return { texts, listOf }
}

function lists() {
  if (!test.stored) throw new Error('Only --test models has lists')
  const made = makeLists({ data: values.data, base: values.base, asked: values.asked })
  const rows = Object.entries(made).map(
    ([id, arms]) => `${JSON.stringify(id)}:${JSON.stringify(arms)}`
  )
  writeFileSync(test.stored.lists, `{\n${rows.join(',\n')}\n}\n`)
  const same = Object.values(made).filter(({ A, B }) => A.join() === B.join()).length
  console.log(`${rows.length} questions, ${same} with the same list in both arms`)
}

function readKey(): string {
  const line = readFileSync(values.env, 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith('GOOGLE_AI_STUDIO_API_KEY='))
  const key = line
    ?.slice(line.indexOf('=') + 1)
    .trim()
    .replace(/^(["'])(.*)\1$/, '$2')
  if (!key) throw new Error(`No GOOGLE_AI_STUDIO_API_KEY in ${values.env}`)
  return key
}

async function ask() {
  const key = rehearse ? 'none' : readKey()
  if (rehearse) {
    mkdirSync(rehearse, { recursive: true })
    globalThis.fetch = () => Promise.reject(new Error('A rehearsal has no network'))
  }
  // The app's own settings, whatever this shell has.
  for (const name of ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'AI_CHAT_MODEL', 'AI_FAST_MODEL'])
    delete process.env[name]
  process.env.GOOGLE_AI_STUDIO_API_KEY = key
  process.env.RESEARCH_BACKEND = 'service'

  const rows = rowsOf(test)
  const before = readRows(test.answers).reduce((n, r) => n + r.requests, 0)
  const maxRequests = Math.min(Number(values['max-requests']), test.mostRequests - before)
  const { createCoach } = await import('./turn')
  const coach = await createCoach({
    arms: test.arms,
    vectors: test.stored ? {} : readVectors().vectors,
    maxRequests,
    listOf: readTexts().listOf,
    ...(rehearse && { send: standIn(before) }),
  })
  let failures = 0
  while (!coach.stop && coach.sent < maxRequests && failures < FAILURES_IN_A_ROW) {
    const open = nextOpen(questions, rows, wanted, test)
    if (!open) break
    const { question, arm } = open
    const began = Date.now()
    const row = await coach.ask(
      question,
      arm,
      armsInTurn(questions, question.id, test)[0] === arm ? 1 : 2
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
      setTimeout(
        done,
        rehearse ? 0 : Math.max(0, began + PAUSE_MS * Math.max(1, row.requests) - Date.now())
      )
    )
  }
  const left = nextOpen(questions, rows, wanted, test)
  console.log(
    `${before + coach.sent} requests in all, ${rows.filter(isAnswer).length} answers, ${left ? 'not finished' : 'finished'}${coach.stop ? `: ${coach.stop.message.slice(0, 400)}` : ''}`
  )
}

/** The questions with both answers, and how they stand on the sheets. */
function prepared() {
  const rows = rowsOf(test)
  const asked = chosen(questions, rows, wanted, test).filter((q) =>
    ARMS.every((arm) => rows.some((r) => isAnswer(r) && r.id === q.id && r.arm === arm))
  )
  const ids = new Set(asked.map((q) => q.id))
  const passages = readTexts().texts
  const given = (answer: Answer) => answer.given.map((key) => passages.get(key)!)
  const written = rows.filter(isAnswer).filter((r) => ids.has(r.id))
  const answers = written.map((r) => asCounted(r, test.arms[r.arm], given(r)))
  const early = new Set(asked.slice(0, test.stored?.claimsOfBoth).map((q) => q.id))
  const size = test.stored ? FULL_ANSWERS_A_SHEET : ANSWERS_A_SHEET
  const forBoth = claimSheets(
    answers.filter((a) => early.has(a.id)),
    size
  )
  return {
    rows,
    written,
    asked,
    answers,
    given,
    answerOf: (id: string, arm: Arm) => answers.find((r) => r.id === id && r.arm === arm)!,
    questionOf: (id: string) => asked.find((q) => q.id === id)!,
    pairs: test.trial ? [] : pairSheets([...ids], PAIRS_A_SHEET),
    /** The first `forBoth` sheets go to both judges, the others only to Opus. */
    forBoth: forBoth.length,
    claims: [
      ...forBoth,
      ...claimSheets(
        answers.filter((a) => !early.has(a.id)),
        size,
        forBoth.flat().length
      ),
    ],
  }
}

const byPlace = (a: Passage, b: Passage) =>
  a.source === b.source ? (a as Piece).at[0] - (b as Piece).at[0] : a.source < b.source ? -1 : 1
const title = (source: string) => (titles as Record<string, string>)[source] ?? source
const sheetName = (kind: 'pairs' | 'claims', i: number) =>
  `${kind}-${String(i + 1).padStart(2, '0')}`

function show() {
  if (!values.out) throw new Error('Say where to write the sheets: --out <folder>')
  mkdirSync(values.out, { recursive: true })
  const { pairs, claims, forBoth, answerOf, questionOf, given } = prepared()
  const write = (name: string, text: string) => writeFileSync(join(values.out, `${name}.txt`), text)
  pairs.forEach((sheet, i) =>
    write(
      sheetName('pairs', i),
      pairSheet(
        sheet.map((pair) => {
          const [a, b] = [answerOf(pair.id, 'A'), answerOf(pair.id, 'B')]
          // B's order holds A's, apart from a passage that only fitted into one of them. Two lists that
          // both have their own pieces are put in the order of the text, which tells neither apart.
          const both = [...new Set([...given(b), ...given(a)])]
          const passages = test.stored ? both.sort(byPlace) : both
          const [left, right] = pair.left === 'A' ? [a, b] : [b, a]
          return { pair, question: questionOf(pair.id), title, passages, left, right }
        }),
        Boolean(test.stored)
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
  console.log(
    `${pairs.length} sheets of pairs, ${claims.length} of answers${test.stored ? `, the first ${forBoth} for both judges` : ''}`
  )
}

function take() {
  if (!values.out) throw new Error('Say where the sheets are: --out <folder>')
  const judges = judgesTaken(values.judge)
  const { pairs, claims, forBoth } = prepared()
  const judged = { pairs: {}, claims: {}, reasons: {} } as Judgements
  for (const judge of judges) {
    judged.pairs[judge] = {}
    judged.claims[judge] = {}
    judged.reasons![judge] = {}
  }
  const missing: string[] = []
  const read = (name: string, judge: Judge, into: (text: string) => void) => {
    const file = join(values.out, `${name}.${fileOf(judge)}.txt`)
    if (!existsSync(file)) return void missing.push(`${name}.${fileOf(judge)}`)
    try {
      const text = readFileSync(file, 'utf8')
      into(text)
      Object.assign(judged.reasons![judge]!, readReasons(text))
    } catch (error) {
      missing.push(`${name}.${fileOf(judge)}: ${(error as Error).message}`)
    }
  }
  for (const judge of judges) {
    pairs.forEach((sheet, i) =>
      read(sheetName('pairs', i), judge, (text) =>
        Object.assign(
          judged.pairs[judge]!,
          readPairAnswers(
            text,
            sheet.map((p) => p.key),
            Boolean(test.stored)
          )
        )
      )
    )
    const own = test.stored && judge === 'sonnet' ? claims.slice(0, forBoth) : claims
    own.forEach((sheet, i) =>
      read(sheetName('claims', i), judge, (text) => {
        const counts = sheet.map((c) => [c.key, citedSentences(c.answer).length] as const)
        Object.assign(judged.claims[judge]!, readClaimAnswers(text, Object.fromEntries(counts)))
      })
    )
  }
  if (missing.length) throw new Error(`Not taken:\n${missing.join('\n')}`)
  const lines = (entries: object) =>
    Object.entries(entries)
      .map(([k, v]) => `   ${JSON.stringify(k)}: ${JSON.stringify(v)}`)
      .join(',\n')
  const part = (name: 'pairs' | 'claims' | 'reasons') =>
    ` "${name}": {\n${judges
      .map((j) => `  "${j}": {\n${lines(judged[name]![j]!)}\n  }`)
      .join(',\n')}\n }`
  writeFileSync(
    test.judgements,
    `{\n${part('pairs')},\n${part('claims')},\n${part('reasons')}\n}\n`
  )
  console.log(
    `Taken: ${pairs.flat().length} pairs for each judge, and ${judges.map((j) => `${Object.keys(judged.claims[j]!).length} answers by ${j}`).join(', ')}`
  )
}

/** In a trial no pairs are judged, so every preference is 0. */
const NO_DIFFERENCE = { overall: '=', answers: '=', correct: '=', useful: '=' } as const
const asPair = (id: string) => ({ key: id, id, left: 'A' as Arm, repeat: false })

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
  const evidence = readEvidence(part)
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
  if (test.stored) {
    console.log(`Judges: ${judgesIn(judged).join(', ')}`)
    return reportModels({ all, rows, pairs: pairs.flat(), judged, evidence, given })
  }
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
    const count = all.reduce((n, c) => n + (c.support.opus?.[arm] ?? []).length, 0)
    const letters = (j: (typeof JUDGES)[number], x: string) =>
      all.reduce((n, c) => n + (c.support[j]?.[arm] ?? []).filter((y) => y === x).length, 0)
    const both = all.reduce(
      (n, c) =>
        n +
        (c.support.opus?.[arm] ?? []).filter(
          (x, i) => x === 'n' && c.support.sonnet?.[arm]?.[i] === 'n'
        ).length,
      0
    )
    console.log(
      `  ${arm}: ${count}, unsupported by opus ${letters('opus', 'n')}, sonnet ${letters('sonnet', 'n')}, both ${both}; held by another passage ${letters('opus', 'o')} / ${letters('sonnet', 'o')}; share ${fixed(100 * unsupportedShare(arm)(all), 1)}%; answers with one or more, both judges: ${all.filter((c) => JUDGES.every((j) => (c.support[j]?.[arm] ?? []).includes('n'))).length}`
    )
  }
  const perAnswer = (r: Case[]) => mean(r.map((c) => unsupportedIn(c, 'B') - unsupportedIn(c, 'A')))
  console.log(`  unsupported for each answer, B - A: ${range(interval(all, perAnswer))}`)
  const points = (r: Case[]) => 100 * shareDifference(r)
  console.log(`  share, B - A: ${range(interval(all, points), 1)} points`)
  const bothCite = all.filter((c) => ARMS.every((arm) => (c.support.opus?.[arm] ?? []).length))
  const ofAnswer = (c: Case, arm: Arm) =>
    unsupportedIn(c, arm) / (c.support.opus?.[arm] ?? []).length
  const paired = (r: Case[]) => 100 * mean(r.map((c) => ofAnswer(c, 'B') - ofAnswer(c, 'A')))
  console.log(
    `  share within an answer, B - A, the ${bothCite.length} questions where both name a source: ${range(interval(bothCite, paired), 1)} points`
  )
  const supported = (c: Case, arm: Arm) =>
    (c.support.opus?.[arm] ?? []).length - unsupportedIn(c, arm)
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

  costs(all)
  if (test.trial) return
  steadiness(all, pairs.flat(), judged)
  const letters = all.flatMap((c) =>
    ARMS.flatMap((arm) =>
      (c.support.opus?.[arm] ?? []).map(
        (x, i) => [x === 'n', c.support.sonnet?.[arm]?.[i] === 'n'] as const
      )
    )
  )
  console.log(
    `  unsupported or not: same on ${letters.filter(([x, y]) => x === y).length} of ${letters.length}`
  )
  console.log('\nThe rule says', values.test === 'rules' ? decideRules(all, direct) : decide(all))
}

const task = { lists, ask, show, take, report }[positionals[0] ?? '']
if (!task) throw new Error('Say lists, ask, show, take or report')
Promise.resolve()
  .then(task)
  .catch((err: Error) => {
    console.error(err.message)
    process.exitCode = 1
  })
