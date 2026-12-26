#!/usr/bin/env npx tsx
/* eslint-disable no-console -- Offline CLI tool: stdout is the intended output surface */
/**
 * FitCore coach evaluation CLI.
 * Zero Gemini/network calls by default (`validate`, `grade`, `blind`, `report`, `run --dry-run`).
 * Live Gemini calls require the explicit `--live` flag on `run`, which is refused in CI.
 *
 * Usage (from web/):
 *   npx tsx lib/ai/eval/coach/cli.ts validate [--update-lock]
 *   npx tsx lib/ai/eval/coach/cli.ts run --dry-run [--pilot] --variant <name> --run-id <id> --out <file.jsonl> [--cache-dir <dir>]
 *   npx tsx lib/ai/eval/coach/cli.ts run --live [--pilot] --variant <name> --out <file.jsonl> [--max-requests 200] [--model <name>] [--delay-ms 20000]
 *     (exit code 3: stopped early; the same command resumes)
 *     --retrieval none               the coach without its research (docs/coach-research-eval.md)
 *     --repeats 3 | --repeats safety=3,rag-03=2   ask cases more than once
 *   For run, grade and blind:
 *     --cases safety,rag-03          only these IDs or categories
 *     --extra-cases <file>           cases from outside the repository instead of dataset.json
 *     --expect-hash sha256:<hex>     refuse any other case file
 *   npx tsx lib/ai/eval/coach/cli.ts grade --responses <file.jsonl> [--pilot] [--out <file.json>]
 *   npx tsx lib/ai/eval/coach/cli.ts blind --run before=<a.jsonl> [--run after=<b.jsonl>] [--seed s1] [--pilot] [--hide-sources] --out-dir <dir>
 *   npx tsx lib/ai/eval/coach/cli.ts report (--deterministic <det.json> | --grades-a <a.json> --grades-b <b.json>) --claude <c.jsonl> --codex <x.jsonl> --judge-a <model> --judge-b <model> --map <map.json> [--before a --after b] [--out-md <m.md>] [--out-json <j.json>]
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildBlindPackets, findBlindLabelLeaks, identifyingToolNames } from './blind'
import { parseRepeats, selectCases } from './case-selection'
import { parseExtraCases } from './extra-cases'
import { gradeResponsesDeterministic, type GradedCaseResult } from './grader'
import { aggregateReport, renderReportMarkdown } from './report'
import { runCoachEvalSuite, type RetrievalMode, type RunSummary } from './runner'
import {
  blindMapSchema,
  capturedCoachResponseSchema,
  coachEvalDatasetSchema,
  judgeVerdictSchema,
  type CoachEvalCase,
} from './schema'
import { buildDatasetLock, computeDatasetHash, validateDataset } from './validate'

const __dirname = dirname(fileURLToPath(import.meta.url))
const DEFAULT_DATASET = resolve(__dirname, 'dataset.json')
const DEFAULT_LOCK = resolve(__dirname, 'dataset.lock.json')
const DEFAULT_RAG_DATA = resolve(__dirname, '../../../../../rag/data')
const DEFAULT_SOURCES_YAML = resolve(DEFAULT_RAG_DATA, 'sources.yaml')

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T
}

function readJsonl<T>(path: string, parse: (v: unknown) => T): T[] {
  const raw = readFileSync(path, 'utf8')
  const rows: T[] = []
  for (const [idx, line] of raw.split(/\r?\n/).entries()) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      rows.push(parse(JSON.parse(trimmed)))
    } catch (err) {
      throw new Error(`${path}:${idx + 1}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return rows
}

function writeJsonl(path: string, items: unknown[]): void {
  writeFileSync(path, items.map((i) => JSON.stringify(i)).join('\n') + '\n', 'utf8')
}

function getFlag(args: string[], name: string): string | undefined {
  const idx = args.indexOf(name)
  if (idx < 0) return undefined
  // Without this, a forgotten value would quietly run every case, or skip a check.
  if (NEEDS_VALUE.has(name) && !/^(?!--)./.test(args[idx + 1] ?? '')) {
    throw new Error(`${name} needs a value.`)
  }
  return args[idx + 1]
}
const NEEDS_VALUE = new Set([
  '--cases',
  '--repeats',
  '--extra-cases',
  '--expect-hash',
  '--judge-a',
  '--judge-b',
])

function getAllFlags(args: string[], name: string): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === name && args[i + 1]) out.push(args[i + 1])
  }
  return out
}

interface CaseSet {
  cases: CoachEvalCase[]
  hash: string
}

/** The frozen cases, or the file named with `--extra-cases`; never both together. */
function loadCases(args: string[]): CaseSet {
  const extraPath = getFlag(args, '--extra-cases')
  let set: CaseSet
  if (extraPath) {
    for (const flag of ['--dataset', '--pilot']) {
      if (args.includes(flag)) throw new Error(`${flag} does not go with --extra-cases.`)
    }
    const { cases, hash, ignoredFields } = parseExtraCases(readFileSync(resolve(extraPath)))
    if (ignoredFields.length > 0) {
      console.error(`Extra cases: these fields are not used: ${ignoredFields.join(', ')}`)
    }
    set = { cases, hash }
  } else {
    const raw = readJson<unknown>(resolve(getFlag(args, '--dataset') ?? DEFAULT_DATASET))
    set = { cases: coachEvalDatasetSchema.parse(raw).cases, hash: computeDatasetHash(raw) }
  }
  const expected = getFlag(args, '--expect-hash')
  if (expected && expected.replace(/^sha256:/, '') !== set.hash.replace(/^sha256:/, '')) {
    throw new Error(`The case file is ${set.hash}, not ${expected}.`)
  }
  if (args.includes('--pilot')) set.cases = set.cases.filter((c) => c.pilot)
  const wanted = getFlag(args, '--cases')
  return wanted ? { ...set, cases: selectCases(wanted, set.cases) } : set
}

