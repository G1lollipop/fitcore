'use client'

import { useCallback, useRef, useState } from 'react'
import { COACH_MESSAGE_MAX_LENGTH, COACH_SILENCE_MS } from '@/lib/ai/coach-limits'
import type { AgentSSEEvent } from '@/lib/ai/types'
import { useLanguage } from '@/lib/i18n/provider'
import type { Dictionary } from '@/lib/i18n'
import type { Message } from '../types'
import { nowLabel } from '../utils'

interface UseChatStreamArgs {
  conversationId: string
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>
  onAssistantDone?: () => void
}

export interface UseChatStreamResult {
  isTyping: boolean
  sendMessage: (text: string) => Promise<void>
  /** Ends the answer being written; what already arrived stays. */
  stop: () => void
  /** Asks the question of a failed or stopped answer again, in its place. */
  retry: (failed: Message) => Promise<void>
}

/** The server answered with an HTTP error; its message is already localized. */
class RequestFailedError extends Error {
  constructor(
    message: string,
    /** Whether asking the same again can help. */
    readonly canRetry: boolean
  ) {
    super(message)
  }
}

/**
 * One SSE block = `data: {json}\n\n`. Returns the parsed event, or `null`
 * if the block has no usable data line / fails to JSON-parse.
 */
function parseSSEBlock(block: string): AgentSSEEvent | null {
  const dataLine = block.split('\n').find((l) => l.startsWith('data: '))
  if (!dataLine) return null
  const jsonStr = dataLine.slice(6).trim()
  if (!jsonStr) return null
  try {
    return JSON.parse(jsonStr) as AgentSSEEvent
  } catch {
    return null
  }
}

/**
 * Ends an answer that has no `done` event: the text that arrived stays, with
 * `reason` below it. An emergency sentence stands alone: no reason, no new try.
 */
function endWith(m: Message, reason: string, retry: string | undefined): Message {
  if (m.emergency) return { ...m, isStreaming: false }
  const content = m.content.trim() ? `${m.content}\n\n${reason}` : reason
  return { ...m, content, retry, isStreaming: false }
}

/**
 * Apply one SSE event to the message list. Token events append to the
 * current streaming bubble; done events finalise it; error events say why it
 * stopped, and `question` can then be asked again.
 */
function applyEvent(
  event: AgentSSEEvent,
  aiMsgId: string,
  question: string,
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>,
  t: Dictionary,
  onAssistantDone?: () => void
) {
  if (event.type === 'token') {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === aiMsgId ? { ...m, content: m.content + event.content, emergency: m.emergency || event.emergency } : m
      )
    )
    return
  }

  if (event.type === 'status') {
    const { step, researchUnavailable } = event
    setMessages((prev) => prev.map((m) => (m.id === aiMsgId ? { ...m, step, researchUnavailable } : m)))
    return
  }

  if (event.type === 'done') {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === aiMsgId
          ? {
              ...m,
              isStreaming: false,
              mode: event.mode,
              citations: event.citations ?? [],
              toolsUsed: event.toolsUsed ?? [],
              researchUnavailable: event.researchUnavailable,
              logAdded: event.logAdded,
              serverMessageId: event.meta?.assistantMessageId,
            }
          : m
      )
    )
    onAssistantDone?.()
    return
  }

  if (event.type === 'error') {
    const text =
      event.code === 'ai_unavailable'
        ? t.aiChat.busy
        : event.code === 'answer_cut'
          ? t.aiChat.interrupted
          : event.code === 'timeout'
            ? t.aiChat.timeout
            : event.code === 'demo_limit'
              ? t.errors.DEMO_LIMIT_REACHED
              : event.code === 'demo_daily_limit'
                ? t.errors.DEMO_DAILY_LIMIT
                : // Never the event's own text, which could be a technical error.
                  t.aiChat.streamError
    // The demo's allowance is used up: asking again would be refused too.
    const demoOver = event.code === 'demo_limit' || event.code === 'demo_daily_limit'
    const retry = demoOver ? undefined : question
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== aiMsgId) return m
        const ended = endWith(m, text, retry)
        // Nothing stands beside the emergency sentence.
        return demoOver && !m.emergency ? { ...ended, demoOver } : ended
      })
    )
  }
}

/**
 * The answer ended without a `done` or `error` event: stopped by the user, or
 * lost (server crash, proxy timeout, dropped or silent connection). Stop the
 * cursor and say `reason`, keeping any text that did arrive. Otherwise the
 * bubble blinks forever, blank or half-written, with nothing telling the user
 * to ask again.
 */
function finishEarly(
  aiMsgId: string,
  question: string,
  reason: string,
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>
) {
  setMessages((prev) =>
    prev.map((m) => (m.id === aiMsgId && m.isStreaming ? endWith(m, reason, question) : m))
  )
}

