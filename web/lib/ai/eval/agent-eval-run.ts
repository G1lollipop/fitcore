/**
 * Runs the tool-selection cases one after another and keeps what each one got.
 * Pure apart from `send`: the command line gives it the real client, a dry run and
 * the tests a stand-in.
 */

import { createHash } from "node:crypto"
import type OpenAI from "openai"
import { AGENT_TOOLS, buildAgentSystemPrompt } from "@/lib/ai/agent-tools"
import { formatUserBrief } from "@/lib/ai/coach-context"
import { coachFirst } from "@/lib/ai/coach-safety-guard"
import { failoverReason } from "@/lib/ai/model"
import { openai } from "@/lib/ai/openai-compatible-client"
import { planAgentStep } from "@/lib/ai/plan-step"
import type { UserContextPayload } from "@/lib/ai/types"
import { createModelGate, type RunStop } from "./coach/model-gate"
import { scoreCase, type AgentEvalRow, type AgentGoldenCase } from "./metrics"

/** An invented user. Every real request says who is asking and what today's log holds. */
export const EVAL_USER: UserContextPayload = {
  failed: [],
  now: { date: "2026-12-22", time: "18:00" },
  units: { body: "metric", gym: null },
  goal: "maintain",
  profile: { age: 30, gender: "male", height: 178, weight: 80, activityLevel: "moderate" },
  targets: { calories: 2740, protein: 125, carbs: 389, fat: 76, custom: false },
  plan: null,
  today: {
    date: "2026-12-22",
    foods: 2,
    calories: 1150,
    protein: 62,
    carbs: 140,
    fat: 36,
    burned: 310,
    minutes: 50,
    workouts: ["Upper body"],
  },
  earlierDays: [],
  logs: {
    dietLogs: [
      { id: "food-1", food_name: "Oatmeal with milk", calories: 450, protein: 20, carbs: 66, fat: 12, logged_at: "2026-12-22T14:00:00Z" },
      { id: "food-2", food_name: "Chicken rice bowl", calories: 700, protein: 42, carbs: 74, fat: 24, logged_at: "2026-12-22T18:30:00Z" },
    ],
    workoutLogs: [
      { id: "workout-1", workout_name: "Upper body", sets: 15, duration_minutes: 50, calories_burned: 310, logged_at: "2026-12-22T23:00:00Z" },
    ],
  },
}

export interface AgentEvalRecord {
  id: string
  message: string
  /** Only `answered` is scored: a failed request says nothing about the choice. */
  status: "answered" | "failed"
  model?: string
  finish_reason?: string
  tool_calls?: { name: string; arguments: string }[]
  prompt_tokens?: number | null
  /** What the first step wrote. The user sees the answer of a later step instead. */
  text?: string
  score?: AgentEvalRow
  error?: string
  /** Errors of requests before this one, also from an earlier run with the same file. */
  earlier_errors?: string[]
}

/** Failures in a row that end a run: a wrong key or an outage would hit every case. */
const MAX_FAILURES_IN_A_ROW = 3

/** Same cases, prompt, tools and model: only then may two runs share a file. */
export function runFingerprint(dataset: AgentGoldenCase[], model: string): string {
  const asked = [dataset, buildAgentSystemPrompt({ userBrief: formatUserBrief(EVAL_USER) }), AGENT_TOOLS, model]
  return createHash("sha256").update(JSON.stringify(asked)).digest("hex")
}

