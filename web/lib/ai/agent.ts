import type {
  ChatCompletionChunk,
  ChatCompletionMessageParam,
  ChatCompletionMessageToolCall,
  ChatCompletionToolMessageParam,
} from "openai/resources/chat/completions"
import { buildAgentSystemPrompt, withoutToolCalls } from "@/lib/ai/agent-tools"
import { createAnswerText } from "@/lib/ai/answer-text"
import { streamChatCompletion } from "@/lib/ai/chat-completion"
import { AI_CHAT_MODELS, AI_USES_GOOGLE, cancellationError } from "@/lib/ai/model"
import { asksToWrite } from "@/lib/ai/coach-guard"
import { createAgentPlan } from "@/lib/ai/plan-step"
import {
  COACH_ANSWER_ATTEMPT_MS,
  COACH_FIRST_WORD_MS,
  COACH_PLAN_ATTEMPT_MS,
  COACH_PLAN_MS,
  RESEARCH_MAX_CHARS,
} from "@/lib/ai/coach-limits"
import type { Citation, CoachStep, AgentMode, UserContextPayload, CoachChatMessage } from "@/lib/ai/types"
import { hasVisibleText } from "@/lib/ai/visible-text"
import { chatWithRagRetrieve, type RagPassage } from "@/lib/ai/rag-client"

const UNREADABLE = "could not be read right now (unknown, not zero and not empty)"

function formatUserContext(ctx: UserContextPayload): string {
  const { profile, targets, today, logs } = ctx
  const failed = new Set(ctx.failed)
  const lines: string[] = ["[User profile]"]

  if (failed.has("settings")) {
    lines.push(`Profile and daily targets: ${UNREADABLE}`)
  } else {
    if (profile.age) lines.push(`Age: ${profile.age}`)
    if (profile.gender) lines.push(`Gender: ${profile.gender === "male" ? "male" : "female"}`)
    if (profile.height) lines.push(`Height: ${profile.height} cm`)
    if (profile.weight) lines.push(`Weight: ${profile.weight} kg`)
  }

  const target = (value: number | null | undefined) =>
    failed.has("settings") ? "target unavailable" : (value ?? "not set")
  lines.push(`\n[Today's nutrition progress]`)
  if (failed.has("today")) {
    lines.push(`Today's totals: ${UNREADABLE}`)
    if (!failed.has("settings")) {
      lines.push(
        `Daily targets: ${target(targets.calories)} kcal, protein ${target(targets.protein)} g, ` +
          `carbs ${target(targets.carbs)} g, fat ${target(targets.fat)} g`
      )
    }
  } else {
    lines.push(`Calories: ${today.calories ?? 0} / ${target(targets.calories)} kcal`)
    lines.push(`Protein: ${today.protein ?? 0} / ${target(targets.protein)} g`)
    lines.push(`Carbs: ${today.carbs ?? 0} / ${target(targets.carbs)} g`)
    lines.push(`Fat: ${today.fat ?? 0} / ${target(targets.fat)} g`)
    lines.push(`Calories burned: ${today.caloriesBurned ?? 0} kcal / Workout duration: ${today.workoutDuration ?? 0} min`)
  }

  if (failed.has("meals")) {
    lines.push(`\n[Today's food log]\nFood log: ${UNREADABLE}`)
  } else if (logs.dietLogs.length > 0) {
    lines.push(`\n[Today's food log (last 5)]`)
    logs.dietLogs.slice(-5).forEach((log) => {
      lines.push(`- ${log.food_name || "food"}: ${log.calories || 0} kcal`)
    })
  }

  if (failed.has("workouts")) {
    lines.push(`\n[Today's workout log]\nWorkout log: ${UNREADABLE}`)
  } else if (logs.workoutLogs.length > 0) {
    lines.push(`\n[Today's workout log (last 5)]`)
    logs.workoutLogs.slice(-5).forEach((log) => {
      lines.push(`- ${log.workout_name || "workout"}: ${log.duration_minutes || 0} min`)
    })
  }

  // Left unsaid, the model asks for the plan with a tool that does not exist.
  lines.push("\n[Training plan and earlier days]\nNot part of this data. The user finds the plan and today's workout on Today, and earlier days in Record.")

  return lines.join("\n")
}

/** Whether any of today's log could be read: without it, no answer is "from your log". */
const hasReadableLog = (ctx: UserContextPayload) =>
  (["today", "meals", "workouts"] as const).some((part) => !ctx.failed.includes(part))

