#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI eval harness: console output is the intended report surface */
/**
 * Quick Log understanding eval: did FitCore turn each sentence into the items
 * the user meant, with the right quantities, and nothing extra?
 *
 * Runs the production parser (`lib/ai/quick-log-parser.ts`: same prompt, model
 * order and normalization as `quickLog`) on the labeled inputs in
 * `quick-log-cases.json` and scores what would be saved. Nothing is written to
 * a database.
 *
 * Two modes:
 *   --live    call Gemini (production failover order) and the Modal nutrition
 *             model, and record every attempt to fixtures/quick-log-recordings.json
 *   (default) replay the latest recording for each case through the same
 *             parser and failover code — deterministic, no API calls
 *
 * Usage (from web/):
 *   npm run eval:quicklog                       # replay dev cases that have recordings
 *   npm run eval:quicklog -- --live --subset    # live: dev cases marked live_subset
 *   npm run eval:quicklog -- --live --ids a,b   # live: chosen cases
 *   npm run eval:quicklog -- --split holdout --allow-holdout
 *
 * Live runs spend free-tier quota: --max-gemini-calls (default 16) caps the
 * number of Gemini requests, counting every attempt in the failover order.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Load .env.local when running standalone (Next.js does this automatically in dev).
try {
  const raw = readFileSync(resolve(process.cwd(), '.env.local'), 'utf8')
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const eq = t.indexOf('=')
    if (eq <= 0) continue
    const key = t.slice(0, eq).trim()
    let val = t.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    if (!process.env[key]) process.env[key] = val
  }
} catch {
  // .env.local optional
}

import type { ChatClient } from '../chat-completion'
import type { NutritionApiResponse } from '../nutrition-client'
import type { QuickLogResult } from '../quick-log-parser'
import {
  scoreCase,
  summarize,
  type CaseScore,
  type QuickLogCase,
  type QuickLogOutcome,
} from './quick-log-scoring'

const __dirname = dirname(fileURLToPath(import.meta.url))
const CASES = resolve(__dirname, 'quick-log-cases.json')
const RECORDINGS = resolve(__dirname, 'fixtures', 'quick-log-recordings.json')
const RESULTS_DIR = resolve(__dirname, 'results')

// ── Recording format ─────────────────────────────────────────────────────────

interface ChatAttempt {
  model: string
  ok: boolean
  ms: number
  /** Successful attempt: the completion's model and message content. */
  responseModel?: string | null
  content?: string | null
  /** Failed attempt: HTTP status when there was one, our timeout, or the message. */
  status?: number
  timeout?: boolean
  message?: string
}

interface NutritionCall {
  meal: string
  ok: boolean
  ms: number
  response?: NutritionApiResponse
  error?: { name: string; message: string }
}

interface Recording {
  source: 'live'
  recordedAt: string
  input: string
  promptHash: string
  chat: ChatAttempt[]
  nutrition: NutritionCall[]
  splitMs: number
  nutritionMs: number
  /** The eval's own Gemini budget ran out mid-case: not a real outcome; never scored or replayed. */
  incomplete?: boolean
}

const BUDGET_MESSAGE = 'eval Gemini budget exhausted (not sent)'

type RecordingFile = { version: 1; recordings: Record<string, Recording[]> }

function loadRecordings(): RecordingFile {
  if (!existsSync(RECORDINGS)) return { version: 1, recordings: {} }
  return JSON.parse(readFileSync(RECORDINGS, 'utf8')) as RecordingFile
}

// ── CLI ──────────────────────────────────────────────────────────────────────