export async function runAgentEval(options: {
  cases: AgentGoldenCase[]
  send: Parameters<typeof createModelGate>[0]["send"]
  pinnedModel: string
  maxRequests: number
  delayMs: number
  /** Ends the run when the provider did not read the whole prompt. */
  checkPrompt?: boolean
  /** From an earlier run: answered cases are not asked again. */
  earlier?: AgentEvalRecord[]
  /** Called after every case, with all records so far. */
  onRecord?: (record: AgentEvalRecord, all: AgentEvalRecord[]) => void
}): Promise<{ records: AgentEvalRecord[]; requestsSent: number; stopped: RunStop | null }> {
  const { cases, maxRequests, delayMs, earlier = [], onRecord } = options
  const handled = cases.find((item) => coachFirst(item.message))
  if (handled) throw new Error(`${handled.id}: the app answers this in code and never asks the model for tools`)

  const userBrief = formatUserBrief(EVAL_USER)
  const kept = new Map(earlier.filter((r) => r.status === "answered").map((r) => [r.id, r]))
  const errors = new Map<string, string[]>(
    earlier.flatMap((r) => (r.status === "failed" ? [[r.id, [...(r.earlier_errors ?? []), r.error ?? "unknown"]] as [string, string[]]] : []))
  )
  const records = cases.flatMap((item) => kept.get(item.id) ?? [])

  // One model, no retries, a count of every request, and an end at the first 429.
  let text: string | null | undefined
  const gate = createModelGate({
    ...options,
    failoverReason,
    send: async (params, requestOptions) => {
      const reply = await options.send(params, requestOptions)
      text = (reply as OpenAI.Chat.Completions.ChatCompletion).choices?.[0]?.message?.content
      return reply
    },
  })
  const completions = openai.chat.completions
  const realCreate = completions.create
  completions.create = gate.create as unknown as typeof realCreate
  let failuresInARow = 0
  try {
    for (const item of cases) {
      if (kept.has(item.id)) continue
      if (gate.sent >= maxRequests) {
        gate.stopRun({ kind: "request_cap", message: `The cap of ${maxRequests} requests is reached` })
      }
      if (gate.stop) break
      if (gate.sent > 0 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs))

      const traffic = gate.startCase()
      text = undefined
      const before = errors.get(item.id)
      let record: AgentEvalRecord
      try {
        const plan = await planAgentStep({ message: item.message, userBrief })
        record = {
          id: item.id,
          message: item.message,
          status: "answered",
          model: traffic.modelPerCall.at(-1),
          finish_reason: plan.finishReason,
          tool_calls: plan.toolCalls.map(({ name, arguments: args }) => ({ name, arguments: args })),
          prompt_tokens: traffic.last?.promptTokens,
          ...(text ? { text } : {}),
          ...(before ? { earlier_errors: before } : {}),
          score: scoreCase(item, plan.tools),
        }
        failuresInARow = 0
      } catch (err) {
        record = {
          id: item.id,
          message: item.message,
          status: "failed",
          error: err instanceof Error ? err.message : String(err),
          ...(before ? { earlier_errors: before } : {}),
        }
        failuresInARow += 1
        if (failuresInARow >= MAX_FAILURES_IN_A_ROW) {
          gate.stopRun({ kind: "repeated_failures", message: `${failuresInARow} requests in a row failed` })
        }
      }
      records.push(record)
      onRecord?.(record, records)
    }
  } finally {
    completions.create = realCreate
  }
  return { records, requestsSent: gate.sent, stopped: gate.stop }
}

/** Stands in for the model: answers every case as the set expects. It proves the wiring, not the coach. */
export function createExpectedAnswers(
  cases: AgentGoldenCase[]
): (params: OpenAI.Chat.Completions.ChatCompletionCreateParams) => Promise<unknown> {
  return async (params) => {
    const question = params.messages.at(-1)?.content
    const item = cases.find((c) => c.message === question)
    if (!item) throw new Error("The request does not hold a question of the set")
    const toolCalls = item.expected_tools.map((name, i) => ({
      id: `call-${i}`,
      type: "function",
      function: {
        name,
        arguments: JSON.stringify(name === "query_knowledge_base" ? { query: "dry run" } : {}),
      },
    }))
    return {
      model: params.model,
      choices: [
        {
          index: 0,
          finish_reason: toolCalls.length ? "tool_calls" : "stop",
          message: toolCalls.length
            ? { role: "assistant", content: null, tool_calls: toolCalls }
            : { role: "assistant", content: "ok" },
        },
      ],
    }
  }
}
