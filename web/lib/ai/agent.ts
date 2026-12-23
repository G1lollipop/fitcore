import type {
  ChatCompletionChunk,
  ChatCompletionMessageParam,
  ChatCompletionMessageToolCall,
  ChatCompletionToolMessageParam,
} from "openai/resources/chat/completions"
import { streamChatCompletion } from "@/lib/ai/chat-completion"
import { AI_CHAT_MODELS, AI_USES_GOOGLE, cancellationError } from "@/lib/ai/model"
import { createAgentPlan } from "@/lib/ai/plan-step"
import {
  COACH_ANSWER_ATTEMPT_MS,
  COACH_FIRST_WORD_MS,
  COACH_PLAN_ATTEMPT_MS,
  COACH_PLAN_MS,
  HISTORY_WAIT_MS,
  MAX_TOOL_CALLS,
  RESEARCH_MAX_CHARS,
} from "@/lib/ai/coach-limits"
import { AGENT_TOOLS, closestTool } from "@/lib/ai/agent-tools"
import { formatTrainingHistory, formatUserBrief, formatUserStats } from "@/lib/ai/coach-context"
import type { StoredWorkout } from "@/lib/ai/training-history"
import type { Citation, CoachStep, AgentMode, UserContextPayload, CoachChatMessage } from "@/lib/ai/types"
import { chatWithRagRetrieve, type RagPassage } from "@/lib/ai/rag-client"

/** Whether any of the log could be read: without it, no answer is "from your log". */
const hasReadableLog = (ctx: UserContextPayload) =>
  (["meals", "workouts"] as const).some((part) => !ctx.failed.includes(part))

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

/** Zero-width characters alone are not an answer either. */
const VISIBLE = /[^\s\u200B-\u200D\u2060]/

/** Asks again after a reply without text or tool calls. */
export const EMPTY_REPLY_INSTRUCTION =
  "Your last reply was empty. Write the answer now, as text, with what you have, and say what you could not look up."

/** Closes the answer prompt so the model writes text instead of asking for more tools. */
export const ANSWER_NOW_INSTRUCTION =
  "You now have every tool result you need. Write the final answer for the user as text. Do not call any tools."

