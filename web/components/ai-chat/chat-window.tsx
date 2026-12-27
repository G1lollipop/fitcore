'use client'

import { motion } from 'framer-motion'
import { ChevronDown, Loader2, Trash2, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/provider'
import type { ChatConversationSummary } from '@/app/actions/chat'
import { ChatBody } from './chat-body'
import { ChatHeader } from './chat-header'
import type { Message } from './types'

interface ChatWindowProps {
  conversationId: string
  sessionOptions: ChatConversationSummary[]
  isLoadingHistory: boolean
  /** What the conversation holds could not be read. */
  historyFailed?: boolean
  onRetryHistory?: () => void
  messages: Message[]
  isTyping: boolean
  input: string
  setInput: (v: string) => void
  onClose: () => void
  onSwitchConversation: (cid: string) => void
  onStartNewChat: () => void
  onClearHistory: () => void
  onSend: (text: string) => void
  onStop: () => void
  onRetry: (msg: Message) => void
}

/**
 * The coach. One panel at every size, so that what is typed, the focus and the place in the
 * conversation stay when the window changes. From 73rem it stands beside the page, which
 * makes room for it (`beside-coach` in globals.css). In a smaller window it takes the page's
 * place between the bars, and all of a window that is too low for them.
 */
export function ChatWindow({
  conversationId,
  sessionOptions,
  isLoadingHistory,
  historyFailed,
  onRetryHistory,
  messages,
  isTyping,
  input,
  setInput,
  onClose,
  onSwitchConversation,
  onStartNewChat,
  onClearHistory,
  onSend,
  onStop,
  onRetry,
}: ChatWindowProps) {
  const t = useT()
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, isTyping])

  // Closing gives the focus back to what opened the coach.
  const panelRef = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const panel = panelRef.current
    const opener = document.activeElement
    return () => {
      if (panel?.contains(document.activeElement) && opener instanceof HTMLElement) {
        opener.focus({ preventScroll: true })
      }
    }
  }, [])

  // Escape closes the coach, as it does every other sheet and dialog.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <motion.aside
      ref={panelRef}
      aria-label={t.aiChat.coach}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      className={cn(
        'fixed inset-x-0 z-40 flex flex-col bg-background',
        // Out of reach of the keyboard and of screen readers while a workout covers it.
        'under-workout:invisible',
        'top-0 pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]',
        // Above the tab bar on phones, where Coach is the current tab, and under the top bar from md.
        'bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] md:bottom-0',
        'md:top-[calc(4rem+env(safe-area-inset-top))] md:pt-0 md:low-window:top-0 md:low-window:pt-[env(safe-area-inset-top)]',
        'min-[73rem]:top-0! min-[73rem]:left-auto min-[73rem]:w-(--coach-w) min-[73rem]:border-l min-[73rem]:border-border min-[73rem]:pt-[env(safe-area-inset-top)]! min-[73rem]:pl-0'
      )}
    >
      <ChatHeader
        conversationId={conversationId}
        sessionOptions={sessionOptions}
        isTyping={isTyping}
        onSwitchConversation={onSwitchConversation}
        onStartNewChat={onStartNewChat}
        rightControls={
          <>
            <IconButton
              onClick={onClearHistory}
              // The answer being written would be saved after the clear.
              disabled={isTyping}
              ariaLabel={t.aiChat.clearSession}
              tone="destructive"
            >
              <Trash2 size={18} />
            </IconButton>
            <IconButton onClick={onClose} ariaLabel={t.aiChat.closeChat}>
              <ChevronDown size={18} className="md:hidden" />
              <X size={18} className="max-md:hidden" />
            </IconButton>
          </>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col">
        {isLoadingHistory ? (
          <Spinner />
        ) : (
          <ChatBody
            messages={messages}
            onRetryHistory={historyFailed ? onRetryHistory : undefined}
            isTyping={isTyping}
            input={input}
            setInput={setInput}
            onSend={onSend}
            onStop={onStop}
            onRetry={onRetry}
            bottomRef={bottomRef}
          />
        )}
      </div>
    </motion.aside>
  )
}

interface IconButtonProps {
  onClick: () => void
  disabled?: boolean
  ariaLabel: string
  tone?: 'default' | 'destructive'
  children: React.ReactNode
}

function IconButton({ onClick, disabled, ariaLabel, tone = 'default', children }: IconButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      className={cn(
        'flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors disabled:opacity-50 max-[359px]:size-10 md:size-10',
        tone === 'destructive' ? 'hover:text-destructive' : 'hover:text-foreground'
      )}
    >
      {children}
    </button>
  )
}

function Spinner() {
  return (
    <div className="flex flex-1 items-center justify-center">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 size={18} className="animate-spin" />
        <span>Loading...</span>
      </div>
    </div>
  )
}