export interface AgentResult {
  answer: string
  citations: Citation[]
  mode: AgentMode
  toolsUsed: string[]
  /** A search failed and the answer has no sources. */
  researchUnavailable: boolean
  retrievalK?: number
  timings?: { planMs: number; toolsMs: number; generationMs: number }
  usage?: {
    promptCharsApprox: number
    completionChars: number
    completionTokensApprox: number
  }
}

/** Empty message lets the chat route use its localized generic stream error. */
class EmptyAgentResponseError extends Error {
  constructor() {
    super("")
    this.name = "EmptyAgentResponseError"
  }
}

/**
 * How often the answer step asks again after a reply with no text. Often it was
 * only a tool call: after reading a result Gemini likes to run a second, narrower
 * search (`tool_choice: "none"` is ignored by its OpenAI-compatible endpoint). The
 * call is honoured, and the next request shows the model no tools at all.
 */
const MAX_ANSWER_EXTRA_ROUNDS = 1

/** Same passage of the same source: by id when the store gives one. */
function sameCitation(a: Citation, b: Citation): boolean {
  if (a.id && b.id) return a.id === b.id
  return a.source === b.source && a.snippet === b.snippet
}

/**
 * The 1-based number of `citation` in the list shown to the user, adding it at
 * the end when it is not there yet. A passage found again by a later search
 * keeps the number it was first given.
 */
export function citationNumber(citations: Citation[], citation: Citation): number {
  const at = citations.findIndex((seen) => sameCitation(seen, citation))
  if (at >= 0) return at + 1
  citations.push(citation)
  return citations.length
}

type ToolCall = ChatCompletionMessageToolCall
type ToolCallDelta = ChatCompletionChunk.Choice.Delta.ToolCall

/**
 * Builds whole tool calls from streamed pieces. Name and arguments may come in
 * fragments keyed by `index`; any other fields the provider adds (Gemini's
 * thought signature in `extra_content`) are kept, since it must be sent back
 * with the call.
 */
export function addToolCallDelta(calls: ToolCall[], delta: ToolCallDelta, fallbackId: string): void {
  const { index, function: fn, ...rest } = delta
  const at = typeof index === "number" ? index : calls.length
  const call = (calls[at] ??= {
    id: "",
    type: "function",
    function: { name: "", arguments: "" },
  } as ToolCall)
  for (const [key, value] of Object.entries(rest)) {
    if (value !== undefined && value !== null && value !== "") (call as unknown as Record<string, unknown>)[key] = value
  }
  if (!call.id) call.id = `${fallbackId}-${at}`
  if ("function" in call) {
    if (fn?.name && !call.function.name) call.function.name = fn.name
    if (fn?.arguments) call.function.arguments += fn.arguments
  }
}

/**
 * The models after the one that gave an empty reply. The response's `model`
 * may carry a prefix (`models/…`) or a version suffix, so match loosely; an
 * unknown answerer counts as the first model.
 */
export function modelsAfter(models: readonly string[], answeredBy: string | undefined): readonly string[] {
  const index = answeredBy
    ? models.findIndex((m) => answeredBy === m || answeredBy.endsWith(`/${m}`) || answeredBy.startsWith(`${m}-`))
    : -1
  return models.slice(Math.max(index, 0) + 1)
}

