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
}

type PanelVariant = 'phone' | 'desktop'

const PANEL_EASE = [0.22, 1, 0.36, 1] as const

const PANEL_CONFIG: Record<
  PanelVariant,
  {
    closeIcon: LucideIcon
    closeLabel: 'closeChat' | 'close'
    iconSize: 14 | 16
    wrapControls: boolean
    bodyClassName: string
  }
> = {
  phone: {
    closeIcon: ChevronDown,
    closeLabel: 'closeChat',
    iconSize: 16,
    wrapControls: false,
    bodyClassName: 'flex min-h-0 flex-1 flex-col rounded-b-2xl bg-background pb-14',
  },
  desktop: {
    closeIcon: X,
    closeLabel: 'close',
    iconSize: 14,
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
      initial={{ y: '100%' }}
      animate={{ y: 0 }}
      exit={{ y: '100%' }}
      transition={{ duration: 0.35, ease: PANEL_EASE }}
      className="flex fixed inset-0 z-50 flex-col bg-background/95 backdrop-blur-xl md:hidden"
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
        'border-l border-border/50 bg-background/80 backdrop-blur-2xl',
        'shadow-[-8px_0_40px_-8px_rgba(0,0,0,0.12)]',
        'md:flex'
      )}
    >
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-primary/[0.02] to-transparent" />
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
          config.wrapControls ? <div className="flex items-center gap-1">{controls}</div> : controls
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
        'flex h-8 w-8 items-center justify-center rounded-xl border border-border/60 bg-secondary/50 text-muted-foreground transition-all hover:border-primary/30 hover:bg-secondary hover:shadow-sm',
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
        <Loader2 size={18} className="animate-spin text-primary" />
        <span>Loading...</span>
      </div>
    </div>
  )
}