/**
 * Extra tool rounds the answer step may run. After reading a knowledge-base
 * result Gemini often wants a second, narrower search and replies with only
 * that tool call (no text, finish_reason "stop"); `tool_choice: "none"` is
 * ignored by its OpenAI-compatible endpoint, and an instruction not to call
 * tools only sometimes works. So the request is honoured, once.
 *
 * When the first model writes nothing at all, it is asked again in place of that
 * round, so a turn never makes more requests than with it. Moving on at once
 * would spend the small daily quota of the backup models.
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
  /** `null`: could not be read, which the model is told. */
  conversationHistory: CoachChatMessage[] | null
  /**
   * Reads this user's finished workouts, newest first; called at most once a turn,
   * and only when the model asks. The model never says whose they are. `null` or a
   * rejection: could not be read.
   */
  readWorkouts: (signal: AbortSignal) => Promise<StoredWorkout[] | null>
  onToken: (token: string) => void
  /** Told what starts now, so the user can see it while there is no text yet. */
  onStep?: (step: CoachStep, state: { researchUnavailable: boolean }) => void
  /** Aborted when the user goes away or the turn is out of time; stops the model calls without trying another model. */
  signal?: AbortSignal
  /** When the first word is due (epoch ms). Every step before it shares this time. */
  firstWordBy?: number
}): Promise<AgentResult> {
  const { message, userContext, conversationHistory, readWorkouts, onToken, onStep, signal } = params
  const firstWordBy = params.firstWordBy ?? Date.now() + COACH_FIRST_WORD_MS

  const planStart = Date.now()
  onStep?.("planning", { researchUnavailable: false })
  const { messages, planChoice, parsed } = await createAgentPlan({
    message,
    conversationHistory,
    userBrief: formatUserBrief(userContext),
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

  let historyRead: Promise<StoredWorkout[] | null> | undefined
  /** `null`: unknown. Never later than its limit, whatever the read does. */
  const earlierWorkouts = () =>
    (historyRead ??= new Promise((resolve, reject) => {
      const limit = AbortSignal.timeout(HISTORY_WAIT_MS)
      const either = signal ? AbortSignal.any([signal, limit]) : limit
      const giveUp = () => reject(either.reason)
      if (either.aborted) giveUp()
      either.addEventListener("abort", giveUp, { once: true })
      readWorkouts(either).then(resolve, reject)
    }).catch((err): null => {
      if (signal?.aborted) throw cancellationError(signal)
      console.error("[Agent] get_training_history failed:", err)
      return null
    }) as Promise<StoredWorkout[] | null>)
  let usedHistory = false
  let usedStats = false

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
      toolCalls.map(async (toolCall, i): Promise<ChatCompletionToolMessageParam> => {
        if (i >= MAX_TOOL_CALLS) {
          const content = `Not run: only the first ${MAX_TOOL_CALLS} tool calls at once are. Use their results.`
          return { role: "tool", tool_call_id: toolCall.id, content }
        }
        if (!("function" in toolCall)) {
          return { role: "tool", tool_call_id: toolCall.id, content: "unsupported tool type" }
        }
        const calledName = toolCall.function.name
        const known = (AGENT_TOOLS ?? []).some((tool) => "function" in tool && tool.function.name === calledName)
        // A name the model made up gets the data it most likely wanted: an error
        // alone made it end the turn without a word.
        const toolName = known ? calledName : closestTool(calledName)
        let args: Record<string, unknown> = {}
        try {
          const parsedArgs: unknown = JSON.parse(toolCall.function.arguments || "{}")
          if (parsedArgs && typeof parsedArgs === "object") args = parsedArgs as Record<string, unknown>
        } catch {
          // Malformed: handled below as missing arguments.
        }

        toolsUsed.push(calledName)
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
          usedStats = true
          content = formatUserStats(userContext)

        } else if (toolName === "get_training_history") {
          const workouts = await earlierWorkouts()
          if (workouts) usedHistory = true
          const exercise = typeof args.exercise === "string" ? args.exercise : ""
          content = formatTrainingHistory(workouts, exercise, userContext)

        } else {
          content =
            "There is no such tool, so nothing was looked up. Answer with what you have, say what you could not look up, and do not cite a source for it."
        }
        if (!known && toolName) content = `There is no such tool. This is the answer of ${toolName} instead:\n\n${content}`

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

  // Asks for a text answer; the answer step can still run one more round of
  // tools if the model insists (see MAX_ANSWER_EXTRA_ROUNDS).
  const answerNow: ChatCompletionMessageParam = { role: "system", content: ANSWER_NOW_INSTRUCTION }

  const genStart = Date.now()
  let fullAnswer = ""
  let hasVisibleContent = false
  let extraRounds = 0
  let emptyReply = false
  // Moves to the next model only if the current one fails over (quota,
  // unavailable, too slow) or ends its reply with no text, before it has shown
  // any text; after that the reply is never switched.
  let models: readonly string[] = AI_CHAT_MODELS
  while (models.length > 0) {
    const prompt = [...messages, answerNow]
    if (emptyReply) prompt.push({ role: "system", content: EMPTY_REPLY_INSTRUCTION })
    const generationParams = AI_USES_GOOGLE
      ? { messages: prompt, max_tokens: 4096, reasoning_effort: "low" as const }
      : { messages: prompt, temperature: 0.7, max_tokens: 900 }
    let answeredBy: string | undefined
    const toolCalls: ToolCall[] = []
    fullAnswer = ""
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
      if (token) {
        fullAnswer += token
        if (!hasVisibleContent) {
          if (!VISIBLE.test(token)) continue
          hasVisibleContent = true
          onToken(fullAnswer)
        } else {
          onToken(token)
        }
      }
    }
    if (hasVisibleContent) break

    // No text: run the tools it asked for, if any, and ask the same models again.
    const usable = toolCalls.filter((c) => "function" in c && c.function.name)
    const next = modelsAfter(models, answeredBy)
    emptyReply = usable.length === 0
    if (emptyReply && extraRounds < MAX_ANSWER_EXTRA_ROUNDS && next.length === models.length - 1) {
      extraRounds++
      console.warn(`[ai] ${answeredBy ?? models[0]} returned no text; asking once more`)
      continue
    }
    if (!emptyReply && extraRounds < MAX_ANSWER_EXTRA_ROUNDS) {
      extraRounds++
      messages.push({ role: "assistant", content: null, tool_calls: usable })
      messages.push(...(await runTools(usable)))
      continue
    }

    models = next
    if (models.length > 0) {
      console.warn(`[ai] ${answeredBy ?? models[0]} returned no text; trying ${models[0]}`)
    }
  }
  if (!hasVisibleContent) throw new EmptyAgentResponseError()

  const promptCharsApprox = messages.reduce(
    (n, m) => n + (typeof m.content === "string" ? m.content.length : 0),
    0
  )
  const generationMs = Date.now() - genStart

  // The label says what the answer rests on, not which tools were tried.
  const hasKnowledge = citations.length > 0
  const hasPersonal = usedHistory || (usedStats && hasReadableLog(userContext))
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
