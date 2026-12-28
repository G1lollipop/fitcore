// web/components/training/training-mode.tsx
'use client'

import { ChevronDown, Loader2 } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { motion, AnimatePresence, useIsPresent } from 'framer-motion'
import { useT } from '@/lib/i18n/provider'
import type { PlanDay } from '@/lib/plans/types'
import {
  createTrainingSession,
  logSet,
  removeSet,
  loadTrainingSession,
  saveTrainingSession,
  clearTrainingSession,
  type TrainingSession,
  countDone,
  targetSets,
} from '@/lib/training/session-state'
import { exerciseKey } from '@/lib/metrics/training-history'
import type { WorkoutSummary } from '@/lib/training/workout-summary'
import { useExerciseHistory } from '@/lib/queries/training-history'
import { primeRestSound } from '@/lib/training/rest-cue'
import { bestSetNumbers, countLeft, isDone, nextOpen } from '@/lib/training/workout-progress'
import { useRest } from '@/lib/training/use-rest'
import { useWakeLock } from '@/lib/training/use-wake-lock'
import { cn } from '@/lib/utils'
import { getTodayDate } from '@/lib/utils/date'
import { ExerciseList } from './exercise-list'
import { FinishEarlyDialog } from './finish-early-dialog'
import { LastTime } from './last-time'
import { SetLogger } from './set-logger'
import { RestTimer } from './rest-timer'
import { useFinishWorkout } from './use-finish-workout'

interface TrainingModeProps {
  planId: string
  userId: string
  day: PlanDay
  onClose: () => void
  onFinish: (summary: WorkoutSummary) => void
}

