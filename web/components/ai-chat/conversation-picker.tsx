'use client'

import { useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/provider'
import type { ChatConversationSummary } from '@/app/actions/chat'
import { conversationTimeLabel } from './utils'

interface ConversationPickerProps {
  conversationId: string
  conversations: ChatConversationSummary[]
  disabled: boolean
  onSwitch: (cid: string) => void
}

/**
 * The current conversation's title in the coach header; tapping it lists the
 * others. The header cuts a long title to one line, the list shows it whole.
 */
export function ConversationPicker({
  conversationId,
  conversations,
  disabled,
  onSwitch,
}: ConversationPickerProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const current = conversations.find((c) => c.conversationId === conversationId)
  const currentTitle = current?.title ?? t.aiChat.untitled

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        disabled={disabled}
        aria-label={t.aiChat.switchSession(currentTitle)}
        title={currentTitle}
        className="ml-3 flex h-11 min-w-0 flex-1 items-center gap-1 rounded-lg text-left text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50 max-[359px]:ml-0"
      >
        <span dir="auto" className="min-w-0 truncate">
          {currentTitle}
        </span>
        <ChevronDown size={14} className="shrink-0" aria-hidden />
      </SheetTrigger>
      <SheetContent side="right" className="w-full bg-background p-0 sm:max-w-[420px]">
        <SheetHeader className="px-5 pt-[calc(1rem+env(safe-area-inset-top))] pb-4">
          <SheetTitle className="font-display text-2xl leading-tight font-bold">
            {t.aiChat.conversations}
          </SheetTitle>
          <SheetDescription className="sr-only">{t.aiChat.conversationsHint}</SheetDescription>
        </SheetHeader>
        <SheetBody className="pb-[env(safe-area-inset-bottom)]">
          <ul className="space-y-1 px-2">
            {conversations.map((c) => {
              const isCurrent = c.conversationId === conversationId
              return (
                <li key={c.conversationId}>
                  <button
                    type="button"
                    aria-current={isCurrent || undefined}
                    onClick={() => {
                      setOpen(false)
                      if (!isCurrent) onSwitch(c.conversationId)
                    }}
                    className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition-colors hover:bg-secondary aria-current:bg-secondary focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset"
                  >
                    <span className="min-w-0 flex-1">
                      <span
                        dir="auto"
                        className={cn('block text-base break-words', isCurrent && 'font-bold')}
                      >
                        {c.title ?? t.aiChat.untitled}
                      </span>{' '}
                      <span className="mt-0.5 block text-sm text-muted-foreground">
                        {conversationTimeLabel(c.lastAt, t.common.locale)}
                      </span>
                    </span>
                    {isCurrent && <Check size={18} className="shrink-0" aria-hidden />}
                  </button>
                </li>
              )
            })}
          </ul>
        </SheetBody>
      </SheetContent>
    </Sheet>
  )
}
