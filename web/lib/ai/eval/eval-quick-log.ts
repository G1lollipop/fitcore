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
 *   npm run eval:quicklog -- --split intent --allow-holdout   # frozen cases for the non-log fix
 *   npm run eval:quicklog -- --subset --qwen-late   # replay as if every Qwen call missed the budget
 *   npm run eval:quicklog -- --live --ids a,b --model gemini-3.5-flash-lite   # one model, no failover
 *
 * Live runs spend free-tier quota: --max-gemini-calls (default 16) caps the
 * number of Gemini requests, counting every attempt in the failover order.
 *
 * --model (eval only) sends every split to that one model and never fails over
 * to another; production keeps its order (`lib/ai/model.ts`). Its recordings
 * carry `onlyModel` and replay only with the same --model, so the default
 * replay stays on production-order recordings.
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
import type { ParsedSegment, QuickLogResult } from '../quick-log-parser'
import {
  scoreCase,
  summarize,
  type CaseScore,
  type QuickLogCase,
  type ItemEstimates,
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
  /**
   * The Qwen time budget the parser applied during this run (ms), or null when
   * the parser had none (the baseline waited for every Qwen call). Qwen calls
   * are recorded until they settle, also when they finished after the budget.
   */
  qwenBudgetMs?: number | null
  /** The eval's own Gemini budget ran out mid-case: not a real outcome; never scored or replayed. */
  incomplete?: boolean
  /** Recorded with --model: the split went to this one model, with no failover. */
  onlyModel?: string
}

const BUDGET_MESSAGE = 'eval Gemini budget exhausted (not sent)'
const ONLY_MODEL_MESSAGE = 'eval --model: one model only; no failover attempt sent'

/**
 * With --model, the parser's failover order still asks for its next model when
 * the one model fails. That request is never sent: it fails as "unavailable"
 * (503), so the run ends as a provider failure, as it would with every model down.
 */
function onlyModelRefusal(): Error {
  return Object.assign(new Error(ONLY_MODEL_MESSAGE), { status: 503 })
}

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
    split: (value('--split') ?? 'dev') as 'dev' | 'holdout' | 'intent' | 'all',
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
    // Replay only: treat every recorded Qwen call as missing the budget, i.e.
    // what the product saves when the nutrition model is cold.
    qwenLate: argv.includes('--qwen-late'),
    /** Eval only: every split goes to this one model, with no failover. */
    model: value('--model'),
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Mirrors how `quickLog` turns a parse into an outcome (minus idempotency and the database). */
async function runParse(
  input: string,
  options: {
    chatClient: ChatClient
    fetchNutrition: (meal: string) => Promise<NutritionApiResponse>
    /** Passed through to parsers that apply a Qwen budget; ignored by the baseline parser. */
    qwenBudgetMs?: number
  }
): Promise<{
  outcome: QuickLogOutcome
  splitMs: number
  nutritionMs: number
  splitSegments: ParsedSegment[]
}> {
  const { splitQuickLog, addNutrition, toQuickLogItems, isTransientAiFailure } =
    await import('../quick-log-parser')
  const { ActionError } = await import('../../errors')
  const started = Date.now()
  let splitDone = started
  let splitSegments: ParsedSegment[] = []
  try {
    const split = await splitQuickLog(input, options)
    splitDone = Date.now()
    splitSegments = split.segments
    // A parser that can tell "this logs nothing" apart from an unusable reply
    // says so on the split; the action then saves nothing and shows a neutral
    // message. Parsers without it report an empty split as AI_PARSE_EMPTY below.
    if ((split as { nothingToLog?: boolean }).nothingToLog === true) {
      return {
        outcome: { status: 'nothing_to_log' },
        splitMs: splitDone - started,
        nutritionMs: 0,
        splitSegments,
      }
    }
    const segments = await addNutrition(split.segments, options)
    const finished = Date.now()
    if (segments.length === 0) {
      return {
        outcome: { status: 'nothing_saved', error: ActionError.AI_PARSE_EMPTY },
        splitMs: splitDone - started,
        nutritionMs: finished - splitDone,
        splitSegments,
      }
    }
    const { results } = toQuickLogItems(segments, new Date().toISOString())
    return {
      outcome: { status: 'saved', items: results },
      splitMs: splitDone - started,
      nutritionMs: finished - splitDone,
      splitSegments,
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
      splitSegments,
    }
  }
}

