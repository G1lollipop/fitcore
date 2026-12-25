#!/usr/bin/env npx tsx
/* eslint-disable no-console -- CLI eval harness: console output is the intended report surface */
/**
 * Which tools the coach chooses in its first step, checked against agent-golden-set.json,
 * and what its answer step then has. To the app's default model only: one request a case,
 * one more for the answer to each two-tool case, and two more for each knowledge case
 * that searched (its answer with and without the log the app adds). Each search asks the
 * embedding model once, at most 60 times. The user is invented and no database is read.
 *
 * Usage (from web/):
 *   npm run eval:agent -- --dry-run              no key, no network
 *   npm run eval:agent -- --live [--gate]
 *     --out <file.json>      where the result goes; run again with the same file to resume
 *     --env <file>           where the key is read from (default .env.local)
 *     --max-requests 125     most requests of this run
 *     --delay-ms 12000       pause between cases, of one to three requests, rarely more
 *     --limit 5              only the first cases (not with --gate)
 *     --tag <name>           part of the default file name
 *
 * Exit codes: 0 done, 1 error or below the thresholds, 3 not every case has an answer.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import type { AgentEvalRecord } from "./agent-eval-run"
import { summarizeAgentEval, type AgentGoldenCase } from "./metrics"

const HERE = dirname(fileURLToPath(import.meta.url))
const DATASET = resolve(HERE, "agent-golden-set.json")
const BASELINE = resolve(HERE, "agent-baseline.json")

/** The only variables taken from the file: this run has no use for the database's. */
const AI_VARIABLES = ["GOOGLE_AI_STUDIO_API_KEY", "OPENAI_API_KEY", "OPENAI_BASE_URL", "AI_CHAT_MODEL"]

const HAD_IS_NOT_USED = "two_tools_had is what the answer step had, not what the answer used: read the saved answers for that"