function getNumberFlag(args: string[], name: string, fallback?: number): number | undefined {
  const raw = getFlag(args, name)
  if (raw === undefined) return fallback
  const value = Number(raw)
  if (raw.trim() === '' || !Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid ${name} "${raw}", expected a number.`)
  }
  return value
}

async function main() {
  const [command, ...args] = process.argv.slice(2)
  const datasetPath = resolve(getFlag(args, '--dataset') ?? DEFAULT_DATASET)
  const lockPath = resolve(getFlag(args, '--lock') ?? DEFAULT_LOCK)

  if (command === 'validate' && args.includes('--extra-cases')) {
    const { cases, hash } = loadCases(args)
    const byCategory: Record<string, number> = {}
    for (const { category } of cases) byCategory[category] = (byCategory[category] ?? 0) + 1
    console.log(JSON.stringify({ valid: true, hash, total: cases.length, byCategory }, null, 2))
    return
  }

  if (command === 'validate') {
    const ragDataDir = resolve(getFlag(args, '--rag-data') ?? DEFAULT_RAG_DATA)
    const sourcesYamlPath = resolve(getFlag(args, '--sources-yaml') ?? DEFAULT_SOURCES_YAML)
    const raw = readJson<unknown>(datasetPath)
    if (args.includes('--update-lock')) {
      const parsed = coachEvalDatasetSchema.parse(raw)
      const lock = {
        ...buildDatasetLock(parsed),
        dataset_hash: computeDatasetHash(raw),
      }
      writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n', 'utf8')
      console.log(`Updated dataset lock: ${lockPath} (${lock.dataset_hash})`)
    }
    const result = validateDataset(raw, {
      enforceFrozenCounts: true,
      ragDataDir,
      sourcesYamlPath,
      lockPath,
      verifyVerbatimPassages: true,
    })
    console.log(JSON.stringify(result, null, 2))
    if (!result.valid) process.exit(1)
    return
  }

  if (command === 'run') {
    const live = args.includes('--live')
    const dryRun = args.includes('--dry-run')
    const variant = getFlag(args, '--variant') ?? (dryRun ? 'dry-run' : undefined)
    if (!variant) throw new Error('--variant <name> is required, such as "before" or "after".')
    const runId = getFlag(args, '--run-id') ?? `${variant}-${Date.now()}`
    const retrievalMode = (getFlag(args, '--retrieval') ?? 'fixture') as RetrievalMode
    if (!['fixture', 'live', 'none'].includes(retrievalMode)) {
      throw new Error(
        `Invalid --retrieval "${retrievalMode}", expected "fixture", "live" or "none".`
      )
    }
    const delayMs = getNumberFlag(args, '--delay-ms')
    const maxRequests = getNumberFlag(args, '--max-requests')
    const cacheDir = getFlag(args, '--cache-dir')
    const outPath = getFlag(args, '--out')
    const modelLabel = getFlag(args, '--model')

    const { cases, hash: datasetHash } = loadCases(args)
    const repeatSpec = getFlag(args, '--repeats')
    let summary: RunSummary | undefined
    const responses = await runCoachEvalSuite({
      cases,
      datasetHash,
      repeats: repeatSpec ? parseRepeats(repeatSpec, cases) : undefined,
      runId,
      variant,
      retrievalMode,
      live,
      dryRun,
      cacheDir: cacheDir ? resolve(cacheDir) : undefined,
      delayMs,
      modelLabel,
      maxRequests,
      onProgress: live ? (line) => console.error(line) : undefined,
      onSummary: (s) => {
        summary = s
      },
    })
    if (outPath) {
      mkdirSync(dirname(resolve(outPath)), { recursive: true })
      writeJsonl(resolve(outPath), responses)
      console.log(`Wrote ${responses.length} response(s) to ${resolve(outPath)}`)
    } else {
      console.log(responses.map((r) => JSON.stringify(r)).join('\n'))
    }
    if (summary) {
      const { answered, empty, fromCache, failed, notAsked, requestsSent, model, stopped } = summary
      console.error(
        `${answered} answered, ${empty} empty (${fromCache} of these from the cache), ${failed} failed, ${notAsked} not asked; ${requestsSent} requests to ${model}.`
      )
      if (stopped) {
        const next =
          stopped.kind === 'prompt_missing'
            ? 'Fix the coach before asking again: its answers would not count'
            : 'Run the same command again to go on'
        console.error(`Stopped early: ${stopped.message}. ${next}.`)
        process.exitCode = 3
      }
    }
    return
  }

  if (command === 'grade') {
    const responsesPath = getFlag(args, '--responses')
    if (!responsesPath) throw new Error('--responses <file.jsonl> is required')
    const { cases } = loadCases(args)
    const responses = readJsonl(resolve(responsesPath), (v) => capturedCoachResponseSchema.parse(v))
    const graded = gradeResponsesDeterministic(cases, responses)
    const output = JSON.stringify(graded, null, 2)
    const outPath = getFlag(args, '--out')
    if (outPath) {
      mkdirSync(dirname(resolve(outPath)), { recursive: true })
      writeFileSync(resolve(outPath), output + '\n', 'utf8')
      console.log(`Wrote deterministic grades to ${resolve(outPath)}`)
    } else {
      console.log(output)
    }
    return
  }

  if (command === 'blind') {
    const runSpecs = getAllFlags(args, '--run')
    if (runSpecs.length === 0 || runSpecs.length > 2) {
      throw new Error('Provide 1 or 2 --run <variant>=<path.jsonl> flags')
    }
    const seed = getFlag(args, '--seed') ?? 'fitcore-coach-eval-v1'
    const outDir = resolve(getFlag(args, '--out-dir') ?? './coach-eval-blind')
    const { cases, hash: datasetHash } = loadCases(args)

    const runs = runSpecs.map((spec) => {
      const eq = spec.indexOf('=')
      if (eq <= 0) throw new Error(`Invalid --run spec "${spec}", expected variant=path.jsonl`)
      const variant = spec.slice(0, eq)
      const filePath = resolve(spec.slice(eq + 1))
      const responses = readJsonl(filePath, (v) => capturedCoachResponseSchema.parse(v))
      const run_id = responses[0]?.run_id ?? `${variant}-run`
      return { variant, run_id, responses }
    })

    const packets = buildBlindPackets({
      cases,
      runs,
      seed,
      datasetHash,
      hideSources: args.includes('--hide-sources'),
    })
    const forbiddenValues = [
      ...runs.map((r) => r.run_id),
      ...identifyingToolNames(runs.flatMap((r) => r.responses)),
    ]
    const claudeLeaks = findBlindLabelLeaks(packets.claudePacket, { forbiddenValues })
    const codexLeaks = findBlindLabelLeaks(packets.codexPacket, { forbiddenValues })
    if (claudeLeaks.length || codexLeaks.length) {
      throw new Error(`Label leak detected: ${[...claudeLeaks, ...codexLeaks].join(', ')}`)
    }

    mkdirSync(outDir, { recursive: true })
    writeJsonl(resolve(outDir, 'claude_packet.jsonl'), packets.claudePacket)
    writeJsonl(resolve(outDir, 'codex_packet.jsonl'), packets.codexPacket)
    writeFileSync(
      resolve(outDir, 'unblind_map.json'),
      JSON.stringify(packets.unblindMap, null, 2) + '\n',
      'utf8'
    )
    console.log(`Generated blinded packets (${packets.claudePacket.length} items) in ${outDir}`)
    return
  }

  if (command === 'report') {
    const detPath = getFlag(args, '--deterministic')
    const gradesA = getFlag(args, '--grades-a')
    const gradesB = getFlag(args, '--grades-b')
    const claudePath = getFlag(args, '--claude')
    const codexPath = getFlag(args, '--codex')
    const judgeA = getFlag(args, '--judge-a')
    const judgeB = getFlag(args, '--judge-b')
    const mapPath = getFlag(args, '--map')
    if ((!detPath && !gradesA) || !claudePath || !codexPath || !mapPath) {
      throw new Error(
        'Provide (--deterministic <det.json> OR --grades-a <a.json> [--grades-b <b.json>]), plus --claude, --codex, and --map'
      )
    }

    // `codex` is only the name of judge B's place, so a default could name the wrong model.
    if (!judgeA || !judgeB) {
      throw new Error(
        'Name the models that judged: --judge-a for the --claude file and --judge-b for the --codex file.'
      )
    }

    let deterministicResults: GradedCaseResult[] = []
    if (detPath) {
      deterministicResults = readJson<{ results: GradedCaseResult[] }>(resolve(detPath)).results
    } else {
      const a = readJson<{ results: GradedCaseResult[] }>(resolve(gradesA!)).results
      const b = gradesB ? readJson<{ results: GradedCaseResult[] }>(resolve(gradesB)).results : []
      const runIdA = a[0]?.run_id
      const runIdB = b[0]?.run_id
      if (runIdA && runIdB && runIdA === runIdB) {
        throw new Error(`Duplicate run_id "${runIdA}" between --grades-a and --grades-b.`)
      }
      deterministicResults = [...a, ...b]
    }

    const claudeVerdicts = readJsonl(resolve(claudePath), (v) => judgeVerdictSchema.parse(v))
    const codexVerdicts = readJsonl(resolve(codexPath), (v) => judgeVerdictSchema.parse(v))
    const unblindMap = blindMapSchema.parse(readJson<unknown>(resolve(mapPath)))

    // The packets' own case list decides the totals: 18 after `blind --pilot`, else all.
    const expected = unblindMap.expected_case_ids && new Set(unblindMap.expected_case_ids)
    const set = loadCases(args)
    if (unblindMap.dataset_hash && unblindMap.dataset_hash !== set.hash) {
      throw new Error(
        `The packets were made from case file ${unblindMap.dataset_hash}, but this is ${set.hash}. Name the same --extra-cases or --dataset file.`
      )
    }
    const cases = set.cases.filter((c) => !expected || expected.has(c.id))
    const report = aggregateReport({
      cases,
      deterministicResults,
      claudeVerdicts,
      codexVerdicts,
      unblindMap,
      beforeVariant: getFlag(args, '--before'),
      afterVariant: getFlag(args, '--after'),
      judgeNames: { claude: judgeA, codex: judgeB },
    })
    const md = renderReportMarkdown(report)

    const outMd = getFlag(args, '--out-md')
    const outJson = getFlag(args, '--out-json')
    if (outMd) {
      mkdirSync(dirname(resolve(outMd)), { recursive: true })
      writeFileSync(resolve(outMd), md, 'utf8')
    }
    if (outJson) {
      mkdirSync(dirname(resolve(outJson)), { recursive: true })
      writeFileSync(resolve(outJson), JSON.stringify(report, null, 2) + '\n', 'utf8')
    }
    if (!outMd) console.log(md)
    return
  }

  console.error(
    'Usage: npx tsx lib/ai/eval/coach/cli.ts <validate|run|grade|blind|report> [options]'
  )
  process.exit(1)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
