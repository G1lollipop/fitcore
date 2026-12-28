import { supabase } from "@/lib/supabaseClient"
import { getUserOrNull } from "@/lib/auth/require-user"
import { chargeGuestAiCredit, refundGuestAiCredit } from "@/lib/auth/guest-ai-credit"
import { ActionError } from "@/lib/errors"
import { z } from "zod"

import type { AgentSSEEvent, CoachChatMessage } from "@/lib/ai/types"
import { runAgent, type AgentResult } from "@/lib/ai/coach/agent"
import { asAnswerInfo, type AnswerInfo } from "@/lib/ai/coach/answer-info"
import { coachFirst } from "@/lib/ai/safety/coach-safety-guard"
import { COACH_MESSAGE_MAX_LENGTH, CONTEXT_WAIT_MS } from "@/lib/ai/coach-limits"
import { CoachTurnStoppedError, CoachTurnTimeoutError, startCoachTurn } from "@/lib/ai/coach/coach-turn"
import { failoverReason, isProviderOut } from "@/lib/ai/models/model"
import { readWorkouts } from "@/lib/ai/coach/training-history"
import { buildUserContext } from "@/lib/ai/coach/user-context"

/**
 * Persist a lightweight per-turn observability trace (stage latencies + token
 * estimate). Best-effort: failures are logged and swallowed so they never
 * affect the user's answer.
 */
async function saveTrace(
  userId: string,
  messageId: string | null,
  conversationId: string,
  result: AgentResult,
  latencyMs: number
): Promise<void> {
  try {
    const { error } = await supabase.from("chat_trace").insert({
      user_id: userId,
      message_id: messageId,
      conversation_id: conversationId,
      mode: result.mode,
      tools_used: result.toolsUsed,
      latency_ms: latencyMs,
      plan_ms: result.timings?.planMs ?? null,
      tools_ms: result.timings?.toolsMs ?? null,
      generation_ms: result.timings?.generationMs ?? null,
      prompt_chars_approx: result.usage?.promptCharsApprox ?? null,
      completion_chars: result.usage?.completionChars ?? null,
      completion_tokens_approx: result.usage?.completionTokensApprox ?? null,
    })
    if (error) console.error("[/api/ai/chat] saveTrace error:", error)
  } catch (err) {
    console.error("[/api/ai/chat] saveTrace exception:", err)
  }
}

const MESSAGE_REQUIRED = "message is required"
const MESSAGE_TOO_LONG = `message is longer than ${COACH_MESSAGE_MAX_LENGTH} characters`
/**
 * `createConversationId` makes `fitcore-<user id>-<time>`. Loose about the user id,
 * because accounts from before Supabase Auth had other ids. It is stored with every
 * message, so its length has a limit. Empty means a new conversation.
 */
const CONVERSATION_ID = /^(?:fitcore-[\w.@:|+-]{1,150}-\d{10,16})?$/
const requestSchema = z.object({
  message: z.string({ error: MESSAGE_REQUIRED }).trim().min(1, MESSAGE_REQUIRED).max(COACH_MESSAGE_MAX_LENGTH, MESSAGE_TOO_LONG),
  conversationId: z.string().trim().regex(CONVERSATION_ID).optional(),
})

/**
 * Errors that prove that nothing was stored: PostgREST could not read the request or does not
 * know the column, or PostgreSQL refused the one statement for its data (22), a constraint
 * (23), a name or right (42) or a limit (54). A lost answer or a timeout proves nothing.
 */
const REFUSED = /^(?:PGRST102|PGRST204|(?:22|23|42|54)[0-9A-Z]{3})$/

/**
 * Persist one user → assistant turn as a single insert.
 *
 * Both rows go in one statement (so a turn is never half-saved) with explicit,
 * strictly increasing `created_at` values: history is ordered by that column,
 * and two independent inserts racing each other could store the answer ahead
 * of the question it replies to.
 *
 * `info` is what the page shows with the answer. When the database refuses it, the
 * turn is saved without it: the column is not there (yet or any more), or a text in it
 * cannot be stored.
 *
 * @returns the assistant row's id, or null when the turn could not be saved.
 */
