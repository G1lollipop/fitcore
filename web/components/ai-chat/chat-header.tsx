'use client'

import type { ReactNode } from 'react'
import { ChevronDown, Plus } from 'lucide-react'
import { useT } from '@/lib/i18n/provider'
import type { ChatConversationSummary } from '@/app/actions/chat'
import { sessionSelectLabel } from './utils'

interface ChatHeaderProps {
  conversationId: string
  sessionOptions: ChatConversationSummary[]
  isTyping: boolean
  onSwitchConversation: (cid: string) => void
  onStartNewChat: () => void
  rightControls?: ReactNode
}

export function ChatHeader({
  conversationId,
  sessionOptions,
  isTyping,
  onSwitchConversation,
  onStartNewChat,
  rightControls,
}: ChatHeaderProps) {
  const t = useT()
  return (
    <div className="flex h-14 shrink-0 items-center border-b border-border pr-2 pl-5">
      <p className="font-display shrink-0 text-xl font-extrabold max-[359px]:sr-only">{t.aiChat.coach}</p>

      {conversationId ? (
        <div className="relative ml-3 min-w-0 flex-1 max-[359px]:ml-0">
          <select
            value={conversationId}
            onChange={(e) => onSwitchConversation(e.target.value)}
            disabled={isTyping}
            className="h-11 w-full cursor-pointer appearance-none truncate rounded-lg bg-transparent pr-5 text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
            aria-label={t.aiChat.switchSession}
          >
            {sessionOptions.map((c) => (
              <option key={c.conversationId} value={c.conversationId}>
                {sessionSelectLabel(c, conversationId, t)}
              </option>
            ))}
          </select>
          <ChevronDown
            size={14}
            className="pointer-events-none absolute top-1/2 right-0.5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
        </div>
      ) : (
        <span className="ml-3 min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {t.aiChat.loading}
        </span>
      )}

      <button
        type="button"
        onClick={onStartNewChat}
        disabled={isTyping}
        className="flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50 md:size-10"
        aria-label={t.aiChat.newSession}
      >
        <Plus size={20} aria-hidden />
      </button>
      {rightControls}
    </div>
  )
}
