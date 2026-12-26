import type { AgentMode, Citation, CoachStep } from '@/lib/ai/types'

export interface Message {
  id: string
  role: 'user' | 'assistant'
  content: string
  timestamp: string
  mode?: AgentMode
  citations?: Citation[]
  toolsUsed?: string[]
  isStreaming?: boolean
  /** Begins with the emergency sentence: nothing may follow it that draws attention away from the call. */
  emergency?: boolean
  /** What the coach is doing, as the server last said. */
  step?: CoachStep
  /** A search failed and the answer has no sources. */
  researchUnavailable?: boolean
  /** The question, on an answer that failed or was stopped and can be asked for again. */
  retry?: string
  serverMessageId?: string
  /** The thumb the user gave the answer before the page was loaded. */
  rating?: 1 | -1
}