function parseArgs(argv: string[]) {
  const value = (flag: string) => {
    const i = argv.indexOf(flag)
    return i >= 0 ? argv[i + 1] : undefined
  }
  return {
    live: argv.includes('--live'),
    split: (value('--split') ?? 'dev') as 'dev' | 'holdout' | 'all',
    subset: argv.includes('--subset'),
    ids: value('--ids')
      ?.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    limit: value('--limit') ? parseInt(value('--limit')!, 10) : undefined,
    tag: value('--tag') ?? (argv.includes('--live') ? 'live' : 'replay'),
    pauseMs: value('--pause') ? parseInt(value('--pause')!, 10) : 4000,
    warm: !argv.includes('--no-warm'),
    allowHoldout: argv.includes('--allow-holdout'),
    maxGeminiCalls: value('--max-gemini-calls') ? parseInt(value('--max-gemini-calls')!, 10) : 16,
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Mirrors how `quickLog` turns a parse into an outcome (minus idempotency and the database). */
async function runParse(
  input: string,
  options: {
    chatClient: ChatClient
    fetchNutrition: (meal: string) => Promise<NutritionApiResponse>
  }
): Promise<{ outcome: QuickLogOutcome; splitMs: number; nutritionMs: number }> {
  const { splitQuickLog, addNutrition, toQuickLogItems, isTransientAiFailure } =
    await import('../quick-log-parser')
  const { ActionError } = await import('../../errors')
  const started = Date.now()
  let splitDone = started
  try {
    const split = await splitQuickLog(input, options)
    splitDone = Date.now()
    const segments = await addNutrition(split.segments, options)
    const finished = Date.now()
    if (segments.length === 0) {
      return {
        outcome: { status: 'nothing_saved', error: ActionError.AI_PARSE_EMPTY },
        splitMs: splitDone - started,
        nutritionMs: finished - splitDone,
      }
    }
    const { results } = toQuickLogItems(segments, new Date().toISOString())
    return {
      outcome: { status: 'saved', items: results },
      splitMs: splitDone - started,
      nutritionMs: finished - splitDone,
    }
  } catch (error) {
    const finished = Date.now()
    return {
      outcome: {
        status: 'nothing_saved',
        error: isTransientAiFailure(error)
          ? ActionError.AI_UNAVAILABLE
          : ActionError.AI_PARSE_FAILED,
      },
      splitMs: (splitDone === started ? finished : splitDone) - started,
      nutritionMs: splitDone === started ? 0 : finished - splitDone,
    }
  }
}

// ── Live: record every attempt ───────────────────────────────────────────────

async function liveClients(budget: { left: number }) {
  const { openai } = await import('../../openaiClient')
  const { fetchNutritionApi } = await import('../nutrition-client')
  const { AttemptTimeoutError } = await import('../model')
  const chat: ChatAttempt[] = []
  const nutrition: NutritionCall[] = []
  // An attempt abandoned on timeout settles after the next model has started
  // (or finished): wait for all of them before the attempts are recorded.
  const pending: Promise<unknown>[] = []

  const chatClient: ChatClient = {
    chat: {
      completions: {
        create: (async (params: { model: string }, options?: { signal?: AbortSignal }) => {
          const entry: ChatAttempt = { model: params.model, ok: false, ms: 0 }
          chat.push(entry) // pushed first so the order is the attempt order
          if (budget.left <= 0) {
            entry.message = BUDGET_MESSAGE
            throw Object.assign(new Error(entry.message), { status: 400 })
          }
          budget.left -= 1
          const started = Date.now()
          const call = (async () => {
            try {
              const completion = await openai.chat.completions.create(
                params as never,
                options as never
              )
              entry.ok = true
              entry.responseModel = (completion as { model?: string }).model ?? null
              entry.content =
                (completion as { choices: { message?: { content?: string | null } }[] }).choices[0]
                  ?.message?.content ?? null
              return completion
            } catch (error) {
              const e = error as { status?: number; message?: string }
              if (options?.signal?.reason instanceof AttemptTimeoutError) entry.timeout = true
              if (typeof e.status === 'number') entry.status = e.status
              entry.message = String(e.message ?? error).slice(0, 300)
              throw error
            } finally {
              entry.ms = Date.now() - started
            }
          })()
          pending.push(call.catch(() => {}))
          return call
        }) as unknown as ChatClient['chat']['completions']['create'],
      },
    },
  }

  const fetchNutrition = async (meal: string) => {
    const started = Date.now()
    const entry: NutritionCall = { meal, ok: false, ms: 0 }
    nutrition.push(entry)
    try {
      const response = await fetchNutritionApi(meal)
      entry.ok = true
      entry.response = response
      return response
    } catch (error) {
      const e = error as Error
      entry.error = { name: e.name, message: String(e.message).slice(0, 300) }
      throw error
    } finally {
      entry.ms = Date.now() - started
    }
  }

  return { chatClient, fetchNutrition, chat, nutrition, settled: () => Promise.all(pending) }
}

// ── Replay: same parser, recorded answers ────────────────────────────────────

async function replayClients(recording: Recording) {
  const { AttemptTimeoutError } = await import('../model')
  let next = 0
  const chatClient: ChatClient = {
    chat: {
      completions: {
        create: (async (params: { model: string }) => {
          const attempt = recording.chat[next++]
          if (!attempt) throw new Error(`replay: no recorded attempt #${next} for ${params.model}`)
          if (attempt.model !== params.model) {
            throw new Error(`replay: expected a call to ${attempt.model}, got ${params.model}`)
          }
          if (attempt.ok) {
            return {
              id: 'replay',
              object: 'chat.completion',
              created: 0,
              model: attempt.responseModel ?? attempt.model,
              choices: [
                {
                  index: 0,
                  finish_reason: 'stop',
                  message: { role: 'assistant', content: attempt.content ?? null },
                },
              ],
            }
          }
          if (attempt.timeout) throw new AttemptTimeoutError(attempt.model, attempt.ms)
          throw Object.assign(
            new Error(attempt.message ?? 'recorded failure'),
            attempt.status ? { status: attempt.status } : {}
          )
        }) as unknown as ChatClient['chat']['completions']['create'],
      },
    },
  }
  const calls = [...recording.nutrition]
  const fetchNutrition = async (meal: string) => {
    const i = calls.findIndex((c) => c.meal === meal)
    if (i < 0) throw new Error(`replay: no recorded nutrition call for "${meal}"`)
    const [call] = calls.splice(i, 1)
    if (call.ok && call.response) return call.response
    throw Object.assign(new Error(call.error?.message ?? 'recorded failure'), {
      name: call.error?.name ?? 'Error',
    })
  }
  return { chatClient, fetchNutrition }
}

// ── Report ───────────────────────────────────────────────────────────────────

const pct = (r: { n: number; of: number }) =>
  r.of ? `${r.n}/${r.of} (${Math.round((100 * r.n) / r.of)}%)` : '0/0'

function describeItem(item: QuickLogResult): string {
  return item.kind === 'food'
    ? `food "${item.name}" ${item.calories} kcal P${item.protein}`
    : `workout "${item.name}" ${item.durationMinutes} min sets=${item.sets ?? '–'} ${item.caloriesBurned} kcal`
}

function printReport(scores: (CaseScore & { source: string; model: string | null })[]) {
  console.log('\nPer case:')
  for (const s of scores) {
    const mark = s.understood ? 'PASS' : 'FAIL'
    console.log(`  ${mark}  ${s.id}  [${s.category}] (${s.source}${s.model ? `, ${s.model}` : ''})`)
    console.log(`        "${s.input}"`)
    if (s.outcome === 'saved')
      for (const item of s.savedItems) console.log(`        → ${describeItem(item)}`)
    else console.log(`        → nothing saved: ${s.error}`)
    for (const f of s.failures) console.log(`        ✗ ${f}`)
    for (const i of s.items) {
      if (i.nutrition) {
        const n = i.nutrition
        console.log(
          `        kcal ${i.label}: ${n.kcal} vs ${n.kcalRange[0]}–${n.kcalRange[1]} (ref ${n.refKcal}) ${n.kcalInRange ? 'in range' : 'OUT'}` +
            (n.proteinRange
              ? `; protein ${n.protein} vs ${n.proteinRange[0]}–${n.proteinRange[1]} ${n.proteinInRange ? 'in' : 'OUT'}`
              : '')
        )
      }
    }
  }
  const sum = summarize(scores)
  console.log('\nSummary:')
  console.log(`  Understood entries:            ${pct(sum.understood)}`)
  for (const [category, c] of Object.entries(sum.byCategory))
    console.log(`    ${category.padEnd(11)} ${pct(c.understood)}`)
  console.log(
    `  Required items present:        ${pct(sum.requiredItemsPresent)}  (merged into another row: ${sum.mergedItems})`
  )
  console.log(`  Quantity checks passed:        ${pct(sum.quantityChecksPassed)}`)
  console.log(`  Extra items saved:             ${sum.extraItems}`)
  console.log(`  No-log inputs saved anyway:    ${pct(sum.noLogFalseSaves)}`)
  console.log(`  Real entries with nothing saved: ${pct(sum.nothingSaved)}`)
  console.log(`  Nutrition kcal in range:       ${pct(sum.nutrition.kcalInRange)}`)
  console.log(`  Nutrition protein in range:    ${pct(sum.nutrition.proteinInRange)}`)
  const med = sum.nutrition.medianAbsPctError
  console.log(
    `  Median |kcal error| vs ref:    ${med === null ? 'n/a' : `${Math.round(med * 100)}%`}`
  )
  return sum
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const { QUICK_LOG_SYSTEM_PROMPT } = await import('../quick-log-parser')
  const promptHash = createHash('sha256').update(QUICK_LOG_SYSTEM_PROMPT).digest('hex').slice(0, 16)
  const all = (JSON.parse(readFileSync(CASES, 'utf8')) as { cases: QuickLogCase[] }).cases

  if ((args.split === 'holdout' || args.split === 'all') && !args.allowHoldout) {
    console.error('Holdout cases are frozen; pass --allow-holdout only when checking a fix.')
    process.exit(1)
  }
  let selected = all.filter((c) => args.split === 'all' || c.split === args.split)
  if (args.ids) selected = selected.filter((c) => args.ids!.includes(c.id))
  if (args.subset) selected = selected.filter((c) => c.live_subset)
  if (args.limit) selected = selected.slice(0, args.limit)

  const file = loadRecordings()
  const scores: (CaseScore & { source: string; model: string | null })[] = []
  const budget = { left: args.maxGeminiCalls }

  if (args.live) {
    const { AI_FAST_MODELS, NUTRITION_PARSE_API_URL } = await import('../model')
    console.log(
      `Live run: ${selected.length} case(s); model order ${AI_FAST_MODELS.join(' → ')}; Gemini budget ${budget.left}`
    )
    if (args.warm) {
      // The app pings the endpoint on dashboard load; do the same so this run
      // measures understanding, not a Modal cold start.
      const started = Date.now()
      const res = await fetch(NUTRITION_PARSE_API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ meal: 'warmup' }),
        signal: AbortSignal.timeout(120_000),
      }).catch((e: Error) => ({ status: `error ${e.name}` }))
      console.log(
        `Nutrition warmup: ${'status' in res ? res.status : '?'} in ${Date.now() - started} ms`
      )
    }
  }

  for (const [index, testCase] of selected.entries()) {
    let source: string
    let model: string | null = null
    let outcome: QuickLogOutcome

    if (args.live) {
      if (budget.left <= 0) {
        console.log(`Gemini budget used up; stopping before ${testCase.id}.`)
        break
      }
      if (index > 0) await sleep(args.pauseMs)
      const clients = await liveClients(budget)
      const run = await runParse(testCase.input, clients)
      await clients.settled()
      outcome = run.outcome
      const incomplete = clients.chat.some((a) => a.message === BUDGET_MESSAGE)
      source = 'live'
      model =
        clients.chat.find((a) => a.ok)?.responseModel ??
        clients.chat.find((a) => a.ok)?.model ??
        null
      const recording: Recording = {
        source: 'live',
        recordedAt: new Date().toISOString(),
        input: testCase.input,
        promptHash,
        chat: clients.chat,
        nutrition: clients.nutrition,
        splitMs: run.splitMs,
        nutritionMs: run.nutritionMs,
        ...(incomplete ? { incomplete: true } : {}),
      }
      ;(file.recordings[testCase.id] ??= []).push(recording)
      mkdirSync(dirname(RECORDINGS), { recursive: true })
      writeFileSync(RECORDINGS, JSON.stringify(file, null, 2) + '\n')
      const attempts = clients.chat
        .map((a) => `${a.model}:${a.ok ? 'ok' : a.timeout ? 'timeout' : (a.status ?? 'err')}`)
        .join(' ')
      console.log(
        `  ${testCase.id}: ${outcome.status} [${attempts}] split ${run.splitMs} ms, nutrition ${run.nutritionMs} ms`
      )
      if (incomplete) {
        console.log(
          `  ${testCase.id}: the eval's Gemini budget ran out mid-case; not scored. Stopping.`
        )
        break
      }
      // Every model unavailable: later cases would only spend more attempts.
      if (
        outcome.status === 'nothing_saved' &&
        outcome.error === 'AI_UNAVAILABLE' &&
        clients.chat.every((a) => !a.ok)
      ) {
        scores.push({ ...scoreCase(testCase, outcome), source, model })
        console.log('Every Gemini model failed; stopping the live run.')
        break
      }
    } else {
      const history = (file.recordings[testCase.id] ?? []).filter((r) => !r.incomplete)
      const recording = history[history.length - 1]
      if (!recording) continue
      if (recording.input !== testCase.input || recording.promptHash !== promptHash) {
        console.log(`  ${testCase.id}: recording is stale (input or prompt changed); skipped`)
        continue
      }
      const clients = await replayClients(recording)
      outcome = (await runParse(testCase.input, clients)).outcome
      source = 'replay'
      model = recording.chat.find((a) => a.ok)?.responseModel ?? null
    }
    scores.push({ ...scoreCase(testCase, outcome), source, model })
  }

  if (!scores.length) {
    console.log('No cases scored (no recordings for the selection? run with --live first).')
    return
  }
  const summary = printReport(scores)
  mkdirSync(RESULTS_DIR, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
  const out = resolve(RESULTS_DIR, `quick-log-${args.tag}-${stamp}.json`)
  writeFileSync(
    out,
    JSON.stringify(
      { evaluatedAt: new Date().toISOString(), args, promptHash, summary, scores },
      null,
      2
    ) + '\n'
  )
  console.log(`\nReport: ${out}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
