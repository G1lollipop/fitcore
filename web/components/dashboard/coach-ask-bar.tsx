'use client'

import { ArrowRight } from 'lucide-react'
import { useCoach } from '@/components/ai-chat/coach-context'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'
import { CoachAvatar } from '@/components/ai-chat/coach-avatar'

interface CoachAskBarProps {
  className?: string
}

/**
 * Slim AI coach entry for the home tab. The coach is the *secondary* surface
 * (logging is the protagonist), so this is a single tappable row that opens the
 * coach rather than a full input card. The coach widget owns the actual
 * conversation UI.
 */
export function CoachAskBar({ className }: CoachAskBarProps) {
  const t = useT()
  const coach = useCoach()

  return (
    <button
      type="button"
      onClick={() => coach.open()}
      className={cn(
        // Secondary to the Quick Log bar: the same card, slimmer and untinted,
        // so it does not compete with logging for attention.
        'glass group flex min-h-12 w-full items-center gap-3 rounded-2xl px-3.5 py-2 text-left text-foreground',
        'transition-colors hover:border-primary/40',
        className
      )}
    >
      <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary">
        <CoachAvatar size={20} />
      </div>

      <span className="min-w-0 flex-1 truncate text-sm font-medium">{t.aiChat.home.title}</span>
      <ArrowRight
        size={14}
        className="shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
      />
    </button>
  )
}