// ── Live: record every attempt ───────────────────────────────────────────────

async function liveClients(budget: { left: number }, onlyModel?: string) {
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
        create: (async (requested: { model: string }, options?: { signal?: AbortSignal }) => {
          if (onlyModel && chat.length > 0) throw onlyModelRefusal()
          const params = onlyModel ? { ...requested, model: onlyModel } : requested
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

  const fetchNutrition = (meal: string) => {
    const started = Date.now()
    const entry: NutritionCall = { meal, ok: false, ms: 0 }
    nutrition.push(entry)
    const call = (async () => {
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
    })()
    // A call that misses the parser's budget keeps running; record it anyway.
    pending.push(call.catch(() => {}))
    return call
  }

  return { chatClient, fetchNutrition, chat, nutrition, settled: () => Promise.all(pending) }
}

// ── Replay: same parser, recorded answers ────────────────────────────────────

/**
 * Replays a recording. When the parser applies a Qwen budget, a Qwen call that
 * took longer than the budget recorded for the run (or every call, with
 * `forceLate`) never answers during replay, so the parser makes the same
 * fallback decision it made live; replay then runs with a 20 ms budget.
 */
async function replayClients(
  recording: Recording,
  opts: { parserBudgetMs: number | null; forceLate: boolean }
) {
  const { AttemptTimeoutError } = await import('../model')
  if (opts.forceLate && opts.parserBudgetMs === null) {
    throw new Error('--qwen-late needs a parser with a Qwen budget')
  }
  const lateAfter =
    opts.parserBudgetMs === null ? null : (recording.qwenBudgetMs ?? opts.parserBudgetMs)
  let next = 0
  const chatClient: ChatClient = {
    chat: {
      completions: {
        create: (async (requested: { model: string }) => {
          if (recording.onlyModel && next > 0) throw onlyModelRefusal()
          const params = recording.onlyModel ? { model: recording.onlyModel } : requested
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
    if (lateAfter !== null && (opts.forceLate || call.ms > lateAfter)) {
      return new Promise<NutritionApiResponse>(() => {}) // answered after the budget: never, here
    }
    if (call.ok && call.response) return call.response
    throw Object.assign(new Error(call.error?.message ?? 'recorded failure'), {
      name: call.error?.name ?? 'Error',
    })
  }
  return { chatClient, fetchNutrition, qwenBudgetMs: lateAfter === null ? undefined : 20 }
}

/**
 * What each saved food's nutrition looked like from each source: Gemini's own
 * estimate in the split reply (if it gave one), the Qwen response for the same
 * food text (also when it arrived too late to be used), and which one was saved.
 */
function estimatesFor(
  outcome: QuickLogOutcome,
  splitSegments: ParsedSegment[],
  calls: NutritionCall[]
): ItemEstimates[] | undefined {
  if (outcome.status !== 'saved') return undefined
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  return outcome.items.map((item, i) => {
    if (item.kind !== 'food') return {}
    const seg = splitSegments[i]
    const geminiKcal = num(seg?.calories)
    const gemini = geminiKcal === null ? null : { calories: geminiKcal, protein: num(seg?.protein) }
    const call = calls.find((c) => c.meal === seg?.food_name?.trim() && c.ok && c.response)
    const qwen = call?.response
      ? { calories: call.response.calories, protein: call.response.protein, ms: call.ms }
      : null
    const savedSource = (item as { nutritionSource?: 'qwen' | 'gemini' }).nutritionSource ?? 'qwen'
    return { gemini, qwen, savedSource }
  })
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
    else if (s.outcome === 'nothing_to_log') console.log('        → nothing to log (no rows)')
    else console.log(`        → nothing saved: ${s.error}`)
    for (const f of s.failures) console.log(`        ✗ ${f}`)
    for (const i of s.items) {
      if (i.nutrition) {
        const n = i.nutrition
        console.log(
          `        kcal ${i.label}: ${n.kcal} vs ${n.kcalRange[0]}–${n.kcalRange[1]} (ref ${n.refKcal}) ${n.kcalInRange ? 'in range' : 'OUT'}` +
            (n.proteinRange
              ? `; protein ${n.protein} vs ${n.proteinRange[0]}–${n.proteinRange[1]} ${n.proteinInRange ? 'in' : 'OUT'}`
              : '') +
            (n.savedSource ? ` [saved from ${n.savedSource}]` : '')
        )
        for (const [src, v] of Object.entries(n.sources ?? {})) {
          if (v)
            console.log(
              `          ${src.padEnd(6)} ${v.kcal} kcal ${v.inRange ? 'in range' : 'OUT'}`
            )
        }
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
  console.log(`  No-log inputs answered neutrally: ${pct(sum.noLogNeutral)}`)
  console.log(`  Real entries with nothing saved: ${pct(sum.nothingSaved)}`)
  console.log(`  Real entries missing an item:  ${pct(sum.missedGenuine)}`)
  console.log(`  Nutrition kcal in range:       ${pct(sum.nutrition.kcalInRange)}`)
  console.log(`  Nutrition protein in range:    ${pct(sum.nutrition.proteinInRange)}`)
  const med = sum.nutrition.medianAbsPctError
  console.log(
    `  Median |kcal error| vs ref:    ${med === null ? 'n/a' : `${Math.round(med * 100)}%`}`
  )
  for (const [src, v] of Object.entries(sum.nutrition.bySource)) {
    const m = v.medianAbsPctError
    console.log(
      `    ${src.padEnd(6)} kcal in range ${pct(v.kcalInRange)}, median |error| ${m === null ? 'n/a' : `${Math.round(m * 100)}%`}`
    )
  }
  console.log(`  Saved foods using the Gemini estimate: ${pct(sum.foodsSavedFromGemini)}`)
  return sum
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (args.live && process.env.NUTRITION_V2_URL !== undefined) {
    console.error(
      'Live Quick Log evaluation is unavailable while NUTRITION_V2_URL is configured; the live report supports the v1 nutrition endpoint only.'
    )
    process.exit(1)
  }
  const parser = (await import('../quick-log-parser')) as typeof import('../quick-log-parser') & {
    QWEN_BUDGET_MS?: number
  }
  const { QUICK_LOG_SYSTEM_PROMPT } = parser
  // The baseline parser has no Qwen budget; the fallback parser exports one.
  const parserBudgetMs = typeof parser.QWEN_BUDGET_MS === 'number' ? parser.QWEN_BUDGET_MS : null
  const promptHash = createHash('sha256').update(QUICK_LOG_SYSTEM_PROMPT).digest('hex').slice(0, 16)
  const all = (JSON.parse(readFileSync(CASES, 'utf8')) as { cases: QuickLogCase[] }).cases

  if (args.split !== 'dev' && !args.allowHoldout) {
    console.error(
      'Holdout and intent cases are frozen; pass --allow-holdout only when checking a fix.'
    )
    process.exit(1)
  }
  let selected = all.filter((c) => args.split === 'all' || c.split === args.split)
  if (args.ids) selected = selected.filter((c) => args.ids!.includes(c.id))
  if (args.subset) selected = selected.filter((c) => c.live_subset)
  if (args.limit) selected = selected.slice(0, args.limit)

  const file = loadRecordings()
  const scores: (CaseScore & {
    source: string
    model: string | null
    splitMs: number
    nutritionCalls: { meal: string; ms: number; ok: boolean }[]
  })[] = []
  const budget = { left: args.maxGeminiCalls }

  if (args.live) {
    const { AI_FAST_MODELS, NUTRITION_PARSE_API_URL } = await import('../model')
    const models = args.model
      ? `model ${args.model} only (eval override; production order unchanged)`
      : `model order ${AI_FAST_MODELS.join(' → ')}`
    console.log(`Live run: ${selected.length} case(s); ${models}; Gemini budget ${budget.left}`)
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
    let splitMs = 0
    let calls: NutritionCall[] = []

    if (args.live) {
      if (budget.left <= 0) {
        console.log(`Gemini budget used up; stopping before ${testCase.id}.`)
        break
      }
      if (index > 0) await sleep(args.pauseMs)
      const clients = await liveClients(budget, args.model)
      const run = await runParse(testCase.input, clients)
      await clients.settled()
      outcome = { ...run.outcome }
      calls = clients.nutrition
      splitMs = run.splitMs
      if (outcome.status === 'saved') {
        outcome.estimates = estimatesFor(outcome, run.splitSegments, calls)
      }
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
        qwenBudgetMs: parserBudgetMs,
        ...(incomplete ? { incomplete: true } : {}),
        ...(args.model ? { onlyModel: args.model } : {}),
      }
      ;(file.recordings[testCase.id] ??= []).push(recording)
      mkdirSync(dirname(RECORDINGS), { recursive: true })
      writeFileSync(RECORDINGS, JSON.stringify(file, null, 2) + '\n')
      const attempts = clients.chat
        .map((a) => `${a.model}:${a.ok ? 'ok' : a.timeout ? 'timeout' : (a.status ?? 'err')}`)
        .join(' ')
      const qwen = clients.nutrition.map((c) => `${c.ok ? '' : 'failed '}${c.ms}`).join('/')
      console.log(
        `  ${testCase.id}: ${outcome.status} [${attempts}] split ${run.splitMs} ms, nutrition step ${run.nutritionMs} ms, Qwen calls ${qwen || '-'} ms`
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
        scores.push({
          ...scoreCase(testCase, outcome),
          source,
          model,
          splitMs,
          nutritionCalls: calls.map(({ meal, ms, ok }) => ({ meal, ms, ok })),
        })
        console.log('Every Gemini model failed; stopping the live run.')
        break
      }
    } else {
      // The latest complete recording made with this prompt and input (and the
      // same --model, so single-model runs never stand in for production order).
      const history = (file.recordings[testCase.id] ?? []).filter(
        (r) =>
          !r.incomplete &&
          r.promptHash === promptHash &&
          r.input === testCase.input &&
          r.onlyModel === args.model
      )
      const recording = history[history.length - 1]
      if (!recording) {
        if (file.recordings[testCase.id]?.length) {
          console.log(`  ${testCase.id}: no recording for this prompt and input; skipped`)
        }
        continue
      }
      const clients = await replayClients(recording, {
        parserBudgetMs,
        forceLate: args.qwenLate,
      })
      const run = await runParse(testCase.input, clients)
      outcome = { ...run.outcome }
      calls = recording.nutrition
      splitMs = recording.splitMs
      if (outcome.status === 'saved') {
        outcome.estimates = estimatesFor(outcome, run.splitSegments, calls)
      }
      source = args.qwenLate ? 'replay, Qwen forced late' : 'replay'
      model = recording.chat.find((a) => a.ok)?.responseModel ?? null
    }
    scores.push({
      ...scoreCase(testCase, outcome),
      source,
      model,
      splitMs,
      nutritionCalls: calls.map(({ meal, ms, ok }) => ({ meal, ms, ok })),
    })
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
      {
        evaluatedAt: new Date().toISOString(),
        args,
        promptHash,
        parserQwenBudgetMs: parserBudgetMs,
        summary,
        scores,
      },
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
