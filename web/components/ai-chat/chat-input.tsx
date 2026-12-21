'use client'

import { ArrowUp, Loader2 } from 'lucide-react'
import { useT } from '@/lib/i18n/provider'

interface ChatInputProps {
  input: string
  setInput: (v: string) => void
  onSend: (text: string) => void
  isTyping: boolean
  placeholder: string
}

/** The box to ask in, always at the bottom of the panel. */
export function ChatInput({ input, setInput, onSend, isTyping, placeholder }: ChatInputProps) {
  const t = useT()

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      onSend(input)
    }
  }

  return (
    <div className="shrink-0 px-4 pt-2 pb-3 md:pb-[calc(1rem+env(safe-area-inset-bottom))]">
      <div className="flex h-14 items-center rounded-2xl border-2 border-foreground bg-card pr-1.5 focus-within:ring-[3px] focus-within:ring-ring/25">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          aria-label={placeholder}
          placeholder={placeholder}
          disabled={isTyping}
          className="h-full min-w-0 flex-1 bg-transparent pl-4 text-base text-ellipsis text-foreground outline-none placeholder:text-muted-foreground disabled:opacity-60"
        />
        <button
          type="button"
          onClick={() => onSend(input)}
          disabled={!input.trim() || isTyping}
          className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-colors hover:bg-primary/85 disabled:bg-secondary disabled:text-muted-foreground"
          aria-label={t.aiChat.send}
        >
          {isTyping ? <Loader2 size={18} className="animate-spin" /> : <ArrowUp size={20} strokeWidth={2.5} />}
        </button>
      </div>
    </div>
  )
}
