'use client'

import type { ReactNode } from 'react'
import { ChevronDown, MessageSquarePlus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CoachAvatar } from './coach-avatar'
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
    <div className="flex shrink-0 items-center gap-2.5 border-b border-border bg-card py-2.5 pl-4 pr-2">
      <div className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-primary/12 text-primary">
        <CoachAvatar size={24} />
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-sm font-semibold text-foreground leading-none">{t.aiChat.coach}</p>

        <div className="flex items-center gap-1.5 min-w-0">
          {conversationId ? (
            <div className="relative min-w-0 flex-1 max-w-[220px]">
              <select
                value={conversationId}
                onChange={(e) => onSwitchConversation(e.target.value)}
                disabled={isTyping}
                className={cn(
                  'w-full appearance-none truncate text-xs font-medium text-muted-foreground',
                  'h-9 border border-border bg-secondary/50 rounded-lg pl-2.5 pr-7 md:h-7',
                  'hover:border-primary/30 hover:bg-secondary transition-colors',
                  'focus:border-primary/40 focus:outline-none focus:ring-2 focus:ring-primary/15',
                  'disabled:opacity-50'
                )}
                aria-label={t.aiChat.switchSession}
              >
                {sessionOptions.map((c) => (
                  <option key={c.conversationId} value={c.conversationId}>
                    {sessionSelectLabel(c, conversationId, t)}
                  </option>
                ))}
              </select>
              <ChevronDown
                size={12}
                className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground/60"
                aria-hidden
              />
            </div>
          ) : (
            <span className="text-xs text-muted-foreground">{t.aiChat.loading}</span>
          )}

          <button
            type="button"
            onClick={onStartNewChat}
            disabled={isTyping}
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary md:size-8 hover:text-foreground disabled:opacity-50"
            aria-label={t.aiChat.newSession}
          >
            <MessageSquarePlus size={17} />
          </button>
        </div>
      </div>

      {rightControls}
    </div>
  )
}