export function TrainingMode({ planId, userId, day, onClose, onFinish }: TrainingModeProps) {
  const today = getTodayDate()
  const dayId = (day as { id?: string }).id ?? ''
  const t = useT()
  const present = useIsPresent()

  const [session, setSession] = useState<TrainingSession>(
    () =>
      loadTrainingSession({ userId, planId, dayId, date: today }) ??
      createTrainingSession(planId, day)
  )
  // One exercise on screen; a resumed session opens at the first unfinished one.
  const [current, setCurrent] = useState(() => nextOpen(session.exercises, -1) ?? 0)
  const [adding, setAdding] = useState(false)
  const { rest, muted, start: startRest, stop: stopRest, shift, toggleMuted, cue } = useRest(
    userId,
    session.requestId
  )
  useWakeLock()
  const [elapsed, setElapsed] = useState(0)
  // Finishing with sets left is asked about once for the same sets: trying a
  // failed save again goes straight on.
  const [asking, setAsking] = useState(false)
  const agreedRevision = useRef<number | null>(null)
  // Whether the browser keeps a copy of the session as it changes.
  const [kept, setKept] = useState(true)
  // Persist session to localStorage on every change
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer of the storage it writes to
    setKept(saveTrainingSession(session, { userId, planId, dayId, date: today }))
  }, [session, userId, planId, dayId, today])

  // Elapsed timer — ticks every second
  useEffect(() => {
    const id = setInterval(() => {
      setElapsed(Math.round((Date.now() - session.startedAt.getTime()) / 1000))
    }, 1000)
    return () => clearInterval(id)
  }, [session.startedAt])

  const handleLogSet =
    (exerciseIdx: number) => (setNumber: number, weightKg: number | null, reps: number | null) => {
      setSession((s) => logSet(s, exerciseIdx, setNumber, weightKg, reps))
      setAdding(false)
      startRest(exerciseKey(session.exercises[exerciseIdx].exercise.name))
    }

  const handleRemoveSet = useCallback(
    (exerciseIdx: number) => (setNumber: number) => {
      setSession((s) => removeSet(s, exerciseIdx, setNumber))
    },
    [],
  )

  const { exercises } = session
  const setsLeft = countLeft(exercises)
  const setsDone = countDone(exercises)
  const earlier = useExerciseHistory(
    userId,
    session.requestId,
    exercises.map((ex) => ex.exercise.name)
  )
  const histories = earlier.data

  const { finish, saving, problem: saveError } = useFinishWorkout({
    session,
    keptUnder: { userId, planId, dayId, date: today },
    kept,
    histories,
    onSaved: (summary) => {
      stopRest()
      onFinish(summary)
    },
  })

  const askToFinish = () => {
    if (setsLeft > 0 && agreedRevision.current !== session.revision) setAsking(true)
    else void finish()
  }

  const handleDiscard = useCallback(() => {
    if (!confirm(t.training.mode.discardConfirm)) return
    clearTrainingSession({ userId, planId, dayId, date: today })
    stopRest()
    onClose()
  }, [userId, planId, dayId, today, stopRest, onClose, t])

  const formatElapsed = (s: number) => {
    const m = Math.floor(s / 60)
    const sec = s % 60
    return `${m.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`
  }

  // The button that opened it is covered now. Tab goes on from here, and a screen reader too.
  const screenRef = useRef<HTMLDivElement>(null)
  useEffect(() => screenRef.current?.focus({ preventScroll: true }), [])

  const formId = useId()
  const scrollRef = useRef<HTMLDivElement>(null)
  const goTo = (idx: number) => {
    setCurrent(idx)
    setAdding(false)
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }

  const hasSets = setsDone > 0
  // Without a stored copy, leaving the screen is the same as discarding.
  const handleMinimize = () => {
    if (kept || !hasSets || confirm(t.resilience.workoutLeave)) onClose()
  }
  const active = exercises[current]
  const history = active && histories?.find((h) => h.key === exerciseKey(active.exercise.name))
  const logging = active != null && (!isDone(active) || adding)
  const upNext = nextOpen(exercises, current)
  // What the rest is for: the set on the screen, or the next exercise's.
  const afterRest = logging ? active : upNext != null ? exercises[upNext] : null

  // Ending early stays possible from the header; once every set is in, it is
  // the one thing left to do and takes the main button.
  const finishIsMain = !logging && upNext == null
  const finishButton = (className: string) => (
    <button
      type="button"
      onClick={askToFinish}
      disabled={saving || !hasSets}
      title={hasSets ? undefined : t.resilience.needSet}
      className={className}
    >
      {saving ? (
        <span className="inline-flex items-center gap-2">
          <Loader2 size={14} className="animate-spin" />
          Saving...
        </span>
      ) : (
        'Finish Training'
      )}
    </button>
  )
  const mainButton =
    'h-14 low-window:h-12 w-full truncate rounded-lg bg-primary px-4 text-lg font-bold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-60'

  return (
    <motion.div
      ref={screenRef}
      tabIndex={-1}
      // While it covers the page and the coach, those are hidden (`behind-workout`,
      // `under-workout`).
      data-workout={present || undefined}
      initial={{ x: '100%' }}
      animate={{ x: 0 }}
      exit={{ x: '100%' }}
      transition={{ type: 'spring', damping: 30, stiffness: 300 }}
      // Sound at the end of a rest is only allowed after a tap.
      onClickCapture={primeRestSound}
      // `visible`: the page it lies on is not.
      className="visible fixed inset-0 z-50 flex outline-none beside-coach:right-(--coach-w) flex-col bg-background pt-[env(safe-area-inset-top)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]"
    >
      {/* ── Header ── */}
      <div className="shrink-0">
        <div className="mx-auto flex h-14 w-full max-w-xl items-center gap-1 px-5">
          <button
            type="button"
            onClick={handleMinimize}
            className="-ml-2 mr-auto flex h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <ChevronDown size={16} aria-hidden className="max-[359px]:hidden" />
            {t.training.mode.minimize}
          </button>
          {!finishIsMain &&
            finishButton(
              'h-11 rounded-lg border border-input px-3.5 text-sm font-bold whitespace-nowrap text-foreground transition-colors hover:bg-secondary disabled:opacity-60 max-[359px]:px-2.5'
            )}
        </div>
      </div>

      {/* ── The current exercise, then the rest of the day ── */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-4 low-window:pt-0">
        <div className="mx-auto w-full max-w-xl px-5">
          <div className="flex justify-between gap-4 text-sm font-semibold text-muted-foreground">
            <span className="min-w-0 truncate">
              {session.dayName}
              {active && `, ${current + 1} of ${exercises.length}`}
            </span>
            <span className="shrink-0">{formatElapsed(elapsed)}</span>
          </div>

          {active && (
            <>
              <h2
                className={cn(
                  'font-display mt-2 font-bold low-window:mt-0 text-balance wrap-anywhere text-foreground',
                  active.exercise.name.length > 22
                    ? 'text-[1.75rem] md:text-[2.25rem] low-window:text-[1.25rem]'
                    : 'text-[2.4rem] short-phone:text-[2rem] md:text-[3rem] low-window:text-[1.5rem]',
                  'leading-[1.05]'
                )}
              >
                {active.exercise.name}
              </h2>
              <div className="mt-1 mb-3 low-window:my-0">
                <LastTime
                  history={history}
                  today={today}
                  loading={earlier.isFetching}
                  failed={earlier.isUnread}
                  onRetry={() => void earlier.refetch()}
                />
              </div>
              <SetLogger
                key={current}
                formId={formId}
                targetSets={targetSets(active)}
                targetWeight={active.exercise.weight}
                targetRepsMin={active.exercise.reps_min}
                targetRepsMax={active.exercise.reps_max}
                lastTime={history?.lastSets[0]}
                completedSets={active.completedSets}
                bestSets={bestSetNumbers(exercises, current, history)}
                adding={adding}
                onAdd={() => setAdding(true)}
                onLogSet={handleLogSet(current)}
                onRemoveSet={handleRemoveSet(current)}
              />
            </>
          )}

          <ExerciseList title="Then" exercises={exercises} from={current + 1} to={exercises.length} onOpen={goTo} />
          <ExerciseList title="Earlier" exercises={exercises} from={0} to={current} onOpen={goTo} />
          {/* Away from Finish, so that neither is tapped for the other. */}
          <button
            type="button"
            onClick={handleDiscard}
            className="mt-6 -ml-3 h-11 rounded-lg px-3 text-sm font-medium text-destructive underline-offset-4 hover:underline"
          >
            {t.training.mode.discard}
          </button>
        </div>
      </div>

      {/* ── Rest, and the one main action ── */}
      <div className="shrink-0 border-t border-border">
        <div className="mx-auto w-full max-w-xl px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] low-window:pt-1.5 low-window:pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
          <AnimatePresence>
            {rest && afterRest && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="mb-4 short-phone:mb-2.5 low-window:mb-1.5"
              >
                <RestTimer
                  endsAt={rest.endsAt}
                  next={t.restTimer.set(
                    afterRest.exercise.name,
                    afterRest.completedSets.length + 1,
                    targetSets(afterRest)
                  )}
                  nextShort={
                    afterRest === active
                      ? t.restTimer.setShort(active.completedSets.length + 1, targetSets(active))
                      : afterRest.exercise.name
                  }
                  muted={muted}
                  onToggleMuted={toggleMuted}
                  onShift={shift}
                  onClose={stopRest}
                  onOver={cue}
                />
              </motion.div>
            )}
          </AnimatePresence>
          {saveError && (
            <p role="alert" className="mb-2 text-sm font-medium text-destructive">
              {
                {
                  failed: t.training.mode.saveFailed,
                  conflict: t.training.mode.saveConflict,
                  unexpected: t.resilience.workoutUnexpected,
                }[saveError]
              }
            </p>
          )}
          {!kept && (
            <p role="status" className="mb-2 text-sm font-medium">
              {t.resilience.workoutNotKept}
            </p>
          )}
          {finishIsMain && !hasSets && (
            <p className="mb-2 text-sm text-muted-foreground">{t.resilience.needSet}</p>
          )}
          {/* The keys keep these apart. As one element, "Next" would turn into the
              submit button during its own tap, and log a set nobody did. */}
          {logging ? (
            <button key="log" type="submit" form={formId} className={mainButton}>
              Log set {active.completedSets.length + 1}
            </button>
          ) : finishIsMain ? (
            finishButton(mainButton)
          ) : (
            <button key="next" type="button" onClick={() => goTo(upNext!)} className={mainButton}>
              Next: {exercises[upNext!].exercise.name}
            </button>
          )}
        </div>
      </div>

      <FinishEarlyDialog
        open={asking}
        onOpenChange={setAsking}
        left={setsLeft}
        done={setsDone}
        onFinish={() => {
          agreedRevision.current = session.revision
          setAsking(false)
          void finish()
        }}
      />
    </motion.div>
  )
}