async function saveTurn(
  userId: string,
  conversationId: string,
  userContent: string,
  assistantContent: string,
  info: AnswerInfo | null
): Promise<string | null> {
  const savedAt = Date.now()
  const { data, error } = await supabase
    .from("chat_messages")
    .insert([
      {
        user_id: userId,
        role: "user",
        content: userContent,
        conversation_id: conversationId,
        created_at: new Date(savedAt).toISOString(),
      },
      {
        user_id: userId,
        role: "assistant",
        content: assistantContent,
        ...(info ? { answer_info: info } : {}),
        conversation_id: conversationId,
        created_at: new Date(savedAt + 1).toISOString(),
      },
    ])
    .select("id, role")
  if (error) {
    console.error("[/api/ai/chat] saveTurn error:", error)
    if (info && REFUSED.test(error.code)) {
      return saveTurn(userId, conversationId, userContent, assistantContent, null)
    }
    return null
  }
  return data?.find((row) => row.role === "assistant")?.id ?? null
}

/** `null`: could not be read, also when it takes too long. */
async function loadRecentMessages(
  userId: string,
  conversationId: string,
  limit: number
): Promise<CoachChatMessage[] | null> {
  const { data, error } = await supabase
    .from("chat_messages")
    // Not `answer_info`: that is for the page.
    .select("role,content")
    .eq("user_id", userId)
    .eq("conversation_id", conversationId)
    // Newest `limit` rows; ascending + limit would return the *oldest* ones and
    // starve the model of the latest turns once a conversation grows past it.
    .order("created_at", { ascending: false })
    .limit(limit)
    .abortSignal(AbortSignal.timeout(CONTEXT_WAIT_MS))

  if (error) {
    console.error("[/api/ai/chat] loadRecentMessages error:", error)
    return null
  }

  return (data ?? [])
    .reverse()
    .map(
      (row): CoachChatMessage => ({
        role: row.role === "assistant" ? "assistant" : "user",
        content: row.content ?? "",
      })
    )
    .filter((m) => m.content.trim().length > 0)
}

