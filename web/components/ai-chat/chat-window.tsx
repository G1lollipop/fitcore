'use client'

import { motion } from 'framer-motion'
import { ChevronDown, Loader2, Trash2, X, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, type ReactNode, type RefObject } from 'react'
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

type PanelVariant = 'phone' | 'desktop'

const PANEL_EASE = [0.22, 1, 0.36, 1] as const

const PANEL_CONFIG: Record<
  PanelVariant,
  {
    closeIcon: LucideIcon
    closeLabel: 'closeChat' | 'close'
    iconSize: 16 | 18
    wrapControls: boolean
    bodyClassName: string
  }
> = {
  phone: {
    closeIcon: ChevronDown,
    closeLabel: 'closeChat',
    iconSize: 18,
    wrapControls: false,
    bodyClassName: 'flex min-h-0 flex-1 flex-col',
  },
  desktop: {
    closeIcon: X,
    closeLabel: 'close',
    iconSize: 16,
    wrapControls: true,
    bodyClassName: 'relative flex min-h-0 flex-1 flex-col',
  },
}

export function ChatWindow(props: ChatWindowProps) {
  // Both layouts are mounted and CSS hides one of them, so each needs its own
  // scroll target. Scrolling the hidden one does nothing.
  const mobileBottomRef = useRef<HTMLDivElement>(null)
  const desktopBottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    mobileBottomRef.current?.scrollIntoView({ behavior: 'smooth' })
    desktopBottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [props.messages, props.isTyping])

  // Escape closes the coach, as it does every other sheet and dialog.
  const { onClose } = props
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return (
    <>
      <PhoneFrame>
        <CoachPanelContent {...props} variant="phone" bottomRef={mobileBottomRef} />
      </PhoneFrame>
      <DesktopFrame>
        <CoachPanelContent {...props} variant="desktop" bottomRef={desktopBottomRef} />
      </DesktopFrame>
    </>
  )
}

function PhoneFrame({ children }: { children: ReactNode }) {
  return (
    <motion.div
      key="ai-chat-mobile"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      // Stops above the tab bar, where Coach is the current tab.
      className="flex fixed inset-x-0 top-0 bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] z-50 flex-col bg-background pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] md:hidden"
    >
      {children}
    </motion.div>
  )
}

function DesktopFrame({ children }: { children: ReactNode }) {
  const t = useT()
  return (
    <motion.aside
      key="ai-chat-desktop"
      role="complementary"
      aria-label={t.aiChat.coach}
      initial={{ x: '100%', opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{ x: '100%', opacity: 0 }}
      transition={{ duration: 0.3, ease: PANEL_EASE }}
      className={cn(
        'fixed inset-y-0 right-0 z-50 hidden w-full max-w-[420px] flex-col',
        'border-l border-border bg-background pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)]',
        'md:flex'
      )}
    >
      {children}
    </motion.aside>
  )
}

interface CoachPanelContentProps extends ChatWindowProps {
  variant: PanelVariant
  bottomRef: RefObject<HTMLDivElement | null>
}

function CoachPanelContent({
  variant,
  conversationId,
  sessionOptions,
  isLoadingHistory,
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
  bottomRef,
}: CoachPanelContentProps) {
  const t = useT()
  const config = PANEL_CONFIG[variant]
  const CloseIcon = config.closeIcon
  const controls = (
    <>
      <IconButton
        onClick={onClearHistory}
        ariaLabel={t.aiChat.clearSession}
        tone="destructive"
      >
        <Trash2 size={config.iconSize} />
      </IconButton>
      <IconButton onClick={onClose} ariaLabel={t.aiChat[config.closeLabel]}>
        <CloseIcon size={config.iconSize} />
      </IconButton>
    </>
  )

  return (
    <>
      <ChatHeader
        conversationId={conversationId}
        sessionOptions={sessionOptions}
        isTyping={isTyping}
        onSwitchConversation={onSwitchConversation}
        onStartNewChat={onStartNewChat}
        rightControls={
          config.wrapControls ? <div className="flex items-center">{controls}</div> : controls
        }
      />
      <div className={config.bodyClassName}>
        {isLoadingHistory ? (
          <Spinner />
        ) : (
          <ChatBody
            messages={messages}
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
    </>
  )
}

interface IconButtonProps {
  onClick: () => void
  ariaLabel: string
  tone?: 'default' | 'destructive'
  children: React.ReactNode
}

function IconButton({ onClick, ariaLabel, tone = 'default', children }: IconButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel}
      className={cn(
        'flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors max-[359px]:size-10 md:size-10',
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
