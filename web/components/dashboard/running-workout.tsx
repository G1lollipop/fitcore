'use client'

import { useEffect, useState } from 'react'
import { TrainingBlock } from '@/components/dashboard/training-block'
import { Button } from '@/components/ui/button'
import { useGymUnit } from '@/components/units/units-context'
import { useT } from '@/lib/i18n/provider'
import { describeSets, exerciseKey } from '@/lib/metrics/training-history'
import { useLoadedExerciseHistory } from '@/lib/queries/training-history'
import { countDone, targetSets, type TrainingSession } from '@/lib/training/session-state'
import { plannedIn } from '@/lib/units'

interface RunningWorkoutProps {
  userId: string
  session: TrainingSession
  onResume: () => void
  /** Open the active plan's full week, if there is one. */
  onExpand?: () => void
  /** Rows that something under it needs. */
  below?: number
}

function formatElapsed(s: number): string {
  const m = Math.floor(s / 60)
  const sec = s % 60
  return `${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`
}

function Elapsed({ since }: { since: Date }) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    const update = () => setElapsed(Math.round((Date.now() - since.getTime()) / 1000))
    update()
    const id = setInterval(update, 1000)
    return () => clearInterval(id)
  }, [since])
  return <span>{formatElapsed(elapsed)}</span>
}

/** A minimized workout that is still going on: how far it is, and the way back to it. */
export function RunningWorkout({ userId, session, onResume, onExpand, below = 0 }: RunningWorkoutProps) {
  const t = useT()
  const gym = useGymUnit()
  const text = t.dashboard.todayPlan
  // Training has read it already. Nothing is read here.
  const histories = useLoadedExerciseHistory(userId, session.requestId)
  const isDone = (ex: TrainingSession['exercises'][number]) =>
    ex.completedSets.length >= targetSets(ex)
  const nextIndex = session.exercises.findIndex((ex) => !isDone(ex))
  const planned = session.exercises.reduce((sum, ex) => sum + targetSets(ex), 0)

  return (
    <TrainingBlock
      title={session.dayName}
      status={t.training.mode.inProgress}
      below={below}
      summary={
        <>
          {text.setsOf(countDone(session.exercises), planned)}
          <span className="max-[374px]:hidden">
            {' · '}
            <Elapsed since={session.startedAt} />
          </span>
        </>
      }
      onWeek={onExpand}
      weekLinkOnly
      onMore={onResume}
      current={Math.max(0, nextIndex)}
      action={
        <Button onClick={onResume} className="h-12 px-5 text-base font-bold md:h-12">
          {text.continue}
          <span className="sr-only">: {t.training.mode.inProgress}</span>
        </Button>
      }
      lines={session.exercises.map((ex, i) => {
        const history =
          i === nextIndex
            ? histories?.find(({ key }) => key === exerciseKey(ex.exercise.name))
            : undefined
        return {
          key: `${i}`,
          name: ex.exercise.name,
          sets: text.setsDone(ex.completedSets.length, targetSets(ex)),
          weight: ex.exercise.weight ? `${plannedIn(ex.exercise.weight, gym)} ${gym}` : undefined,
          done: isDone(ex),
          before: history && text.lastTime(describeSets(history.lastSets, gym)),
        }
      })}
    />
  )
}
