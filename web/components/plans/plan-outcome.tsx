'use client'

import { DemoSignUp } from '@/components/demo/sign-up'
import type { NoPlan, PlanNotes as Notes } from '@/lib/plans/types'
import { cn } from '@/lib/utils'
import { NoPlanMessage, PlanNotes } from './plan-notes'

/** How the last request ended. Said in the sheet and not in a toast, which would cover the title or Apply. */
export interface Outcome {
  title: string
  detail?: string
  failed?: boolean
  /** A guest has no AI actions left: signing up is the way on. */
  demoOver?: boolean
  notes?: Notes
  /** Nothing was asked of the plan; said with the way to where it belongs. */
  noPlan?: { reason: Exclude<NoPlan, { kind: 'undo' }>; request: string }
}

export function OutcomeMessage({ outcome, onLeave }: { outcome: Outcome; onLeave: () => void }) {
  const { title, detail, failed, demoOver, notes, noPlan } = outcome
  if (noPlan)
    return <NoPlanMessage noPlan={noPlan.reason} request={noPlan.request} onLeave={onLeave} />
  return (
    <>
      <p className={cn('font-bold', failed && 'text-destructive')}>{title}</p>
      {detail && <p>{detail}</p>}
      {demoOver && <DemoSignUp className="h-11 font-bold underline underline-offset-4" />}
      <PlanNotes notes={notes} className="pt-2" />
    </>
  )
}