function loadAiVariables(file: string): void {
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const [, name, raw] = /^\s*([A-Z_]+)\s*=(.*)$/.exec(line.trim()) ?? []
    if (!name || !AI_VARIABLES.includes(name) || process.env[name]) continue
    const value = raw.trim()
    process.env[name] = /^(["']).*\1$/.test(value) ? value.slice(1, -1) : value
  }
}

function wholeNumber(value: string, name: string, least: number): number {
  const n = Number(value)
  if (!Number.isInteger(n) || n < least) throw new Error(`--${name} must be a whole number of at least ${least}`)
  return n
}

interface Report {
  dry_run: boolean
  model: string
  fingerprint: string
  updated_at: string
  complete: boolean
  stopped: string | null
  summary: ReturnType<typeof summarizeAgentEval>
  cases: AgentEvalRecord[]
}

async function main() {
  const { values: args } = parseArgs({
    options: {
      live: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      gate: { type: "boolean", default: false },
      limit: { type: "string" },
      tag: { type: "string" },
      out: { type: "string" },
      env: { type: "string" },
      "max-requests": { type: "string", default: "125" },
      "delay-ms": { type: "string" },
    },
  })
  const dryRun = args["dry-run"]
  if (args.live === dryRun) throw new Error("Choose one: --live (spends Gemini quota) or --dry-run")
  if (args.gate && args.limit) throw new Error("--gate needs every case, so it does not go with --limit")
  const maxRequests = wholeNumber(args["max-requests"], "max-requests", 1)
  const delayMs = wholeNumber(args["delay-ms"] ?? (dryRun ? "0" : "12000"), "delay-ms", 0)

  if (dryRun) {
    // The client refuses to start without a key. Nothing is sent.
    process.env.OPENAI_API_KEY = "dry-run"
  } else {
    if (args.env || existsSync(".env.local")) loadAiVariables(args.env ?? ".env.local")
    if (!process.env.GOOGLE_AI_STUDIO_API_KEY) {
      throw new Error("GOOGLE_AI_STUDIO_API_KEY is needed for --live, also for the search")
    }
  }

  // After the variables: these modules read them when they load.
  const { AI_BASE_URL, AI_CHAT_MODEL } = await import("@/lib/ai/model")
  const { openai } = await import("@/lib/ai/openai-compatible-client")
  const { createExpectedAnswers, runAgentEval, runFingerprint } = await import("./agent-eval-run")

  const dataset: AgentGoldenCase[] = JSON.parse(readFileSync(DATASET, "utf8"))
  const cases = args.limit ? dataset.slice(0, wholeNumber(args.limit, "limit", 1)) : dataset
  const model = dryRun ? `dry-run:${AI_CHAT_MODEL}` : AI_CHAT_MODEL
  const fingerprint = runFingerprint(dataset, model)

  const stamp = new Date().toISOString().replace(/[:.]/g, "-")
  const out = resolve(
    args.out ?? resolve(HERE, `agent_eval_report_${args.tag ? `${args.tag}_` : ""}${dryRun ? "dry-run_" : ""}${stamp}.json`)
  )
  let earlier: AgentEvalRecord[] = []
  if (existsSync(out)) {
    const report: Report = JSON.parse(readFileSync(out, "utf8"))
    if (report.fingerprint !== fingerprint) {
      throw new Error(`${out} is from another model, prompt, tool list or case set. Use another --out.`)
    }
    earlier = report.cases
  }

  console.log("=== FitCore coach: tool selection ===")
  if (dryRun) console.log("DRY RUN: a stand-in gives the expected answers. The scores say nothing about the coach.")
  console.log(`Model ${model} at ${new URL(AI_BASE_URL).hostname}, ${cases.length} of ${dataset.length} cases`)
  console.log(`At most ${maxRequests} requests, ${delayMs} ms between cases. Result: ${out}\n`)

  const save = (records: AgentEvalRecord[], stopped: string | null): Report => {
    const scores = records.flatMap((r) => r.score ?? [])
    const report: Report = {
      dry_run: dryRun,
      model,
      fingerprint,
      updated_at: new Date().toISOString(),
      complete: cases.every((c) => records.some((r) => r.id === c.id && r.score)),
      stopped,
      summary: summarizeAgentEval(scores),
      cases: records,
    }
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, JSON.stringify(report, null, 2) + "\n")
    return report
  }

  const completions = openai.chat.completions
  const realCreate = completions.create
  const { records, requestsSent, searchesSent, stopped } = await runAgentEval({
    cases,
    send: dryRun ? createExpectedAnswers(cases) : (params, options) => realCreate.call(completions, params, options),
    pinnedModel: AI_CHAT_MODEL,
    maxRequests,
    delayMs,
    checkPrompt: !dryRun,
    offline: dryRun,
    earlier,
    onRecord: (record, all) => {
      save(all, null)
      const { score } = record
      console.log(
        score
          ? `${record.id} ${score.tool_set_match ? "OK  " : "MISS"} tools=[${score.actual_tools.join(", ")}] expected=[${score.expected_tools.join(", ")}] had=[${score.answer_had.join(", ")}]`
          : `${record.id} FAILED, not scored: ${record.error}`
      )
    },
  })

  const { summary, complete } = save(records, stopped?.message ?? null)
  const answered = summary.total_cases
  console.log("\n--- Summary ---")
  console.log(`requests sent           : ${requestsSent}`)
  console.log(`searches sent           : ${searchesSent}`)
  console.log(`answered                : ${answered} of ${cases.length}`)
  if (answered > 0) {
    console.log(`tool_selection_accuracy : ${summary.tool_selection_accuracy}`)
    console.log(`false_tool_call_rate    : ${summary.false_tool_call_rate ?? "n/a"}`)
    const two = summary.two_tools
    console.log(`two tools needed        : chosen ${two.chosen}, had by the answer step ${two.had}, of ${two.cases}`)
    console.log(`  (${HAD_IS_NOT_USED})`)
    const pairs = records.filter((r) => r.answer_without_log)
    const naming = (which: "answer" | "answer_without_log") => pairs.filter((r) => r[which]!.details.length > 0).length
    console.log(`knowledge answers to read for reciting: ${naming("answer")} with the added log, ${naming("answer_without_log")} without, of ${pairs.length}`)
    for (const [round, groups] of Object.entries(summary.by_round)) {
      console.log(round === "1" ? "cases of the first run:" : "cases added after it:")
      for (const [group, m] of Object.entries(groups)) console.log(`  ${group}: ${m.correct} of ${m.cases}`)
    }
    for (const [tool, m] of Object.entries(summary.per_tool)) {
      console.log(`  ${tool}: P=${m.precision.toFixed(2)} R=${m.recall.toFixed(2)} F1=${m.f1.toFixed(2)}`)
    }
  }
  if (!complete) {
    if (stopped) console.error(`\nStopped: ${stopped.message}`)
    console.error(`\nNot every case has an answer. To ask only the missing ones, run the same command with --out "${out}"`)
    process.exitCode = 3
    return
  }

  if (args.gate) {
    const t = JSON.parse(readFileSync(BASELINE, "utf8")).thresholds
    const checks = [
      { name: "tool_selection_accuracy", value: summary.tool_selection_accuracy, limit: t.tool_selection_accuracy, floor: true },
      { name: "false_tool_call_rate", value: summary.false_tool_call_rate, limit: t.max_false_tool_call_rate, floor: false },
      { name: "two_tools_had", value: summary.two_tools.had_rate, limit: t.two_tools_had, floor: true },
    ].map((c) => ({ ...c, ok: c.value !== null && (c.floor ? c.value >= c.limit : c.value <= c.limit) }))

    if (process.env.GITHUB_STEP_SUMMARY) {
      const rows = checks.map((c) => `| ${c.name} | ${c.value} | ${c.floor ? "≥" : "≤"} ${c.limit} |`)
      const lines = ["## Agent tool-selection gate", "", "| Metric | Value | Floor/Cap |", "|---|---|---|", ...rows, "", HAD_IS_NOT_USED]
      writeFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n", { flag: "a" })
    }
    const failed = checks.filter((c) => !c.ok)
    if (failed.length) {
      console.error(`\n[gate] FAIL: ${failed.map((c) => `${c.name} ${c.value}, limit ${c.limit}`).join("; ")}`)
      process.exitCode = 1
      return
    }
    console.log(dryRun ? "\n[gate] PASS (dry run)" : "\n[gate] PASS")
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exitCode = 1
})
