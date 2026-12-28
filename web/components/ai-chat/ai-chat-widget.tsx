'use client'

import { AnimatePresence } from 'framer-motion'
import { useEffect, useState } from 'react'
import { ChatWindow } from './chat-window'
import { useChatStream } from './hooks/use-chat-stream'
import { useConversations } from './hooks/use-conversations'
import { useCoach } from './coach-context'

interface AIChatWidgetProps {
  userId: string
}

/**
 * Top-level AI chat widget. Owns only the *open / closed* window state and
 * the live input value, then delegates the rest:
 *
 *   • Conversation list, history, switch / new / clear  → `useConversations`
 *   • SSE streaming + sendMessage                       → `useChatStream`
 *   • Open/close state (sharable across the app)         → `useCoach`
 *   • Right-docked desktop / full-sheet mobile panel    → `<ChatWindow>`
 *
 * Opening is driven by `CoachProvider` (the home coach bar), and the
 * panel auto-sends any prompt queued by the surface that opened it. The
 * conversation is loaded on the first open, not with the page.
 */
export function AIChatWidget({ userId }: AIChatWidgetProps) {
  // Open/closed state lives in CoachProvider so the home coach bar can open the
  // coach (and queue a prompt).
  const { isOpen, close, prompts, consumePrompt } = useCoach()
  const [input, setInput] = useState('')

  const conv = useConversations(userId, isOpen)
  const { isTyping, sendMessage, stop, retry } = useChatStream({
    conversationId: conv.conversationId,
    setMessages: conv.setMessages,
    onAssistantDone: conv.refreshSummaries,
  })

  /** Wire the input box, chips and slash commands through one entry point. */
  const handleSend = (text: string) => {
    if (!text.trim() || isTyping) return
    void sendMessage(text)
    setInput('')
  }

  // When opened with a queued prompt (e.g. from a home chip), auto-send it once.
  // The first open waits for the history, which would otherwise replace the
  // question and its answer when it arrives. A prompt that comes while an answer
  // is written waits for its end. It is still sent if the coach was closed
  // during that wait.
  const { isLoadingHistory } = conv
  useEffect(() => {
    if (isLoadingHistory || isTyping) return
    const prompt = consumePrompt()
    if (prompt) {
      void sendMessage(prompt)
    }
    // Only run on these transitions; sendMessage identity is stable enough here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prompts, isLoadingHistory, isTyping])

  return (
    <AnimatePresence>
      {isOpen && (
        <ChatWindow
          conversationId={conv.conversationId}
          sessionOptions={conv.sessionOptions}
          isLoadingHistory={conv.isLoadingHistory}
          historyFailed={conv.historyFailed}
          onRetryHistory={conv.retryHistory}
          messages={conv.messages}
          isTyping={isTyping}
          input={input}
          setInput={setInput}
          onClose={close}
          onSwitchConversation={conv.switchConversation}
          onStartNewChat={conv.startNewChat}
          onClearHistory={conv.clearHistory}
          onSend={handleSend}
          onStop={stop}
          onRetry={(msg) => void retry(msg)}
        />
      )}
    </AnimatePresence>
  )
}
