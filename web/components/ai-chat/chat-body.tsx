'use client'

import { ArrowRight } from 'lucide-react'
import { useRef, type RefObject } from 'react'
import { LoadFailed } from '@/components/ui/load-failed'
import { useT } from '@/lib/i18n/provider'
import { ChatInput } from './chat-input'
import { ChatMessage } from './chat-message'
import { useKeepPlace } from './hooks/use-keep-place'
import { cn } from '@/lib/utils'
import type { Message } from './types'

interface ChatBodyProps {
  messages: Message[]
  /** Given when the earlier messages could not be read. */
  onRetryHistory?: () => void
  isTyping: boolean
  input: string
  setInput: (v: string) => void
  onSend: (text: string) => void
  onStop: () => void
  onRetry: (msg: Message) => void
  bottomRef: RefObject<HTMLDivElement | null>
}

export function ChatBody({
  messages,
  onRetryHistory,
  isTyping,
  input,
  setInput,
  onSend,
  onStop,
  onRetry,
  bottomRef,
}: ChatBodyProps) {
  const t = useT()
  const showWaiting = isTyping && !messages.some((m) => m.isStreaming)
  const listRef = useRef<HTMLDivElement>(null)
  useKeepPlace(listRef)
  const hasQuestion = messages.some((m) => m.role === 'user')

  return (
    <>
      <div
        ref={listRef}
        // Lines stay readable where the coach is as wide as the window.
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-smooth px-[max(1.25rem,calc(50%-21rem))] py-5 [overflow-anchor:none]"
      >
        {onRetryHistory && (
          // Reading them again would replace an answer that is being written.
          <LoadFailed
            message={t.aiChat.loadFailed}
            onRetry={onRetryHistory}
            disabled={isTyping}
            className="mb-5"
          />
        )}
        <div data-messages className="space-y-4">
          {messages.map((msg, i) => (
            <ChatMessage
              key={msg.id}
              msg={msg}
              onRetry={!isTyping && i === messages.length - 1 ? onRetry : undefined}
            />
          ))}

          {showWaiting && (
            <p role="status" className="animate-pulse text-[15px] text-muted-foreground">
              {t.aiChat.thinking}
            </p>
          )}
        </div>

        {!isTyping && !hasQuestion && !onRetryHistory && (
          <div className={cn('[&>ul]:space-y-1.5 [&>ul]:border-0', messages.length > 0 && 'mt-6')}>
            {messages.length === 0 && (
              <h2 className="font-display mb-5 text-[1.9rem] leading-[1.08] font-bold text-balance">
                {t.aiChat.welcome}
              </h2>
            )}
            <ul className="border-b border-border">
              {t.aiChat.suggested.map((question) => (
                <li key={question}>
                  <button
                    type="button"
                    onClick={() => onSend(question)}
                    className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl bg-secondary px-4 py-2.5 text-left text-[15px] leading-snug font-medium transition-colors hover:bg-accent"
                  >
                    {question}
                    <ArrowRight size={16} className="shrink-0 text-muted-foreground" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      <ChatInput
        input={input}
        setInput={setInput}
        onSend={onSend}
        onStop={onStop}
        isTyping={isTyping}
        placeholder={hasQuestion ? t.aiChat.followUpPlaceholder : t.aiChat.inputPlaceholder}
      />
    </>
  )
}