/**
 * Owns the request lifecycle to /api/ai/chat: optimistically appends the
 * user message, inserts an empty streaming assistant bubble, then reads
 * the SSE stream block-by-block and patches the bubble in place.
 *
 * Pure side-effect hook — relies on `setMessages` from `useConversations`
 * to mutate the shared message list, so the two stay in sync without
 * needing a context provider.
 */
export function useChatStream({
  conversationId,
  setMessages,
  onAssistantDone,
}: UseChatStreamArgs): UseChatStreamResult {
  const { t } = useLanguage()
  const [isTyping, setIsTyping] = useState(false)
  /** The request being answered; aborting it also ends the work on the server. */
  const request = useRef<AbortController | null>(null)
  const stopped = useRef(false)

  const stop = useCallback(() => {
    stopped.current = true
    request.current?.abort()
  }, [])

  const sendMessage = useCallback(
    async (text: string) => {
      const trimmed = text.trim()
      if (!trimmed || isTyping) return

      // 1. Optimistically render the user bubble
      const userMsg: Message = {
        id: Date.now().toString(),
        role: 'user',
        content: trimmed,
        timestamp: nowLabel(),
      }
      setMessages((prev) => [...prev, userMsg])
      setIsTyping(true)

      const controller = new AbortController()
      request.current = controller
      stopped.current = false
      // The server reports every step and keeps its own time limit, so a long
      // silence means that the connection is gone.
      let silence: ReturnType<typeof setTimeout> | undefined
      const heard = () => {
        clearTimeout(silence)
        silence = setTimeout(() => controller.abort(), COACH_SILENCE_MS)
      }
      heard()

      // 2. Insert an empty streaming assistant bubble so the user sees
      //    immediate feedback while we wait for the first token.
      const aiMsgId = `ai-${Date.now()}`
      setMessages((prev) => [
        ...prev,
        {
          id: aiMsgId,
          role: 'assistant',
          content: '',
          timestamp: nowLabel(),
          isStreaming: true,
        },
      ])

      let answered = false
      try {
        const response = await fetch('/api/ai/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: trimmed,
            conversationId: conversationId || undefined,
          }),
          signal: controller.signal,
        })
        answered = true

        if (!response.ok || !response.body) {
          throw new RequestFailedError(
            response.status === 401
              ? t.errors.UNAUTHORIZED
              : response.status === 400 && trimmed.length > COACH_MESSAGE_MAX_LENGTH
                ? t.coachSafety.tooLong(trimmed.length, COACH_MESSAGE_MAX_LENGTH)
                : t.aiChat.streamError,
            response.status !== 401 && response.status !== 400
          )
        }

        // 3. Read the SSE stream. Each "block" is terminated with \n\n.
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        let finished = false
        const handle = (event: AgentSSEEvent | null) => {
          if (!event) return
          if (event.type === 'done' || event.type === 'error') finished = true
          applyEvent(event, aiMsgId, trimmed, setMessages, t, onAssistantDone)
        }

        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          heard()

          buffer += decoder.decode(value, { stream: true })
          const blocks = buffer.split('\n\n')
          // Last item may be a partial block — keep it for the next read.
          buffer = blocks.pop() ?? ''

          for (const block of blocks) handle(parseSSEBlock(block))
        }

        // Flush any trailing block that wasn't terminated by "\n\n" (e.g. the
        // final `done`/`error` event on chunk boundaries) so we never drop it.
        const tail = buffer.trim()
        if (tail) handle(parseSSEBlock(tail))
        if (!finished) finishEarly(aiMsgId, trimmed, t.aiChat.interrupted, setMessages)
      } catch (error) {
        if (error instanceof RequestFailedError) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === aiMsgId
                ? {
                    ...m,
                    content: error.message,
                    retry: error.canRetry ? trimmed : undefined,
                    isStreaming: false,
                  }
                : m
            )
          )
        } else {
          // The connection failed (offline, dropped mid-answer): keep what
          // arrived and say it was cut off, rather than showing the browser's
          // raw "network error" in place of the answer.
          const reason = stopped.current
            ? t.aiChat.stopped
            : controller.signal.aborted
              ? t.aiChat.timeout
              : answered
                ? t.aiChat.interrupted
                : t.aiChat.noConnection
          finishEarly(aiMsgId, trimmed, reason, setMessages)
        }
        if (!stopped.current) console.error('[useChatStream] error:', error)
      } finally {
        clearTimeout(silence)
        request.current = null
        setIsTyping(false)
      }
    },
    [conversationId, isTyping, setMessages, onAssistantDone, t]
  )

  const retry = useCallback(
    async (failed: Message) => {
      if (!failed.retry || isTyping) return
      setMessages((prev) => {
        const at = prev.findIndex((m) => m.id === failed.id)
        // The question stands right above its answer; both are shown anew.
        return at < 1 ? prev : [...prev.slice(0, at - 1), ...prev.slice(at + 1)]
      })
      await sendMessage(failed.retry)
    },
    [isTyping, sendMessage, setMessages]
  )

  return { isTyping, sendMessage, stop, retry }
}
