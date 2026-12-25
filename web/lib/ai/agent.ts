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
import {
  ADDED_STATS_NOTE,
  AGENT_TOOLS,
  buildAgentPlanMessages,
  buildAgentSystemPrompt,
  CONTINUE_INSTRUCTION,
  emergencyNote,
  languageNote,
  MINOR_NOTE,
  TOOL_ALIASES,
  UNKNOWN_TOOL,
  withoutToolCalls,
} from "@/lib/ai/agent-tools"
import { usedWorks, withoutMarkers } from "@/lib/ai/cited-sources"
import { createAnswerText, endsWhole, hasSentenceEnds } from "@/lib/ai/answer-text"
import { coachFirst, guardContext, languageChange } from "@/lib/ai/coach-safety-guard"
import { formatTrainingHistory, formatUserBrief, formatUserStats } from "@/lib/ai/coach-context"
import { hasVisibleText } from "@/lib/ai/visible-text"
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
  /** The app added the user's log and the model asked for none of it: nobody knows whether the answer uses it. */
  logAdded: boolean
  /** Why the provider ended the last reply, in its own word; null when it gave none. */
  finishReason?: string | null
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

/** The answer stopped in the middle, and going on with it did not work either. */
class AnswerCutError extends Error {
  constructor(finishReason: string | null) {
    super(`The answer stopped in the middle (finish reason: ${finishReason ?? "none"})`)
    this.name = "AnswerCutError"
  }
}

/**
 * How often the answer step asks again after a reply with no text, or one that
 * stopped in the middle. No text often means only a tool call: after reading a
 * result Gemini likes to run a second, narrower search (`tool_choice: "none"` is
 * ignored by its OpenAI-compatible endpoint). The call is honoured, and the next
 * request shows the model no tools at all.
 */
const MAX_ANSWER_EXTRA_ROUNDS = 1

/**
 * The 1-based number of the work `citation` comes from, adding it at the end when
 * it is not there yet. All passages of a work share its number, in every search of
 * the turn; the list shows the one that was found first.
 */
