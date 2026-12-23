'use client'

import { Loader2 } from 'lucide-react'
import { useRef, useState, useTransition } from 'react'
import { generateWorkoutPlan } from '@/app/actions/generatePlan'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ActionError } from '@/lib/errors'
import { newId } from '@/lib/utils/new-id'
import { isUnanswered, settle } from '@/lib/utils/settle'
import { PlanStarts } from './plan-starts'
import { isRequestTooLong, RequestTooLong } from './plan-sheet-parts'

interface PlanGeneratorCardProps {
  /** Reads the plan again: one was made, or may have been when no answer came. */
  onGenerated: () => void
  /** Secondary affordance: open the manual plan editor. */
  onManual: () => void
  /** Start in the text field, when the user asked for this card. */
  autoFocus?: boolean
  /** The goal it opens with, when the user picked one: then Generate has the focus. */
  initialGoal?: string
  /** Offer goals to start from: always, or only where there is width for them. */
  starts?: 'always' | 'wide' | 'never'
}

/**
 * AI-first plan builder shown in the home plan section when there is no active
 * plan. The user describes their goal in one line and the coach produces a full
 * structured plan (`generateWorkoutPlan`), which also makes it the current
 * plan. The manual editor (`PlanEditor`) is a secondary text link.
 */
export function PlanGeneratorCard({
  onGenerated,
  onManual,
  autoFocus,
  initialGoal = '',
  starts = 'wide',
}: PlanGeneratorCardProps) {
  const t = useT()
  const { toast } = useToast()
  const [goal, setGoal] = useState(initialGoal)
  const generateRef = useRef<HTMLButtonElement>(null)
  const [isPending, startTransition] = useTransition()
  // One id per goal, kept until a plan is made: trying again then finds a plan
  // that was stored after all, instead of asking the AI for a second one. Another
  // goal is another plan, so that a slow first answer cannot overwrite it.
  const idsRef = useRef(new Map<string, string>())
  const tooLong = isRequestTooLong(goal)

  const submit = () => {
    const goalText = goal.trim()
    if (!goalText || tooLong || isPending) return
    startTransition(async () => {
      const ids = idsRef.current
      const id = ids.get(goalText) ?? newId()
      ids.set(goalText, id)
      const replaces = [...ids.values()].filter((other) => other !== id)
      const res = await settle(generateWorkoutPlan({ goalText, id, replaces }))
      if (!res.success) {
        const inactive = res.error === ActionError.PLAN_NOT_ACTIVE
        toast({
          variant: 'destructive',
          title: inactive ? t.resilience.planInactiveTitle : t.plans.ai.failed,
          description: inactive ? t.resilience.planInactiveDesc : tError(t, res.error),
        })
        if (isUnanswered(res) || res.error === ActionError.PLAN_SUPERSEDED) onGenerated()
        return
      }
      ids.clear()
      setGoal('')
      toast({
        title: t.plans.ai.generated,
        description: t.plans.ai.generatedDesc(res.data.name, res.data.frequency_per_week),
      })
      onGenerated()
    })
  }

  return (
    <section>
      <div className="flex items-center justify-between gap-3">
        <h2
          className={cn(
            'font-display truncate text-xl max-[359px]:text-lg leading-tight font-bold md:text-2xl',
            tooLong && 'sr-only'
          )}
        >
          {t.plans.ai.title}
        </h2>
        {/* It takes the place of this line: a phone has no room for another. */}
        <RequestTooLong id="plan-goal-note" text={goal} />
        <button
          type="button"
          onClick={onManual}
          disabled={isPending}
          className={cn(
            '-my-2 h-11 shrink-0 text-[13px] font-medium text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground',
            tooLong && 'hidden'
          )}
        >
          {t.plans.ai.orManual}
        </button>
      </div>

      <p
        className={cn(
          'text-sm text-muted-foreground short-phone:hidden md:text-[15px]',
          starts === 'always' && 'low-phone:hidden'
        )}
      >
        {t.plans.ai.subtitle}
      </p>

      <div className="mt-2 flex gap-2 md:mt-3">
        <input
          type="text"
          autoFocus={autoFocus && !initialGoal}
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
          }}
          disabled={isPending}
          aria-label={t.plans.ai.title}
          aria-describedby="plan-goal-note"
          aria-invalid={tooLong}
          placeholder={t.plans.ai.placeholder}
          className="h-11 min-w-0 flex-1 max-md:scroll-mb-44 rounded-lg border border-input bg-card px-3 text-base text-ellipsis text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25 disabled:opacity-60 md:text-[15px]"
        />
        <Button
          ref={generateRef}
          autoFocus={!!initialGoal}
          onClick={submit}
          disabled={isPending || tooLong || !goal.trim()}
          className="h-11 px-4 font-bold md:h-11"
        >
          {isPending && <Loader2 className="animate-spin" />}
          {isPending ? t.plans.ai.generating : t.plans.ai.generate}
        </Button>
      </div>
      {starts !== 'never' && (
        <PlanStarts
          disabled={isPending}
          onPick={(picked) => {
            setGoal(picked)
            // Once the button can take it.
            setTimeout(() => generateRef.current?.focus())
          }}
          className={cn(starts === 'wide' && 'max-md:hidden')}
        />
      )}
    </section>
  )
}