export async function POST(request: Request) {
  const user = await getUserOrNull()
  if (!user) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), { status: 401 })
  }
  const userId = user.id

  const body = await request.json().catch(() => null)
  const parsed = requestSchema.safeParse(body)
  if (!parsed.success) {
    // Only this route's own wording goes back to the client, never zod's.
    const issue = parsed.error.issues[0]?.message
    return new Response(
      JSON.stringify({
        error: issue === MESSAGE_REQUIRED || issue === MESSAGE_TOO_LONG ? issue : "Invalid request",
      }),
      { status: 400 }
    )
  }

  const { message, conversationId: bodyConversationId } = parsed.data
  const startedAt = Date.now()
  const effectiveConversationId =
    bodyConversationId?.trim() || `fitcore-${userId}-${startedAt}`

  const encoder = new TextEncoder()

  // Serialize and encode an SSE event.
  const encodeEvent = (event: AgentSSEEvent): Uint8Array =>
    encoder.encode(`data: ${JSON.stringify(event)}\n\n`)

  // Once this sentence is shown it is a whole answer, whatever fails after it: it ends
  // with `done`, never with an error that draws attention from the call.
  const emergency = coachFirst(message)?.text
  const tokenEvent = (content: string): AgentSSEEvent => ({
    type: "token",
    content,
    ...(emergency ? { emergency: true } : {}),
  })
  const emergencyDone = (savedAs: string | null): AgentSSEEvent => ({
    type: "done",
    mode: "direct",
    citations: [],
    toolsUsed: [],
    meta: {
      conversationId: effectiveConversationId,
      persisted: Boolean(savedAs),
      assistantMessageId: savedAs ?? undefined,
    },
  })

  // A guest past the demo's AI allowance gets one error event, sent as a
  // normal stream so the coach shows it as its reply.
  const refusal = await chargeGuestAiCredit(userId, user.isGuest)
  if (refusal) {
    const event: AgentSSEEvent = {
      type: "error",
      code: refusal === ActionError.DEMO_LIMIT_REACHED ? "demo_limit" : "demo_daily_limit",
      message: "",
    }
    // The one sentence that matters is not part of the allowance. It is not saved:
    // nothing limits how often a guest without actions can ask.
    const events = emergency ? [tokenEvent(emergency), emergencyDone(null)] : [event]
    return new Response(new Blob(events.map(encodeEvent) as BlobPart[]), {
      headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" },
    })
  }

  const turn = startCoachTurn(request.signal)
  let closed = false
  let shown = ""
  /** Text has arrived, shown or not: from here on a guest's action stays used. */
  let answered = false

  const stream = new ReadableStream({
    async start(controller) {
      // Work that was given up on can still report back after the stream closed.
      const send = (event: AgentSSEEvent) => {
        if (!closed) controller.enqueue(encodeEvent(event))
      }
      const close = () => {
        if (closed) return
        closed = true
        controller.close()
      }

      const answer = async () =>
        // Run the agent: plan → tool calls → streaming generation.
        // onToken pushes each token to the client as it is generated.
        runAgent({
          message,
          // Both load in parallel, while an emergency already gets its first sentence.
          userContext: buildUserContext(userId),
          conversationHistory: bodyConversationId ? loadRecentMessages(userId, effectiveConversationId, 20) : [],
          readWorkouts: (signal) => readWorkouts(userId, signal),
          onStep: (step, { researchUnavailable }) => send({ type: "status", step, researchUnavailable }),
          onFirstText: () => {
            answered = true
            turn.firstWord()
          },
          onToken: (token) => {
            shown += token
            send(tokenEvent(token))
          },
          // Stopping, leaving or running out of time cancels the model calls
          // instead of letting them run on (or fail over) unseen.
          signal: turn.signal,
          firstWordBy: turn.firstWordBy,
        })

      try {
        const result = await turn.run(answer())
        turn.end()

        // Persist before sending `done` so the stream doesn't finish ahead of
        // the DB write and drop history; write failures don't affect this
        // answer and are surfaced honestly via meta.persisted.
        const assistantMessageId = await saveTurn(
          userId,
          effectiveConversationId,
          message,
          result.answer,
          asAnswerInfo({ ...result, emergency: Boolean(emergency) || undefined })
        )
        const persisted = Boolean(assistantMessageId)

        // Best-effort observability trace (never blocks/affects the reply).
        void saveTrace(userId, assistantMessageId, effectiveConversationId, result, Date.now() - startedAt)

        // done event: citations, mode, tool list (for debugging).
        send({
          type: "done",
          mode: result.mode,
          citations: result.citations,
          toolsUsed: result.toolsUsed,
          researchUnavailable: result.researchUnavailable,
          meta: {
            latencyMs: Date.now() - startedAt,
            conversationId: effectiveConversationId,
            persisted,
            assistantMessageId: assistantMessageId ?? undefined,
          },
        })
        close()
      } catch (error) {
        turn.end()
        // Stopped, or nobody is listening any more: nothing to report. The
        // unfinished turn is not saved, and a guest's action stays used, or
        // stopping just before the end would make the allowance endless.
        if (error instanceof CoachTurnStoppedError) return close()

        console.error("[/api/ai/chat] agent error:", error)
        const outOfTime = error instanceof CoachTurnTimeoutError
        // Every reply ended without text, or in the middle.
        const cut = error instanceof Error && error.name === "AnswerCutError"
        const empty = error instanceof Error && error.name === "EmptyAgentResponseError"
        const unavailable = !outOfTime && !cut && (empty || failoverReason(error) !== null)
        const code = outOfTime ? "timeout" : cut ? "answer_cut" : unavailable ? "ai_unavailable" : undefined
        // No model could answer right now (quota, overload, too slow, no text), the
        // answer was cut off, or the turn took too long: the client says so in plain
        // words. It also words everything else (t.aiChat.streamError); the details,
        // often technical, are only in the log above.
        send(
          emergency && shown
            ? emergencyDone(
                await saveTurn(userId, effectiveConversationId, message, shown.trimEnd(), {
                  mode: "direct",
                  citations: [],
                  emergency: true,
                })
              )
            : { type: "error", ...(code ? { code } : {}), message: "" }
        )
        // After telling the user: giving the action back is one more database call. A
        // timeout or an answer that was cut off keeps it used, since a guest could ask for
        // one so long that it always ends that way.
        if (!answered && isProviderOut(error)) await refundGuestAiCredit(userId, user.isGuest)
        close()
      }
    },
    cancel() {
      closed = true
      turn.stop()
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  })
}
