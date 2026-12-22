'use client'

import { Loader2 } from 'lucide-react'
import { useRef, useState, useTransition } from 'react'
import { generateWorkoutPlan } from '@/app/actions/generatePlan'
import { setCurrentPlan } from '@/app/actions/plans'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import { isUnanswered, settle } from '@/lib/utils/settle'

type MadePlan = { id: string; name: string; frequency_per_week?: number }

interface PlanGeneratorCardProps {
  /** Called after a plan is generated (and set current) so the list refreshes. */
  onGenerated: () => void
  /** Secondary affordance: open the manual plan editor. */
  onManual: () => void
}

/**
 * AI-first plan builder shown in the home plan section when there is no active
 * plan. The user describes their goal in one line and the coach produces a full
 * structured plan (`generateWorkoutPlan`), which is then set as the current
 * plan. The manual editor (`PlanEditor`) is a secondary text link.
 */
export function PlanGeneratorCard({ onGenerated, onManual }: PlanGeneratorCardProps) {
  const t = useT()
  const { toast } = useToast()
  const [goal, setGoal] = useState('')
  const [isPending, startTransition] = useTransition()
  // A plan made for this goal that could not be made current: trying again only
  // activates it, instead of asking the AI for another one.
  const madeRef = useRef<{ goalText: string; plan: MadePlan } | null>(null)

  const submit = () => {
    const goalText = goal.trim()
    if (!goalText || isPending) return
    startTransition(async () => {
      if (madeRef.current?.goalText !== goalText) {
        const res = await settle(generateWorkoutPlan({ goalText }))
        if (!res.success || !('data' in res) || !res.data) {
          const err = (res as { error?: unknown }).error
          toast({
            variant: 'destructive',
            title: t.plans.ai.failed,
            description: typeof err === 'string' ? tError(t, err) : t.plans.ai.tryLater,
          })
          return
        }
        madeRef.current = { goalText, plan: res.data as MadePlan }
      }
      const { plan } = madeRef.current!
      // Make the freshly generated plan the active one so "today's workout"
      // immediately reflects it.
      const activated = await settle(setCurrentPlan(plan.id))
      if (!activated.success) {
        toast({
          variant: 'destructive',
          title: t.resilience.planInactiveTitle,
          description: isUnanswered(activated)
            ? tError(t, activated.error)
            : t.resilience.planInactiveDesc,
        })
        return
      }
      madeRef.current = null
      setGoal('')
      toast({
        title: t.plans.ai.generated,
        description: t.plans.ai.generatedDesc(plan.name, plan.frequency_per_week ?? 0),
      })
      onGenerated()
    })
  }

  return (
    <section className="border-t-2 border-foreground pt-2 lg:border-0 lg:pt-0">
      <div className="flex items-center justify-between gap-3 lg:block">
        <h2 className="font-display truncate text-base font-bold lg:text-[2rem] lg:leading-tight lg:whitespace-normal lg:font-extrabold">
          {t.plans.ai.title}
        </h2>
        <p className="mt-1.5 hidden text-[15px] text-muted-foreground lg:block">
          {t.plans.ai.subtitle}
        </p>
        <button
          type="button"
          onClick={onManual}
          disabled={isPending}
          className="-my-2 h-11 shrink-0 text-[13px] font-medium text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground lg:mt-0"
        >
          {t.plans.ai.orManual}
        </button>
      </div>

      <div className="mt-2 flex gap-2 lg:mt-3 lg:flex-col">
        <input
          type="text"
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
          }}
          disabled={isPending}
          aria-label={t.plans.ai.title}
          placeholder={t.plans.ai.placeholder}
          className="h-11 min-w-0 flex-1 rounded-lg border border-input bg-card px-3 text-base text-ellipsis text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/25 disabled:opacity-60 md:text-[15px] lg:flex-none"
        />
        <Button
          onClick={submit}
          disabled={isPending || !goal.trim()}
          className="h-11 px-4 font-bold md:h-11"
        >
          {isPending && <Loader2 className="animate-spin" />}
          {isPending ? t.plans.ai.generating : t.plans.ai.generate}
        </Button>
      </div>
    </section>
  )
}
