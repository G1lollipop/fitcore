#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI: console output is the intended report surface */
/**
 * Asks Google for the two things about a question that the runner reads from files:
 *
 *   npx tsx lib/ai/eval/retrieval/ask.ts queries --max-requests 180   what the coach searches with
 *   npx tsx lib/ai/eval/retrieval/ask.ts vectors --max-texts 400      the vectors of queries and questions
 *
 * `queries` sends each question once through the coach's own first step (`createAgentPlan`), with its
 * real prompt and tools and an invented user of whom nothing is known, and stores the searches it asks
 * for. Nothing is searched or answered. `vectors` embeds what has no vector yet, like `rag-client.ts`.
 * Both save after every request, so running the same command again goes on where it stopped, and both
 * stop at the first refusal for quota. Options: --env <file>, --delay-ms <pause between requests>.
 */
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import {
  readQuestions,
  readVectors,
  SPLITS,
  textKey,
  toBase64,
  writeQuestions,
  writeVectors,
} from './data'

const MODEL = 'gemini-3.5-flash-lite'
/** Of one request to the embedding model. Google counts every text in it against the quota. */
const TEXTS = 50

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    env: { type: 'string', default: '.env.local' },
    'max-requests': { type: 'string', default: '0' },
    'max-texts': { type: 'string', default: '0' },
    'delay-ms': { type: 'string' },
  },
})

const line = readFileSync(values.env, 'utf8')
  .split(/\r?\n/)
  .find((l) => l.startsWith('GOOGLE_AI_STUDIO_API_KEY='))
const key = line
  ?.slice(line.indexOf('=') + 1)
  .trim()
  .replace(/^(["'])(.*)\1$/, '$2')
if (!key) throw new Error(`No GOOGLE_AI_STUDIO_API_KEY in ${values.env}`)
process.env.GOOGLE_AI_STUDIO_API_KEY = key

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function askQueries() {
  // After the key: these modules read it when they load.
  const { createAgentPlan } = await import('@/lib/ai/plan-step')
  const { formatUserBrief } = await import('@/lib/ai/coach-context')
  const { coachFirst } = await import('@/lib/ai/coach-safety-guard')
  const day = {
    foods: 0,
    calories: 0,
    protein: 0,
    carbs: 0,
    fat: 0,
    burned: 0,
    minutes: 0,
    workouts: [],
  }
  const userBrief = formatUserBrief({
    failed: [],
    now: { date: '2026-12-22', time: '17:30' },
    units: { body: 'metric', gym: null },
    goal: null,
    profile: {},
    targets: { custom: false },
    plan: null,
    today: { date: '2026-12-22', ...day },
    earlierDays: [],
    logs: { dietLogs: [], workoutLogs: [] },
  } as unknown as Parameters<typeof formatUserBrief>[0])

  let sent = 0
  for (const split of SPLITS) {
    const questions = readQuestions(split)
    for (const item of questions) {
      if (item.queries || coachFirst(item.question)) continue
      if (sent >= Number(values['max-requests'])) return console.log(`Stopped at ${sent} requests`)
      if (sent++) await pause(Number(values['delay-ms'] ?? 5000))
      try {
        const { parsed } = await createAgentPlan({
          message: item.question,
          userBrief,
          model: MODEL,
        })
        item.queries = parsed.toolCalls.flatMap((call) => {
          if (call.name !== 'query_knowledge_base') return []
          const { query } = JSON.parse(call.arguments) as { query?: unknown }
          return typeof query === 'string' && query.trim() ? [query.trim()] : []
        })
        writeQuestions(split, questions)
      } catch (err) {
        const { status, message } = err as { status?: number; message: string }
        console.warn(`${item.id}: ${status ?? ''} ${message.slice(0, status === 429 ? 3000 : 160)}`)
        if (status === 429) {
          // Which limit it was: only the one for the day means waiting for the reset.
          const limit = message.match(/PerDay|PerMinute/)?.[0] ?? 'not named'
          return console.log(`Quota reached after ${sent} requests, limit: ${limit}`)
        }
      }
    }
  }
  console.log(`${sent} requests sent`)
}

async function askVectors() {
  const file = readVectors()
  const all = SPLITS.flatMap(readQuestions)
  const texts = [
    ...new Set([...all.flatMap((q) => q.queries ?? []), ...all.map((q) => q.question)]),
  ]
  const open = texts
    .filter((text) => !file.vectors[textKey(text)])
    .slice(0, Number(values['max-texts']))
  for (let at = 0; at < open.length; at += TEXTS) {
    if (at) await pause(Number(values['delay-ms'] ?? 65_000))
    const part = open.slice(at, at + TEXTS)
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${file.model}:batchEmbedContents`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key! },
        body: JSON.stringify({
          requests: part.map((text) => ({
            model: `models/${file.model}`,
            content: { parts: [{ text }] },
            taskType: 'RETRIEVAL_QUERY',
            outputDimensionality: file.dim,
          })),
        }),
      }
    )
    if (!response.ok)
      throw new Error(
        `Stopped after ${at} texts (${response.status}): ${(await response.text()).slice(0, 600)}`
      )
    const { embeddings } = (await response.json()) as { embeddings: { values: number[] }[] }
    part.forEach((text, i) => (file.vectors[textKey(text)] = toBase64(embeddings[i]!.values)))
    writeVectors(file)
  }
  console.log(
    `${open.length} texts embedded, ${texts.length - open.length} had a vector or are left`
  )
}

const task = { queries: askQueries, vectors: askVectors }[positionals[0] ?? '']
if (!task) throw new Error('Say queries or vectors')
task().catch((err: Error) => {
  console.error(err.message)
  process.exitCode = 1
})
