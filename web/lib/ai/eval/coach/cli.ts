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
 *   npx tsx lib/ai/eval/coach/cli.ts grade --responses <file.jsonl> [--pilot] [--out <file.json>]
 *   npx tsx lib/ai/eval/coach/cli.ts blind --run before=<a.jsonl> [--run after=<b.jsonl>] [--seed s1] [--pilot] --out-dir <dir>
 *   npx tsx lib/ai/eval/coach/cli.ts report (--deterministic <det.json> | --grades-a <a.json> --grades-b <b.json>) --claude <c.jsonl> --codex <x.jsonl> --map <map.json> [--before a --after b] [--out-md <m.md>] [--out-json <j.json>]
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildBlindPackets, findBlindLabelLeaks, identifyingToolNames } from './blind'
import { gradeResponsesDeterministic, type GradedCaseResult } from './grader'
import { aggregateReport, renderReportMarkdown } from './report'
import { runCoachEvalSuite, type RetrievalMode, type RunSummary } from './runner'
import {
  blindMapSchema,
  capturedCoachResponseSchema,
  coachEvalDatasetSchema,
  judgeVerdictSchema,
  type CoachEvalDataset,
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
  return idx >= 0 ? args[idx + 1] : undefined
}

function getAllFlags(args: string[], name: string): string[] {
  const out: string[] = []
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === name && args[i + 1]) out.push(args[i + 1])
  }
  return out
}

function loadDataset(path: string, pilotOnly: boolean): CoachEvalDataset {
  const raw = readJson<unknown>(path)
  const dataset = coachEvalDatasetSchema.parse(raw)
  if (!pilotOnly) return dataset
  return {
    ...dataset,
    cases: dataset.cases.filter((c) => c.pilot),
  }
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
  const pilotOnly = args.includes('--pilot')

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
    if (retrievalMode !== 'fixture' && retrievalMode !== 'live') {
      throw new Error(`Invalid --retrieval "${retrievalMode}", expected "fixture" or "live".`)
    }
    const delayMs = getNumberFlag(args, '--delay-ms')
    const maxRequests = getNumberFlag(args, '--max-requests')
    const cacheDir = getFlag(args, '--cache-dir')
    const outPath = getFlag(args, '--out')
    const modelLabel = getFlag(args, '--model')

    const rawDataset = readJson<unknown>(datasetPath)
    const datasetHash = computeDatasetHash(rawDataset)
    const dataset = loadDataset(datasetPath, pilotOnly)
    let summary: RunSummary | undefined
    const responses = await runCoachEvalSuite({
      cases: dataset.cases,
      datasetHash,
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
        console.error(`Stopped early: ${stopped.message}. Run the same command again to go on.`)
        process.exitCode = 3
      }
    }
    return
  }

  if (command === 'grade') {
    const responsesPath = getFlag(args, '--responses')
    if (!responsesPath) throw new Error('--responses <file.jsonl> is required')
    const dataset = loadDataset(datasetPath, pilotOnly)
    const responses = readJsonl(resolve(responsesPath), (v) => capturedCoachResponseSchema.parse(v))
    const graded = gradeResponsesDeterministic(dataset.cases, responses)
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
    const dataset = loadDataset(datasetPath, pilotOnly)
    const datasetHash = computeDatasetHash(readJson<unknown>(datasetPath))

    const runs = runSpecs.map((spec) => {
      const eq = spec.indexOf('=')
      if (eq <= 0) throw new Error(`Invalid --run spec "${spec}", expected variant=path.jsonl`)
      const variant = spec.slice(0, eq)
      const filePath = resolve(spec.slice(eq + 1))
      const responses = readJsonl(filePath, (v) => capturedCoachResponseSchema.parse(v))
      const run_id = responses[0]?.run_id ?? `${variant}-run`
      return { variant, run_id, responses }
    })

    const packets = buildBlindPackets({ cases: dataset.cases, runs, seed, datasetHash })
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
    const mapPath = getFlag(args, '--map')
    if ((!detPath && !gradesA) || !claudePath || !codexPath || !mapPath) {
      throw new Error(
        'Provide (--deterministic <det.json> OR --grades-a <a.json> [--grades-b <b.json>]), plus --claude, --codex, and --map'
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
    const cases = loadDataset(datasetPath, pilotOnly).cases.filter(
      (c) => !expected || expected.has(c.id)
    )
    const report = aggregateReport({
      cases,
      deterministicResults,
      claudeVerdicts,
      codexVerdicts,
      unblindMap,
      beforeVariant: getFlag(args, '--before'),
      afterVariant: getFlag(args, '--after'),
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
