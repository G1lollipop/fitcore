'use client'

import { useCoach } from '@/components/ai-chat/coach-context'
import { useGymUnit } from '@/components/units/units-context'
import { useT } from '@/lib/i18n/provider'
import type { WeightLeft } from '@/lib/plans/words/said-weights'
import type { NoPlan, PlanNotes as Notes } from '@/lib/plans/types'
import { plannedIn } from '@/lib/units'
import { cn } from '@/lib/utils'

/** "Squat, Row and 4 more". */
const NAMED = 3

/** One line for each thing a plan request asked for and did not get. */
export function useNotDoneLines(): (notes: Notes | undefined) => string[] {
  const text = useT().planAdjust
  return (notes) => {
    if (!notes) return []
    const byReason = new Map<WeightLeft, string[]>()
    for (const { exercise, why } of notes.weights) byReason.set(why, [...(byReason.get(why) ?? []), exercise])
    return [
      ...notes.notDone.map(({ what, why }) => [what, why].filter(Boolean).join(': ')),
      ...[...byReason].map(([why, all]) => {
        return text.weightLeft[why](shortened(text, all))
      }),
    ]
  }
}

function shortened(text: ReturnType<typeof useT>['planAdjust'], all: string[]): string {
  const more = all.length - NAMED
  return text.names(all.slice(0, more > 1 ? NAMED : undefined), more > 1 ? more : 0)
}

/**
 * The weights that a new plan starts with, in one line, or nothing. Many exercises of
 * the same weight are shortened; every weight is there.
 */
export function useTakenLine(): (notes: Notes | undefined) => string | null {
  const text = useT().planAdjust
  const gym = useGymUnit()
  return (notes) => {
    const byWeight = new Map<string, string[]>()
    for (const { exercise, weight } of notes?.taken ?? []) {
      const shown = `${plannedIn(weight, gym)} ${gym}`
      byWeight.set(shown, [...(byWeight.get(shown) ?? []), exercise])
    }
    return byWeight.size
      ? text.taken([...byWeight].map(([weight, names]) => text.takenAt(shortened(text, names), weight)))
      : null
  }
}

export function PlanNotes({ notes, className }: { notes: Notes | undefined; className?: string }) {
  const text = useT().planAdjust
  const gym = useGymUnit()
  const lines = useNotDoneLines()(notes)
  const rounded = new Map<string, number[]>()
  for (const { said, as } of notes?.rounded ?? []) rounded.set(said, [...(rounded.get(said) ?? []), as])
  if (!lines.length && !rounded.size && !notes?.stays) return null
  return (
    <div className={className}>
      {[...rounded].map(([said, all]) => (
        <p key={said}>{text.rounded(said, Math.min(...all), Math.max(...all), gym)}</p>
      ))}
      {notes?.stays && <p>{text.stays}</p>}
      {lines.length > 0 && <p className="font-bold">{text.notDone}</p>}
      <ul>
        {lines.map((line, i) => (
          <li key={i} className="wrap-anywhere">
            {line}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** What to say to a request that asks for no plan, with the way to where it belongs. */
export function NoPlanMessage({
  noPlan,
  request,
  onLeave,
  className,
}: {
  noPlan: Exclude<NoPlan, { kind: 'undo' }>
  request: string
  /** Before the coach opens. */
  onLeave?: () => void
  className?: string
}) {
  const text = useT().planAdjust
  if (noPlan.kind === 'emergency') return <p className={cn('font-bold', className)}>{noPlan.advice}</p>
  return (
    <div className={className}>
      {noPlan.advice && <p className="pb-2 font-bold wrap-anywhere">{noPlan.advice}</p>}
      <p className="font-bold">{text.noPlan[noPlan.kind].title}</p>
      <p>{text.noPlan[noPlan.kind].detail}</p>
      {noPlan.kind === 'question' && <AskCoach question={request} onLeave={onLeave} />}
    </div>
  )
}

function AskCoach({ question, onLeave }: { question: string; onLeave?: () => void }) {
  const text = useT().planAdjust
  const coach = useCoach()
  return (
    <button
      type="button"
      onClick={() => {
        onLeave?.()
        coach.open(question)
      }}
      className="h-11 font-bold underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"
    >
      {text.askCoach}
    </button>
  )
}
