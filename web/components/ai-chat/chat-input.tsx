'use client'

import { Loader2, Send } from 'lucide-react'
import { useT } from '@/lib/i18n/provider'

interface ChatInputProps {
  input: string
  setInput: (v: string) => void
  onSend: (text: string) => void
  isTyping: boolean
}

/**
 * Suggestion chips, text input, and send button.
 */
export function ChatInput({ input, setInput, onSend, isTyping }: ChatInputProps) {
  const t = useT()

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      onSend(input)
    }
  }

  return (
    <>
      <div className="flex shrink-0 gap-1.5 overflow-x-auto border-t border-border bg-card px-4 pt-2.5 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {t.aiChat.suggested.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => onSend(s)}
            disabled={isTyping}
            className="h-9 shrink-0 rounded-full bg-secondary/70 px-3 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground disabled:opacity-50"
          >
            {s}
          </button>
        ))}
      </div>

      <div className="flex shrink-0 items-center gap-2 bg-card px-4 pt-1.5 pb-3 md:pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div className="relative flex-1">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t.aiChat.inputPlaceholder}
            disabled={isTyping}
            className="h-12 w-full text-ellipsis rounded-xl border border-border bg-background pl-4 pr-13 text-base text-foreground transition-[border-color,box-shadow] placeholder:text-muted-foreground focus:border-ring focus:outline-none focus:ring-[3px] focus:ring-ring/25 md:text-sm disabled:opacity-60"
          />
          <button
            type="button"
            onClick={() => onSend(input)}
            disabled={!input.trim() || isTyping}
            className="absolute right-1 top-1 flex size-10 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-secondary disabled:text-muted-foreground"
            aria-label={t.aiChat.send}
          >
            {isTyping ? <Loader2 size={17} className="animate-spin" /> : <Send size={17} />}
          </button>
        </div>
      </div>
    </>
  )
}
