'use client'

import { useCallback, useState } from 'react'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { changePlan } from '@/app/actions/plans'
import type { CurrentPlan } from '@/app/actions/types'
import { ToastAction } from '@/components/ui/toast'
import { useToast } from '@/hooks/use-toast'
import { ActionError } from '@/lib/errors'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import { isSameVersion, normalizePlanStructure, type PlanVersion } from '@/lib/plans/types'
import { useDashboardActions } from '@/lib/queries/dashboard'
import { isUnanswered, settle } from '@/lib/utils/settle'

/** As long as after a delete: this one has to be read and acted on too. */
const UNDO_MS = 10_000

/** The last change applied on this page, so that "undo that" still finds the plan before it. */
interface LastChange {
  planId: string
  from: PlanVersion
  to: PlanVersion
}
const lastChanges = new WeakMap<QueryClient, LastChange>()

const versionOf = ({ name, description, structure }: CurrentPlan): PlanVersion => ({
  name,
  description,
  days: normalizePlanStructure(structure).days,
})

/**
 * Changing a plan: applying an adjustment to the plan it was made for, with Undo, and
 * saving what was edited by hand. The plan stays the same one, so Today still knows its finished workout and the last time.
 */
export function useChangePlan(plan: CurrentPlan | null | undefined) {
  const t = useT()
  const text = t.plans.detail
  const { toast } = useToast()
  const qc = useQueryClient()
  const { applyPlanStructure, invalidate } = useDashboardActions()
  const [changing, setChanging] = useState(false)

  const change = useCallback(
    async (planId: string, from: PlanVersion, to: PlanVersion) => {
      const ask = () => settle(changePlan(planId, from, to))
      const first = await ask()
      // Safe to repeat, so a lost answer is asked for once more.
      const res = isUnanswered(first) ? await ask() : first
      if (res.success) applyPlanStructure(planId, { days: to.days }, { name: to.name, description: to.description })
      // Also after a failure: show what the server has.
      invalidate()
      return res
    },
    [applyPlanStructure, invalidate]
  )

  const undo = useCallback(
    async (last: LastChange) => {
      const res = await change(last.planId, last.to, last.from)
      if (res.success) {
        if (lastChanges.get(qc) === last) lastChanges.delete(qc)
        toast({ title: text.undone })
      } else {
        toast({
          variant: 'destructive',
          title: text.undoFailed,
          description: res.error === ActionError.PLAN_CHANGED ? text.undoChanged : tError(t, res.error),
        })
      }
    },
    [change, qc, t, text, toast]
  )

  /** Store the days edited by hand. Whether it worked. */
  const save = useCallback(
    async (from: PlanVersion, to: PlanVersion): Promise<boolean> => {
      if (!plan) return false
      const res = await change(plan.id, from, to)
      toast(
        res.success
          ? { title: text.saved }
          : { variant: 'destructive', title: text.saveFailed, description: tError(t, res.error) }
      )
      return res.success
    },
    [change, plan, t, text, toast]
  )

  /** Whether it was applied. */
  const apply = useCallback(
    async (planId: string, from: PlanVersion, to: PlanVersion): Promise<boolean> => {
      setChanging(true)
      try {
        const res = await change(planId, from, to)
        if (!res.success) {
          toast({ variant: 'destructive', title: text.applyFailed, description: tError(t, res.error) })
          return false
        }
        const last = { planId, from, to }
        lastChanges.set(qc, last)
        toast({
          title: text.applied,
          duration: UNDO_MS,
          action: (
            <ToastAction altText={text.undoAlt} onClick={() => void undo(last)}>
              {t.deleteEntry.undo}
            </ToastAction>
          ),
        })
        return true
      } finally {
        setChanging(false)
      }
    },
    [change, qc, t, text, toast, undo]
  )

  /** The plan before the last change, while nothing else has changed it since. */
  const previousVersion = useCallback((): PlanVersion | null => {
    const last = lastChanges.get(qc)
    return plan && last?.planId === plan.id && isSameVersion(versionOf(plan), last.to) ? last.from : null
  }, [plan, qc])

  return { apply, save, changing, previousVersion }
}
