'use client'

import type { ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { useT } from '@/lib/i18n/provider'
import type { ChatConversationSummary } from '@/app/actions/chat'
import { ConversationPicker } from './conversation-picker'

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
    <div className="flex h-14 shrink-0 items-center pr-[max(0.5rem,calc(50%-21.75rem))] pl-[max(1.25rem,calc(50%-21rem))]">
      <p className="font-display shrink-0 text-xl font-bold max-[359px]:sr-only">{t.aiChat.coach}</p>

      {conversationId ? (
        <ConversationPicker
          conversationId={conversationId}
          conversations={sessionOptions}
          disabled={isTyping}
          onSwitch={onSwitchConversation}
        />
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
