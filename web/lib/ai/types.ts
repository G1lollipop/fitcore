import type { DietLogItem, WorkoutLogItem } from "@/app/actions/types"

/** A single chat message (user / assistant). */
export interface CoachChatMessage {
  role: "user" | "assistant"
  content: string
}

/** Agent mode: the LLM autonomously decides which tools to call. */
export type AgentMode = "knowledge" | "personal" | "hybrid" | "direct"

/** What the coach is doing before the first word. Sent when it starts, never guessed by the page. */
export type CoachStep = "planning" | "searching" | "writing"

/** SSE streaming event. */
export type AgentSSEEvent =
  | { type: "status"; step: CoachStep; researchUnavailable?: boolean }
  | { type: "token"; content: string }
  | {
      type: "done"
      mode: AgentMode
      citations: Citation[]
      toolsUsed: string[]
      /** A search failed and the answer has no sources. The page says so; the model may not. */
      researchUnavailable?: boolean
      meta: AIChatMeta
    }
  | {
      type: "error"
      /** Always empty: the client words the error itself, and details stay in the server log. */
      message: string
      /**
       * `ai_unavailable`: every model was out of quota, unavailable or too slow.
       * `timeout`: the whole turn ran out of time.
       * `demo_limit` / `demo_daily_limit`: a guest account's AI allowance, or
       * all guests' allowance for the day, is used up.
       */
      code?: "ai_unavailable" | "timeout" | "demo_limit" | "demo_daily_limit"
    }

export interface AIChatMeta {
  latencyMs?: number
  conversationId?: string
  retrievalK?: number        // number of chunks the LLM chose to retrieve
  persisted?: boolean        // whether the message was successfully written to the history store
  assistantMessageId?: string // chat_messages.id of the persisted assistant reply (for feedback)
}

export interface Citation {
  id?: string | null
  title: string
  source: string
  snippet: string
  score?: number | null
}

/** A read behind the coach's view of the user. */
export type UserContextPart = "settings" | "today" | "meals" | "workouts"

export interface UserContextPayload {
  /** Reads that failed: their values below are unknown, not empty. */
  failed: UserContextPart[]
  profile: {
    age?: number | null
    gender?: string | null
    height?: number | null
    weight?: number | null
    activityLevel?: string | null
  }
  targets: {
    calories?: number | null
    protein?: number | null
    carbs?: number | null
    fat?: number | null
  }
  today: {
    calories?: number | null
    protein?: number | null
    carbs?: number | null
    fat?: number | null
    caloriesBurned?: number | null
    workoutDuration?: number | null
  }
  plan: {
    currentWorkoutPlan?: string | null
    currentPlanId?: string | null
  }
  logs: {
    dietLogs: DietLogItem[]
    workoutLogs: WorkoutLogItem[]
  }
}
