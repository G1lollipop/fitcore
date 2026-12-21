'use client'

import { useState } from 'react'
import { ThumbsDown, ThumbsUp } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CoachAvatar } from './coach-avatar'
import { useT } from '@/lib/i18n/provider'
import { submitMessageFeedback } from '@/app/actions/chat'
import { CitationsList } from './citations-list'
import { MarkdownText } from './markdown-text'
import { type Message } from './types'

interface ChatMessageProps {
  msg: Message
}

export function ChatMessage({ msg }: ChatMessageProps) {
  const isUser = msg.role === 'user'

  return (
    <div className={cn('flex gap-3', isUser ? 'flex-row-reverse' : 'flex-row')}>
      {!isUser && (
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
          <CoachAvatar size={20} />
        </div>
      )}

      <div className={cn('flex min-w-0 flex-col gap-1.5', isUser ? 'items-end' : 'items-start')}>
        <div
          className={cn(
            // wrap-anywhere: an unbroken URL or code token must not widen the bubble.
            'max-w-[min(100%,20rem)] px-4 py-2.5 text-sm leading-relaxed wrap-anywhere',
            isUser && 'whitespace-pre-line',
            'rounded-2xl',
            isUser
              ? 'bg-primary text-primary-foreground rounded-tr-md'
              : 'bg-card text-foreground border border-border/70 rounded-tl-md'
          )}
          aria-live={!isUser ? 'polite' : undefined}
          role={!isUser ? 'status' : undefined}
        >
          {isUser ? msg.content : <MarkdownText text={msg.content} />}
          {msg.isStreaming && (
            <span
              aria-hidden="true"
              className={cn(
                'inline-block w-0.5 h-4 ml-0.5 align-middle animate-pulse',
                isUser ? 'bg-primary-foreground/70' : 'bg-foreground/60'
              )}
            />
          )}
        </div>

        {isUser ? (
          <span className="text-[11px] text-muted-foreground px-1">{msg.timestamp}</span>
        ) : (
          <AssistantMeta msg={msg} />
        )}
      </div>
    </div>
  )
}

function AssistantMeta({ msg }: { msg: Message }) {
  const t = useT()
  const hasMeta = Boolean(msg.mode || msg.timestamp)
  return (
    <>
      {hasMeta && (
        <div className="flex flex-wrap items-center gap-1.5 px-1 max-w-full">
          {msg.mode && (
            <span
              className="text-[11px] rounded-full border border-primary/20 bg-primary/[0.08] px-2 py-0.5 text-primary font-medium shrink-0"
              title={msg.toolsUsed?.length ? t.aiChat.tools(msg.toolsUsed.join(', ')) : undefined}
            >
              {t.aiChat.modeLabel[msg.mode]}
            </span>
          )}
          {msg.timestamp && (
            <span className="text-[11px] text-muted-foreground">{msg.timestamp}</span>
          )}
        </div>
      )}
      <CitationsList citations={msg.citations ?? []} />
      <FeedbackButtons msg={msg} />
    </>
  )
}

function FeedbackButtons({ msg }: { msg: Message }) {
  const t = useT()
  const [rating, setRating] = useState<1 | -1 | null>(null)
  const [pending, setPending] = useState(false)

  if (!msg.serverMessageId || msg.isStreaming) return null

  const send = async (value: 1 | -1) => {
    if (pending || rating === value) return
    setPending(true)
    const previous = rating
    setRating(value)
    const res = await submitMessageFeedback({
      messageId: msg.serverMessageId!,
      rating: value,
      citations: msg.citations ?? [],
    })
    if (!res.success) setRating(previous)
    setPending(false)
  }

  return (
    <div className="flex items-center gap-0.5 px-1" aria-live="polite">
      <button
        type="button"
        onClick={() => send(1)}
        disabled={pending}
        aria-pressed={rating === 1}
        aria-label={t.aiChat.feedback.helpful}
        title={t.aiChat.feedback.helpful}
        className={cn(
          'flex size-9 items-center justify-center rounded-lg text-muted-foreground md:size-7 transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50',
          rating === 1 && 'bg-primary/10 text-primary'
        )}
      >
        <ThumbsUp size={14} />
      </button>
      <button
        type="button"
        onClick={() => send(-1)}
        disabled={pending}
        aria-pressed={rating === -1}
        aria-label={t.aiChat.feedback.notHelpful}
        title={t.aiChat.feedback.notHelpful}
        className={cn(
          'flex size-9 items-center justify-center rounded-lg text-muted-foreground md:size-7 transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50',
          rating === -1 && 'bg-destructive/10 text-destructive'
        )}
      >
        <ThumbsDown size={14} />
      </button>
      {rating !== null && (
        <span className="ml-1 text-[11px] text-muted-foreground">
          {t.aiChat.feedback.thanks}
        </span>
      )}
    </div>
  )
}
