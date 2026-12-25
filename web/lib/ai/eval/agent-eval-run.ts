/**
 * Runs the tool-selection cases one after another through the real `runAgent`, and
 * keeps what the model chose and what the answer step then had. `send` is the real
 * client, or a stand-in in a dry run and in the tests. The answer itself is asked for
 * only in knowledge cases, once with the log the app adds and once without it.
 */

import { createHash } from "node:crypto"
import type OpenAI from "openai"
import { runAgent } from "@/lib/ai/agent"
import { ADDED_STATS_NOTE, AGENT_TOOLS, buildAgentSystemPrompt } from "@/lib/ai/agent-tools"
import { withoutMarkers } from "@/lib/ai/cited-sources"
import { formatUserBrief, formatUserStats } from "@/lib/ai/coach-context"
import { coachFirst } from "@/lib/ai/coach-safety-guard"
import { failoverReason } from "@/lib/ai/model"
import { openai } from "@/lib/ai/openai-compatible-client"
import { EMBEDDING_DIM } from "@/lib/ai/research-index"
import type { StoredWorkout } from "@/lib/ai/training-history"
import type { UserContextPayload } from "@/lib/ai/types"
import { createModelGate, type RunStop } from "./coach/model-gate"
import { scoreCase, type AgentEvalRow, type AgentGoldenCase } from "./metrics"

type Params = OpenAI.Chat.Completions.ChatCompletionCreateParams
type Chunk = OpenAI.Chat.Completions.ChatCompletionChunk

const restDay = { name: "Rest", rest_day: true, exercises: [] }