export function workNumber(works: Citation[], citation: Citation): number {
  const at = works.findIndex((seen) => seen.source === citation.source && seen.title === citation.title)
  if (at >= 0) return at + 1
  works.push(citation)
  return works.length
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
  /** May still be loading: the first sentence in an emergency does not wait for it. */
  userContext: UserContextPayload | Promise<UserContextPayload>
  /** `null`: could not be read, which the model is told. */
  conversationHistory: CoachChatMessage[] | null | Promise<CoachChatMessage[] | null>
  /**
   * Reads this user's finished workouts, newest first; called at most once a turn,
   * and only when the model asks. The model never says whose they are. `null` or a
   * rejection: could not be read.
   */
  readWorkouts: (signal: AbortSignal) => Promise<StoredWorkout[] | null>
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
  const { message, readWorkouts, onToken, onFirstText, onStep, signal } = params
  const firstWordBy = params.firstWordBy ?? Date.now() + COACH_FIRST_WORD_MS

  // An emergency is answered at once, before anything is read or any model is
  // asked, and then without a search or a look at the log.
  const first = coachFirst(message)
  const emergency = first?.text
  const opening = emergency ? `${emergency}\n\n` : ""
  if (emergency) {
    onFirstText?.()
    onToken(opening)
  }
  const [userContext, history] = await Promise.all([params.userContext, params.conversationHistory])
  // Answers from before the markers were taken out can hold some.
  const conversationHistory =
    history?.map((m) => (m.role === "assistant" ? { ...m, content: withoutMarkers(m.content) } : m)) ?? null

  const userBrief = formatUserBrief(userContext)
  const guard = guardContext(message, conversationHistory, userContext)
  const language = languageChange(message, conversationHistory)
  const notes = [
    ...(language ? [languageNote(language === "toChinese")] : []),
    ...(guard.minor ? [MINOR_NOTE] : []),
  ]
  /** The works given to the model, in the order of their numbers. */
  const citations: Citation[] = []
  const answer = createAnswerText({ context: guard, works: citations, onText: onFirstText, onToken })
  const planStart = Date.now()

  if (emergency) {
    notes.unshift(emergencyNote(emergency, first?.crisis))
  } else {
    onStep?.("planning", { researchUnavailable: false })
  }
  const { messages, planChoice, parsed } = emergency
    ? {
        messages: buildAgentPlanMessages({ message, conversationHistory, userBrief, notes }),
        planChoice: null,
        parsed: null,
      }
    : await createAgentPlan({
        message,
        conversationHistory,
        userBrief,
        notes,
        signal,
        limits: {
          attemptTimeoutMs: COACH_PLAN_ATTEMPT_MS,
          totalTimeoutMs: Math.min(COACH_PLAN_MS, firstWordBy - planStart),
        },
      })
  const planMs = Date.now() - planStart

  const toolsUsed: string[] = []
  let toolsMs = 0
  let researchChars = 0
  /** A search failed in this turn: do not make the user wait for another. */
  let searchFailed = false
  /** What the user is shown of `citations`, the works given to the model by number: in the end only those the answer uses. */
  let listed = citations
  const researchUnavailable = () => searchFailed && listed.length === 0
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
  let addedStats = false

  /**
   * The passages as the model reads them, each labelled with the number of its
   * work, so a "[n]" in the answer points at work n (`usedWorks`).
   * A passage that no longer fits the answer's research limit is left out of
   * both, so no source is listed that the model did not read.
   */
  const formatPassages = (passages: RagPassage[]): string[] => {
    const shown: string[] = []
    for (const { text, citation } of passages) {
      const seenAs = given.get(text)
      if (seenAs !== undefined) {
        shown.push(`[${seenAs}] "${citation.title}"\n(a passage already given above)`)
        continue
      }
      // Passages are given whole; only one longer than the entire limit is cut.
      const passage = researchChars === 0 ? text.slice(0, RESEARCH_MAX_CHARS) : text
      if (researchChars + passage.length > RESEARCH_MAX_CHARS) continue
      researchChars += passage.length
      const number = workNumber(citations, citation)
      given.set(text, number)
      shown.push(`[${number}] "${citation.title}"\n${passage}`)
    }
    return shown
  }

  /** Runs one round of tool calls and returns their results, in order. */
  const runTools = async (toolCalls: ToolCall[]): Promise<ChatCompletionToolMessageParam[]> => {
    const toolsStart = Date.now()
    /** The first call of this round that really searched. */
    let searched = -1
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
        const toolName = known ? calledName : TOOL_ALIASES.get(calledName)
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
            if (searched < 0) searched = i
            onStep?.("searching", { researchUnavailable: false })
            const passages = await chatWithRagRetrieve({ query }, { signal })
            const shown = formatPassages(passages)
            if (passages.length === 0) {
              content = "No relevant content found in the knowledge base for this question. Answer from general knowledge where that is safe. Name no source, and do not mention research unless the user asked for it."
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
          content = UNKNOWN_TOOL
        }
        if (!known && toolName) content = `There is no such tool. This is the answer of ${toolName} instead:\n\n${content}`

        return { role: "tool", tool_call_id: toolCall.id, content }
      })
    )
    // When a question needs research and the user's data, the model often asks only for
    // the research (docs/evaluation.md). The data is loaded already, so it goes along.
    // Nobody knows whether the answer uses it, so there is no label then (`logAdded`).
    if (searched >= 0 && !usedStats && !addedStats && !emergency) {
      addedStats = true
      results[searched].content += `\n\n${ADDED_STATS_NOTE}\n\n${formatUserStats(userContext)}`
    }
    toolsMs += Date.now() - toolsStart
    return results
  }

  if (planChoice?.finish_reason === "tool_calls" && planChoice.message.tool_calls?.length) {
    messages.push(planChoice.message)
    messages.push(...(await runTools(planChoice.message.tool_calls)))
  }

  // The system prompt again, now asking for a text answer; the answer step can
  // still run one more round of tools if the model insists (see
  // MAX_ANSWER_EXTRA_ROUNDS). It takes the place of the planner's: a second
  // system message would replace the prompt instead of adding to it.
  const answerSystem: ChatCompletionMessageParam = {
    role: "system",
    content: buildAgentSystemPrompt({ userBrief, historyUnread: !conversationHistory, step: "answer", notes }),
  }

  const genStart = Date.now()
  let finished = false
  let finishReason: string | null = null
  let extraRounds = 0
  let plainText = false
  /** What was shown of a reply that stopped in the middle; the next one continues it. */
  let goOnAfter = ""
  // Moves to the next model only if the current one fails over (quota,
  // unavailable, too slow) or ends its reply with no text, before it has shown
  // any text; after that the reply is never switched.
  let models: readonly string[] = AI_CHAT_MODELS
  const writeAnswer = async () => {
    while (models.length > 0) {
      const request = [answerSystem, ...messages.slice(1)]
      // The first try keeps the model's own calls, so that it can still ask for a
      // narrower search. After that the same model is asked at once for plain text,
      // before any slower backup.
      const prompt = plainText ? withoutToolCalls(request) : request
      if (goOnAfter) {
        prompt.push({ role: "assistant", content: goOnAfter }, { role: "user", content: CONTINUE_INSTRUCTION })
      }
      const generationParams = AI_USES_GOOGLE
        ? { messages: prompt, max_tokens: 4096, reasoning_effort: "low" as const }
        : { messages: prompt, temperature: 0.7, max_tokens: 900 }
      let answeredBy: string | undefined
      let text = ""
      const toolCalls: ToolCall[] = []
      const shownBefore = answer.shown
      finishReason = null
      onStep?.("writing", { researchUnavailable: researchUnavailable() })
      const limits = {
        attemptTimeoutMs: COACH_ANSWER_ATTEMPT_MS,
        // Once text is showing, only the limit of the whole turn is left.
        totalTimeoutMs: Math.max(firstWordBy - Date.now(), shownBefore ? COACH_ANSWER_ATTEMPT_MS : 0),
      }
      for await (const chunk of streamChatCompletion(models, generationParams, { ...limits, signal })) {
        answeredBy ??= chunk.model
        const choice = chunk.choices[0]
        finishReason = choice?.finish_reason ?? finishReason
        for (const call of choice?.delta?.tool_calls ?? []) addToolCallDelta(toolCalls, call, `answer-${extraRounds}`)
        const token = choice?.delta?.content ?? ""
        text += token
        answer.push(token)
      }

      plainText = true
      const usable = toolCalls.filter((c) => "function" in c && c.function.name)
      const roundLeft = extraRounds < MAX_ANSWER_EXTRA_ROUNDS
      if (hasVisibleText(text)) {
        // Only the finish reason tells. Google sometimes closes a stream without
        // one, mostly in the middle of a sentence.
        const cut = answer.endsInWorks ? false : finishReason ? !["stop", "tool_calls"].includes(finishReason) : !endsWhole(text)
        if (!cut && (usable.length === 0 || !roundLeft)) {
          answer.finish()
          return void (finished = true)
        }
        if (!roundLeft) {
          answer.finish()
          // Twice without a reason, in text whose end cannot tell: showing it is
          // better than an error.
          if (!finishReason && !hasSentenceEnds(answer.shown)) return void (finished = true)
          throw new AnswerCutError(finishReason)
        }
        // Only an announcement so far ("Let me check your log."), or cut off.
        extraRounds++
        if (usable.length > 0) {
          answer.finish()
          answer.say("\n\n")
          messages.push({ role: "assistant", content: text, tool_calls: usable })
          messages.push(...(await runTools(usable)))
          continue
        }
        console.warn(`[ai] ${answeredBy ?? models[0]} stopped in the middle (${finishReason ?? "no reason"}); asking it to go on`)
        answer.dropUnfinished()
        const kept = answer.shown.slice(shownBefore.length)
        // With nothing of it shown, it is simply written anew.
        if (hasVisibleText(kept)) {
          if (!/[\s。！？]$/.test(kept)) answer.say(" ")
          goOnAfter = kept
        }
        continue
      }
      answer.dropUnfinished()
      if (goOnAfter) throw new AnswerCutError(finishReason)

      // No text: run the tools it asked for, if any, and ask the same models once more.
      const next = modelsAfter(models, answeredBy)
      const firstAnswered = answeredBy !== undefined && next.length === AI_CHAT_MODELS.length - 1
      if (roundLeft && (usable.length > 0 || firstAnswered)) {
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
  }
  try {
    await writeAnswer()
    if (!finished) throw new EmptyAgentResponseError()
  } catch (error) {
    // The one sentence that matters is out, and it is a whole answer.
    if (!emergency || signal?.aborted) throw error
    console.error("[Agent] an emergency got only its fixed answer:", error)
  }
  const fullAnswer = opening + answer.shown

  const promptCharsApprox = messages.reduce(
    (n, m) => n + (typeof m.content === "string" ? m.content.length : 0),
    0
  )
  const generationMs = Date.now() - genStart

  // The label says what the answer rests on, not which tools were tried.
  listed = usedWorks(`${fullAnswer}\n${answer.leftOut}`, answer.marked, citations)
  const hasKnowledge = listed.length > 0
  const hasPersonal = usedHistory || (usedStats && hasReadableLog(userContext))
  const mode: AgentMode =
    hasKnowledge && hasPersonal ? "hybrid" : hasKnowledge ? "knowledge" : hasPersonal ? "personal" : "direct"

  return {
    answer: fullAnswer,
    citations: listed,
    mode,
    toolsUsed,
    researchUnavailable: researchUnavailable(),
    logAdded: addedStats && !hasPersonal,
    finishReason,
    timings: { planMs, toolsMs, generationMs },
    usage: {
      promptCharsApprox,
      completionChars: fullAnswer.length,
      completionTokensApprox: Math.ceil(fullAnswer.length / 4),
    },
  }
}
