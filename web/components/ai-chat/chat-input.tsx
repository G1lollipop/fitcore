'use client'

import { useEffect, useId, useRef } from 'react'
import { ArrowUp, Square } from 'lucide-react'
import { COACH_MESSAGE_MAX_LENGTH } from '@/lib/ai/coach-limits'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'
import { isComposing } from '@/lib/utils/composing'

interface ChatInputProps {
  input: string
  setInput: (v: string) => void
  onSend: (text: string) => void
  onStop: () => void
  isTyping: boolean
  placeholder: string
}

/** The box to ask in, always at the bottom of the panel. */
export function ChatInput({ input, setInput, onSend, onStop, isTyping, placeholder }: ChatInputProps) {
  const t = useT()
  const noteId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  // Ready to type in when the coach opens. Only with a mouse, since a touch screen would
  // bring up its keyboard, and never away from something that is being typed.
  useEffect(() => {
    if (
      window.matchMedia?.('(hover: hover) and (pointer: fine)').matches &&
      !document.activeElement?.matches('input, textarea, select, [contenteditable]')
    ) {
      inputRef.current?.focus({ preventScroll: true })
    }
  }, [])
  const length = input.trim().length
  const tooLong = length > COACH_MESSAGE_MAX_LENGTH

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !isComposing(e)) {
      e.preventDefault()
      if (!tooLong) onSend(input)
    }
  }

  return (
    <div className="shrink-0 px-[max(1rem,calc(50%-21rem))] pt-2 pb-3 md:pb-[calc(1rem+env(safe-area-inset-bottom))]">
      <div className="flex h-14 items-center rounded-2xl border-[1.5px] border-input bg-card pr-1.5 focus-within:ring-[3px] focus-within:ring-ring/60">
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          aria-label={placeholder}
          aria-describedby={noteId}
          aria-invalid={tooLong}
          placeholder={placeholder}
          disabled={isTyping}
          className="h-full min-w-0 flex-1 bg-transparent pl-4 text-base text-ellipsis text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-60"
        />
        <button
          type="button"
          onClick={(e) => {
            if (!isTyping) onSend(input)
            // The second click of a double-click on Send must not stop the answer.
            else if (e.detail < 2) onStop()
          }}
          disabled={!isTyping && (!length || tooLong)}
          className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-primary md:size-10 text-primary-foreground transition-colors hover:bg-primary/85 disabled:bg-secondary disabled:text-muted-foreground"
          aria-label={isTyping ? t.aiChat.stop : t.aiChat.send}
        >
          {isTyping ? <Square size={16} fill="currentColor" /> : <ArrowUp size={20} strokeWidth={2.5} />}
        </button>
      </div>
      <p
        id={noteId}
        aria-live="polite"
        className={cn(
          'mt-1.5 text-center text-[13px] leading-snug',
          tooLong ? 'text-destructive' : 'text-muted-foreground'
        )}
      >
        {tooLong
          ? t.coachSafety.tooLong(length, COACH_MESSAGE_MAX_LENGTH)
          : t.coachSafety.notMedicalAdvice}
      </p>
    </div>
  )
}
