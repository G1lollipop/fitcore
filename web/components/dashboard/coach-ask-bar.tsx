'use client'

import { ArrowRight } from 'lucide-react'
import { useCoach } from '@/components/ai-chat/coach-context'
import { KNOWLEDGE_TOPICS } from '@/components/knowledge/starters'
import { useT } from '@/lib/i18n/provider'

interface CoachAskBarProps {
  className?: string
}

const STARTERS = KNOWLEDGE_TOPICS.slice(0, 2).map((topic) => topic.questions[0])

/** Ways into the coach from Today on wider screens; phones have the Coach tab. */
export function CoachAskBar({ className }: CoachAskBarProps) {
  const t = useT()
  const coach = useCoach()

  return (
    <section className={className}>
      <button
        type="button"
        onClick={() => coach.open()}
        className="flex min-h-11 w-full items-center justify-between text-left text-lg font-extrabold underline-offset-4 hover:underline"
      >
        {t.aiChat.home.title}
        <ArrowRight size={18} aria-hidden />
      </button>
      {STARTERS.map((question) => (
        <button
          key={question}
          type="button"
          onClick={() => coach.open(question)}
          className="block min-h-11 w-full border-t border-border py-2.5 text-left text-[15px] text-muted-foreground transition-colors hover:text-foreground"
        >
          {question}
        </button>
      ))}
    </section>
  )
}