/** An invented user. Every real request says who is asking and what today's log holds. */
export const EVAL_USER: UserContextPayload = {
  failed: [],
  now: { date: "2026-12-22", time: "18:00" },
  units: { body: "metric", gym: null },
  goal: "maintain",
  profile: { age: 30, gender: "male", height: 178, weight: 80, activityLevel: "moderate" },
  targets: { calories: 2740, protein: 125, carbs: 389, fat: 76, custom: false },
  plan: {
    name: "Winter strength block",
    structure: {
      days: [
        { name: "Lower A", rest_day: false, exercises: [{ name: "Back Squat", sets: 4, reps_min: 5, reps_max: 5, weight: 90 }] },
        { name: "Upper body", rest_day: false, exercises: [{ name: "Bench Press", sets: 4, reps_min: 6, reps_max: 8, weight: 70 }, { name: "Barbell Row", sets: 3, reps_min: 8, reps_max: 10, weight: 60 }] },
        restDay,
        { name: "Lower B", rest_day: false, exercises: [{ name: "Deadlift", sets: 3, reps_min: 5, reps_max: 5, weight: 110 }] },
        restDay,
        restDay,
        restDay,
      ],
    },
  },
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
  earlierDays: [
    { date: "2026-12-21", foods: 3, calories: 2480, protein: 108, carbs: 331, fat: 74, burned: 340, minutes: 55, workouts: ["Lower A"] },
    { date: "2026-12-20", foods: 3, calories: 2910, protein: 97, carbs: 420, fat: 88, burned: 260, minutes: 35, workouts: ["Easy run"] },
  ],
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

const squat = (date: string, weight_kg: number): StoredWorkout => ({
  date,
  logged_at: `${date}T23:00:00Z`,
  workout_name: "Lower A",
  duration_minutes: 55,
  workout_set_logs: [{ exercise_name: "Back Squat", set_number: 1, weight_kg, reps: 5 }],
})
const EVAL_WORKOUTS = [squat("2026-12-21", 90), squat("2026-12-14", 87.5), squat("2026-12-07", 85)]

const EVAL_STATS = formatUserStats(EVAL_USER)
const ADDED_STATS = `\n\n${ADDED_STATS_NOTE}\n\n${EVAL_STATS}`
const SEARCH_FAILED = "The knowledge base could not be searched right now."

/** The request without its system prompt, which holds nothing that was looked up. */
const textGiven = ({ messages }: Params) =>
  messages.flatMap((m) => (m.role !== "system" && typeof m.content === "string" ? [m.content] : [])).join("\n")

/** What the answer step had, whoever asked for it. */
const toolsHad = (given: string): string[] => [
  ...(given.includes("Relevant content from the knowledge base for") ? ["query_knowledge_base"] : []),
  ...(given.includes(EVAL_STATS) ? ["get_user_stats"] : []),
  ...(given.includes("\nWorkouts read: ") ? ["get_training_history"] : []),
]

/** Words that can only come from this user's log, plan or profile. Whether one was needed is for a reader. */
const USER_DETAILS =
  /winter strength block|lower [ab]\b|oatmeal with milk|chicken rice bowl|easy run|\b(?:2,?740|1,?150|2,?480|2,?910) ?k?cal|\b178 ?cm|\b80 ?kg|\b(?:62|108|97) ?g\b/gi
const detailsIn = (answer: string) => [...new Set(answer.match(USER_DETAILS) ?? [])]

/** The same request without the log that the app added, to see what the log changes. */
async function answerWithoutStats(params: Params, create: (params: Params) => Promise<unknown>): Promise<string> {
  const messages = params.messages.map((m) =>
    typeof m.content === "string" ? { ...m, content: m.content.replace(ADDED_STATS, () => "") } : m
  ) as Params["messages"]
  let text = ""
  for await (const chunk of (await create({ ...params, messages })) as AsyncIterable<Chunk>) {
    text += chunk.choices[0]?.delta?.content ?? ""
  }
  return withoutMarkers(text)
}

async function* streamOf(model: string, content: string) {
  yield { model, choices: [{ index: 0, delta: { content }, finish_reason: "stop" }] }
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
  /** Knowledge cases with a search: the answer as the app gives it, and without the added log. */
  answers?: Record<"with_log" | "without_log", { text: string; details: string[] }>
  score?: AgentEvalRow
  error?: string
  /** Errors of requests before this one, also from an earlier run with the same file. */
  earlier_errors?: string[]
}

/** Failures in a row that end a run: a wrong key or an outage would hit every case. */
const MAX_FAILURES_IN_A_ROW = 3

/** Same cases, user, prompt, tools and model: only then may two runs share a file. */
export function runFingerprint(dataset: AgentGoldenCase[], model: string): string {
  const asked = [dataset, buildAgentSystemPrompt({ userBrief: formatUserBrief(EVAL_USER) }), ADDED_STATS, EVAL_WORKOUTS, AGENT_TOOLS, model]
  return createHash("sha256").update(JSON.stringify(asked)).digest("hex")
}

export async function runAgentEval(options: {
  cases: AgentGoldenCase[]
  send: Parameters<typeof createModelGate>[0]["send"]
  pinnedModel: string
  maxRequests: number
  delayMs: number
  /** Searches with a made-up vector instead of asking the embedding model. */
  offline?: boolean
  /** Ends the run when the provider did not read the whole prompt. */
  checkPrompt?: boolean
  /** From an earlier run: answered cases are not asked again. */
  earlier?: AgentEvalRecord[]
  /** Called after every case, with all records so far. */
  onRecord?: (record: AgentEvalRecord, all: AgentEvalRecord[]) => void
}): Promise<{ records: AgentEvalRecord[]; requestsSent: number; stopped: RunStop | null }> {
  const { cases, maxRequests, delayMs, offline, earlier = [], onRecord } = options
  const handled = cases.find((item) => coachFirst(item.message))
  if (handled) throw new Error(`${handled.id}: the app answers this in code and never asks the model for tools`)

  const kept = new Map(earlier.filter((r) => r.status === "answered").map((r) => [r.id, r]))
  const errors = new Map<string, string[]>(
    earlier.flatMap((r) => (r.status === "failed" ? [[r.id, [...(r.earlier_errors ?? []), r.error ?? "unknown"]] as [string, string[]]] : []))
  )
  const records = cases.flatMap((item) => kept.get(item.id) ?? [])

  // One model, no retries, a count of every request, and an end at the first 429.
  const gate = createModelGate({ ...options, failoverReason })
  const completions = openai.chat.completions
  const realCreate = completions.create
  const realFetch = globalThis.fetch
  let sendAnswer = false
  let firstReply: OpenAI.Chat.Completions.ChatCompletion | undefined
  let answerRequest: Params | undefined
  completions.create = (async (params: Params, requestOptions?: OpenAI.RequestOptions) => {
    if (!params.stream) {
      return (firstReply = (await gate.create(params, requestOptions)) as OpenAI.Chat.Completions.ChatCompletion)
    }
    answerRequest = params
    return sendAnswer ? gate.create(params, requestOptions) : streamOf(params.model, "Not asked.")
  }) as unknown as typeof realCreate
  if (offline) {
    globalThis.fetch = async () => Response.json({ embedding: { values: Array(EMBEDDING_DIM).fill(1) } })
  }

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
      firstReply = answerRequest = undefined
      sendAnswer = item.intent_mode === "knowledge"
      const before = errors.get(item.id)
      let record: AgentEvalRecord
      try {
        const { answer } = await runAgent({
          message: item.message,
          userContext: EVAL_USER,
          conversationHistory: [],
          readWorkouts: async () => EVAL_WORKOUTS,
          onToken: () => {},
        })
        const given = textGiven(answerRequest!)
        if (given.includes(SEARCH_FAILED)) throw new Error("The search failed, so this says nothing about the coach")
        const choice = firstReply!.choices[0]
        const toolCalls = (choice.message.tool_calls ?? []).flatMap((call) => ("function" in call ? [call.function] : []))
        const text = choice.message.content

        let answers: AgentEvalRecord["answers"]
        if (sendAnswer && given.includes(ADDED_STATS)) {
          const without = await answerWithoutStats(answerRequest!, gate.create)
          answers = {
            with_log: { text: answer, details: detailsIn(answer) },
            without_log: { text: without, details: detailsIn(without) },
          }
        }
        record = {
          id: item.id,
          message: item.message,
          status: "answered",
          model: traffic.modelPerCall.at(-1),
          finish_reason: choice.finish_reason,
          tool_calls: toolCalls.map(({ name, arguments: args }) => ({ name, arguments: args })),
          prompt_tokens: traffic.calls[0]?.promptTokens,
          ...(text ? { text } : {}),
          ...(answers ? { answers } : {}),
          ...(before ? { earlier_errors: before } : {}),
          score: scoreCase(item, toolCalls.map((call) => call.name), toolsHad(given)),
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
          gate.stopRun({ kind: "repeated_failures", message: `${failuresInARow} cases in a row failed` })
        }
      }
      records.push(record)
      onRecord?.(record, records)
    }
  } finally {
    completions.create = realCreate
    globalThis.fetch = realFetch
  }
  return { records, requestsSent: gate.sent, stopped: gate.stop }
}

/** Stands in for the model: answers every case as the set expects. It proves the wiring, not the coach. */
export function createExpectedAnswers(
  cases: AgentGoldenCase[]
): (params: Params) => Promise<unknown> {
  return async (params) => {
    const item = cases.find((c) => params.messages.some((m) => m.role === "user" && m.content === c.message))
    if (!item) throw new Error("The request does not hold a question of the set")
    if (params.stream) return streamOf(params.model, "ok")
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