export async function runAgent(params: {
  message: string
  userContext: UserContextPayload
  conversationHistory: CoachChatMessage[]
  onToken: (token: string) => void
  /** The first text has arrived. It can be earlier than the first `onToken`, which may wait for a whole sentence. */
  onFirstText?: () => void
  /** Told what starts now, so the user can see it while there is no text yet. */
  onStep?: (step: CoachStep, state: { researchUnavailable: boolean }) => void
  /** Aborted when the user goes away or the turn is out of time; stops the model calls without trying another model. */
  signal?: AbortSignal
  /** When the first word is due (epoch ms). Every step before it shares this time. */
  firstWordBy?: number
}): Promise<AgentResult> {
  const { message, userContext, conversationHistory, onToken, onFirstText, onStep, signal } = params
  const firstWordBy = params.firstWordBy ?? Date.now() + COACH_FIRST_WORD_MS

  const planStart = Date.now()
  onStep?.("planning", { researchUnavailable: false })
  const { messages, planChoice, parsed } = await createAgentPlan({
    message,
    conversationHistory,
    signal,
    limits: {
      attemptTimeoutMs: COACH_PLAN_ATTEMPT_MS,
      totalTimeoutMs: Math.min(COACH_PLAN_MS, firstWordBy - planStart),
    },
  })
  const planMs = Date.now() - planStart

  const toolsUsed: string[] = []
  const citations: Citation[] = []
  const retrievalK = parsed.retrievalK
  let toolsMs = 0
  let researchChars = 0
  /** A search failed in this turn: do not make the user wait for another. */
  let searchFailed = false
  const researchUnavailable = () => searchFailed && citations.length === 0
  /** Passages already given to the model, with the number each was given under. */
  const given = new Map<string, number>()

  /**
   * The passages as the model reads them, each labelled with its source's number
   * in the citation list the user sees, so "[n]" in the answer points at item n.
   * A passage that no longer fits the answer's research limit is left out of
   * both, so no source is listed that the model did not read.
   */
  const formatPassages = (passages: RagPassage[]): string[] => {
    const shown: string[] = []
    for (const { text, citation } of passages) {
      const seenAs = given.get(text)
      if (seenAs !== undefined) {
        shown.push(`[${seenAs}] "${citation.title}"\n(same passage as [${seenAs}], already given)`)
        continue
      }
      // Passages are given whole; only one longer than the entire limit is cut.
      const passage = researchChars === 0 ? text.slice(0, RESEARCH_MAX_CHARS) : text
      if (researchChars + passage.length > RESEARCH_MAX_CHARS) continue
      researchChars += passage.length
      const number = citationNumber(citations, citation)
      given.set(text, number)
      shown.push(`[${number}] "${citation.title}"\n${passage}`)
    }
    return shown
  }

  /** Runs one round of tool calls and returns their results, in order. */
  const runTools = async (toolCalls: ToolCall[]): Promise<ChatCompletionToolMessageParam[]> => {
    const toolsStart = Date.now()
    const results = await Promise.all(
      toolCalls.map(async (toolCall): Promise<ChatCompletionToolMessageParam> => {
        if (!("function" in toolCall)) {
          return { role: "tool", tool_call_id: toolCall.id, content: "unsupported tool type" }
        }
        const toolName = toolCall.function.name
        let args: Record<string, unknown> = {}
        try {
          const parsedArgs: unknown = JSON.parse(toolCall.function.arguments || "{}")
          if (parsedArgs && typeof parsedArgs === "object") args = parsedArgs as Record<string, unknown>
        } catch {
          // Malformed: handled below as missing arguments.
        }

        toolsUsed.push(toolName)
        let content = ""

        const query = typeof args.query === "string" ? args.query.trim() : ""
        if (toolName === "query_knowledge_base" && !query) {
          // Never search with the user's own message instead: it may hold
          // personal details. The model gets at most MAX_ANSWER_EXTRA_ROUNDS more
          // chances to search, so this cannot loop.
          content =
            "The search did not run because it had no query. Search again with a short query about the topic, without the user's personal details, or answer from general fitness knowledge, say that you did not check the research, and do not cite a source."
        } else if (toolName === "query_knowledge_base") {
          try {
            if (searchFailed) throw new Error("skipped, an earlier search in this turn failed")
            onStep?.("searching", { researchUnavailable: false })
            const k = typeof args.k === "number" ? args.k : retrievalK
            const passages = await chatWithRagRetrieve({ query, topK: k }, { signal })
            const shown = formatPassages(passages)
            if (passages.length === 0) {
              content = "No relevant content found in the knowledge base for this question. Say so, and do not cite a source for it."
            } else if (shown.length === 0) {
              content = "No room for more research in this answer. Use the passages you already have."
            } else {
              content = `Relevant content from the knowledge base for "${query}" (${shown.length} item(s)):\n\n${shown.join("\n\n")}`
            }
          } catch (err) {
            if (signal?.aborted) throw cancellationError(signal)
            searchFailed = true
            content =
              "The knowledge base could not be searched right now. Answer from general fitness knowledge, say that you could not check the research, and do not cite a source for it."
            console.error("[Agent] query_knowledge_base failed:", err)
          }

        } else if (toolName === "get_user_stats") {
          content = formatUserContext(userContext)

        } else {
          content = `Unknown tool: ${toolName}`
        }

        return { role: "tool", tool_call_id: toolCall.id, content }
      })
    )
    toolsMs += Date.now() - toolsStart
    return results
  }

  if (planChoice.finish_reason === "tool_calls" && planChoice.message.tool_calls?.length) {
    messages.push(planChoice.message)
    messages.push(...(await runTools(planChoice.message.tool_calls)))
  }

  // The system prompt again, now asking for a text answer; the answer step can
  // still run one more round of tools if the model insists (see
  // MAX_ANSWER_EXTRA_ROUNDS). It takes the place of the planner's: a second
  // system message would replace the prompt instead of adding to it.
  const answerSystem: ChatCompletionMessageParam = {
    role: "system",
    content: buildAgentSystemPrompt("answer"),
  }

  const genStart = Date.now()
  const answer = createAnswerText({
    checked: asksToWrite(message, conversationHistory),
    onText: onFirstText,
    onToken,
  })
  let answered = false
  let extraRounds = 0
  let plainText = false
  // Moves to the next model only if the current one fails over (quota,
  // unavailable, too slow) or ends its reply with no text, before it has shown
  // any text; after that the reply is never switched.
  let models: readonly string[] = AI_CHAT_MODELS
  while (models.length > 0) {
    const request = [answerSystem, ...messages.slice(1)]
    // The first try keeps the model's own calls, so that it can still ask for a
    // narrower search. After a reply without text the same model is asked at once
    // for plain text, before any slower backup.
    const prompt = plainText ? withoutToolCalls(request) : request
    const generationParams = AI_USES_GOOGLE
      ? { messages: prompt, max_tokens: 4096, reasoning_effort: "low" as const }
      : { messages: prompt, temperature: 0.7, max_tokens: 900 }
    let answeredBy: string | undefined
    const toolCalls: ToolCall[] = []
    let text = ""
    onStep?.("writing", { researchUnavailable: researchUnavailable() })
    const limits = {
      attemptTimeoutMs: COACH_ANSWER_ATTEMPT_MS,
      totalTimeoutMs: firstWordBy - Date.now(),
    }
    for await (const chunk of streamChatCompletion(models, generationParams, { ...limits, signal })) {
      answeredBy ??= chunk.model
      const delta = chunk.choices[0]?.delta
      for (const call of delta?.tool_calls ?? []) addToolCallDelta(toolCalls, call, `answer-${extraRounds}`)
      const token = delta?.content ?? ""
      text += token
      answer.push(token)
    }
    answer.finish()
    answered = hasVisibleText(text)
    if (answered) break

    // No text: run the tools it asked for, if any, and ask the same models once more.
    plainText = true
    const next = modelsAfter(models, answeredBy)
    const usable = toolCalls.filter((c) => "function" in c && c.function.name)
    const firstAnswered = answeredBy !== undefined && next.length === AI_CHAT_MODELS.length - 1
    if (extraRounds < MAX_ANSWER_EXTRA_ROUNDS && (usable.length > 0 || firstAnswered)) {
      extraRounds++
      console.warn(`[ai] ${answeredBy ?? models[0]} returned no text; asking once more, without tools`)
      if (usable.length > 0) {
        messages.push({ role: "assistant", content: null, tool_calls: usable })
        messages.push(...(await runTools(usable)))
      }
      continue
    }

    models = next
    if (models.length > 0) {
      console.warn(`[ai] ${answeredBy ?? models[0]} returned no text; trying ${models[0]}`)
    }
  }
  if (!answered) throw new EmptyAgentResponseError()
  const fullAnswer = answer.shown

  const promptCharsApprox = messages.reduce(
    (n, m) => n + (typeof m.content === "string" ? m.content.length : 0),
    0
  )
  const generationMs = Date.now() - genStart

  // The label says what the answer rests on, not which tools were tried.
  const hasKnowledge = citations.length > 0
  const hasPersonal = toolsUsed.includes("get_user_stats") && hasReadableLog(userContext)
  const mode: AgentMode =
    hasKnowledge && hasPersonal ? "hybrid" : hasKnowledge ? "knowledge" : hasPersonal ? "personal" : "direct"

  return {
    answer: fullAnswer,
    citations,
    mode,
    toolsUsed,
    researchUnavailable: researchUnavailable(),
    retrievalK,
    timings: { planMs, toolsMs, generationMs },
    usage: {
      promptCharsApprox,
      completionChars: fullAnswer.length,
      completionTokensApprox: Math.ceil(fullAnswer.length / 4),
    },
  }
}
