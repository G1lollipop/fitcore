import type { DietLogItem, WorkoutLogItem } from "@/app/actions/types"
import type { Goal } from "@/lib/metrics/daily-targets"
import type { PlanStructure } from "@/lib/plans/types"
import type { UnitChoice } from "@/lib/units"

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
  /** `emergency`: the answer began with the fixed emergency sentence, so the page adds nothing to it. */
  | { type: "token"; content: string; emergency?: boolean }
  | {
      type: "done"
      mode: AgentMode
      citations: Citation[]
      toolsUsed: string[]
      /** A search failed and the answer uses no source. The page says so; the model may not. */
      researchUnavailable?: boolean
      meta: AIChatMeta
    }
  | {
      type: "error"
      /** Always empty: the client words the error itself, and details stay in the server log. */
      message: string
      /**
       * `ai_unavailable`: every model was out of quota, unavailable, too slow or wrote nothing.
       * `answer_cut`: the answer ended in the middle, twice.
       * `timeout`: the whole turn ran out of time.
       * `demo_limit` / `demo_daily_limit`: a guest account's AI allowance, or
       * all guests' allowance for the day, is used up.
       */
      code?: "ai_unavailable" | "answer_cut" | "timeout" | "demo_limit" | "demo_daily_limit"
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
  /** The "[n]" it has in the answer; none when the answer names it by its title. */
  number?: number
}

/** A part of the coach's view of the user. */
export type UserContextPart = "settings" | "plan" | "meals" | "workouts"

/** One day in numbers. `workouts` holds their names. */
export interface CoachDay {
  date: string
  /** Entries logged: 0 means that no food was logged, not that nothing was eaten. */
  foods: number
  calories: number
  protein: number
  carbs: number
  fat: number
  burned: number
  minutes: number
  workouts: string[]
}

/**
 * What the coach can know about the user besides earlier training. Everything is
 * in kg and cm; `coach-context.ts` words it in the user's units.
 */
export interface UserContextPayload {
  /** Parts that could not be read: their values below are unknown, not empty. */
  failed: UserContextPart[]
  /** The app's calendar day and wall clock (`HH:MM`). */
  now: { date: string; time: string }
  units: UnitChoice
  goal: Goal | null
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
    /** Typed by hand. Not known for targets from before the app kept this. */
    custom: boolean
  }
  /** The active plan; `null` when there is none. `structure` is `null` when its days are unknown. */
  plan: { name: string; structure: PlanStructure | null } | null
  /** Added up from today's entries. */
  today: CoachDay
  /** The six days before today, newest first, also those without entries. */
  earlierDays: CoachDay[]
  logs: {
    dietLogs: DietLogItem[]
    workoutLogs: WorkoutLogItem[]
  }
}
