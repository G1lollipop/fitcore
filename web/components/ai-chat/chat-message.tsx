'use client'

import { useState } from 'react'
import { ThumbsDown, ThumbsUp } from 'lucide-react'
import { DemoSignUp } from '@/components/demo/sign-up'
import { Button, buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { useT } from '@/lib/i18n/provider'
import { submitMessageFeedback } from '@/app/actions/chat'
import { CitationsList } from './citations-list'
import { MarkdownText } from './markdown-text'
import { withoutMarkers } from '@/lib/ai/cited-sources'
import { type Message } from './types'

interface ChatMessageProps {
  msg: Message
  /** Asks the question of a failed or stopped answer again. */
  onRetry?: (msg: Message) => void
}

/** One turn's half: the question on the panel, or the answer set as plain text. */
export function ChatMessage({ msg, onRetry }: ChatMessageProps) {
  const t = useT()

  if (msg.role === 'user') {
    return (
      <h3
        className={cn(
          // wrap-anywhere: an unbroken URL must not widen the page.
          'font-display mt-8 rounded-3xl bg-panel px-4 py-3 font-bold whitespace-pre-line wrap-anywhere first:mt-0',
          msg.content.length > 90 ? 'text-[17px] leading-snug' : 'text-xl leading-tight text-balance'
        )}
      >
        {msg.content}
      </h3>
    )
  }

  // New answers come without markers; ones saved earlier can hold some.
  const text = withoutMarkers(msg.content)

  return (
    <div>
      <div
        aria-live="polite"
        role="status"
        className="text-[15px] leading-relaxed wrap-anywhere text-foreground"
      >
        <MarkdownText text={text} />
        {msg.isStreaming &&
          (msg.content ? (
            <span aria-hidden className="mt-1 inline-block h-4 w-2 animate-pulse bg-foreground" />
          ) : (
            <span className="animate-pulse text-muted-foreground">
              {msg.step ? t.aiChat.step[msg.step] : t.aiChat.thinking}
            </span>
          ))}
        {msg.researchUnavailable && !msg.retry && (
          <p className="mt-2 text-[13px] text-muted-foreground">{t.aiChat.researchUnavailable}</p>
        )}
      </div>
      {msg.retry && onRetry && (
        <Button type="button" variant="outline" onClick={() => onRetry(msg)} className="mt-3 h-11 md:h-11">
          {t.common.tryAgain}
        </Button>
      )}
      {msg.demoOver && (
        <DemoSignUp className={cn(buttonVariants({ variant: 'outline' }), 'mt-3 h-11 md:h-11')} />
      )}
      <CitationsList citations={msg.citations ?? []} />
      {!msg.emergency && (
        <div className="mt-1 flex min-h-11 items-center gap-2 text-[13px] text-muted-foreground">
          {msg.mode && !msg.logAdded && (
            <span>{t.aiChat.modeLabel[msg.mode]}</span>
          )}
          {msg.timestamp && <span>{msg.timestamp}</span>}
          <FeedbackButtons msg={msg} />
        </div>
      )}
    </div>
  )
}

/**
 * The thumbs given since the page was loaded, by message id. Closing the coach unmounts its
 * answers, and opening it again does not read them again. They are not written into the
 * messages, because a change there scrolls the conversation to its end.
 */
const given = new Map<string, 1 | -1 | null>()

function FeedbackButtons({ msg }: { msg: Message }) {
  const t = useT()
  const [rating, setRating] = useState<1 | -1 | null>(
    () => given.get(msg.serverMessageId ?? '') ?? msg.rating ?? null
  )
  const [pending, setPending] = useState(false)

  if (!msg.serverMessageId || msg.isStreaming) return null

  const id = msg.serverMessageId
  const show = (value: 1 | -1 | null) => {
    given.set(id, value)
    setRating(value)
  }
  const send = async (value: 1 | -1) => {
    if (pending || rating === value) return
    setPending(true)
    const previous = rating
    show(value)
    const res = await submitMessageFeedback({
      messageId: id,
      rating: value,
      citations: msg.citations ?? [],
    }).catch(() => null)
    if (!res?.success) show(previous)
    setPending(false)
  }

  return (
    <div className="ml-auto flex items-center" aria-live="polite">
      {rating !== null && (
        <span className="mr-1">
          {t.aiChat.feedback.thanks}
        </span>
      )}
      <button
        type="button"
        onClick={() => send(1)}
        disabled={pending}
        aria-pressed={rating === 1}
        aria-label={t.aiChat.feedback.helpful}
        title={t.aiChat.feedback.helpful}
        className={cn(
          'flex size-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50 md:size-10',
          rating === 1 && 'text-foreground'
        )}
      >
        <ThumbsUp size={16} fill={rating === 1 ? 'currentColor' : 'none'} aria-hidden />
      </button>
      <button
        type="button"
        onClick={() => send(-1)}
        disabled={pending}
        aria-pressed={rating === -1}
        aria-label={t.aiChat.feedback.notHelpful}
        title={t.aiChat.feedback.notHelpful}
        className={cn(
          'flex size-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50 md:size-10',
          rating === -1 && 'text-foreground'
        )}
      >
        <ThumbsDown size={16} fill={rating === -1 ? 'currentColor' : 'none'} aria-hidden />
      </button>
    </div>
  )
}
