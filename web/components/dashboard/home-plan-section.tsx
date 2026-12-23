'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import { deletePlan } from '@/app/actions/plans'
import { confirmWorkoutPlan } from '@/app/actions/generatePlan'
import { useDashboardActions } from '@/lib/queries/dashboard'
import type { PlanPreviewPayload, PlanDay } from '@/lib/plans/types'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import { ActionError } from '@/lib/errors'
import { tError } from '@/lib/i18n'
import { isUnanswered, settle } from '@/lib/utils/settle'
import type { CurrentPlan, TodayWorkoutInfo, WorkoutLogItem } from '@/app/actions/types'
import { TodayPlanCard } from '@/components/dashboard/today-plan-card'
import { TrainingBlock } from '@/components/dashboard/training-block'
import { PlanGeneratorCard } from '@/components/plans/plan-generator-card'
import { PlanStarts } from '@/components/plans/plan-starts'
import { PlanEditor } from '@/components/plans/plan-editor'
import { PlanDetailSheet } from '@/components/plans/plan-detail-sheet'
import { WorkoutEditSheet } from '@/components/training/workout-edit-sheet'
import { TrainingMode } from '@/components/training/training-mode'
import { loadTrainingSession } from '@/lib/training/session-state'
import { getTodayDate, toLocalDateStr, weekdayIndex } from '@/lib/utils/date'
import {
  findTrainingDraft,
  moveTrainingDraft,
  type TrainingDraft,
} from '@/lib/utils/training-draft-day'
import { cn } from '@/lib/utils'
import { LoadFailed } from '@/components/ui/load-failed'
import { RunningWorkout } from '@/components/dashboard/running-workout'
import { Button } from '@/components/ui/button'
import { useLastWorkout } from '@/lib/queries/earlier-logs'
import { findNextWorkout } from '@/lib/plans/today-workout'

/** Longer than other messages: the summary of a finished workout is there to be read. */
const SUMMARY_MS = 10_000

interface HomePlanSectionProps {
  /** Today's workout slice from the dashboard payload (null → no active plan). */
  info: TodayWorkoutInfo
  /**
   * Set when the plan could not be read: reads it again. Without a plan to
   * show, the section then says so instead of offering to create one, which
   * would replace the plan the user may still have.
   */
  onRetry?: () => void
  retrying?: boolean
  /** Before the first log: a plan is a button and a few goals, so the log bar leads. */
  quiet?: boolean
  /** Nothing is logged today: the page then has room for goals to start a plan from. */
  roomy?: boolean
  /** The whole active plan from the same payload, for the expanded sheet. */
  currentPlan?: CurrentPlan | null
  /** Today's logged workouts, to tell whether today's plan day is done. */
  todayWorkoutLogs?: WorkoutLogItem[]
  userId?: string
  /** Refresh the dashboard after a finished training session. */
  onLogged?: () => void
  /** A finished workout was corrected. Without it, nobody knows whether that was stored. */
  onEdited?: (saved?: WorkoutLogItem) => void
  /** Open the form for a workout's name, time and calories. */
  onEditDetails?: (log: WorkoutLogItem) => void
  className?: string
}

/**
 * Training on Today, equal in rank to the day's log. One block, whatever the state:
 *
 * - **A workout is going on** → how far it is, and Continue. Before anything else,
 *   because its plan can be deleted or replaced while it is minimized.
 * - **Has active plan** → today's workout with Start, its result once it is done, or
 *   what comes next on a rest day ({@link TodayPlanCard}). A tap opens the week
 *   ({@link PlanDetailSheet}: view, edit, "let AI adjust", delete).
 * - **Plan not read** → says so, with a way to try again.
 * - **No active plan** → AI builds one, or the user does. Before the first log it is
 *   one button and a few goals that open this, so that the log bar leads.
 */
export function HomePlanSection({
  info,
  onRetry,
  retrying,
  quiet = false,
  roomy = false,
  currentPlan = null,
  todayWorkoutLogs,
  userId,
  onLogged,
  onEdited,
  onEditDetails,
  className,
}: HomePlanSectionProps) {
  const t = useT()
  const { toast } = useToast()
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  // The goal picked to start a plan from; empty for the button beside them.
  const [planAsked, setPlanAsked] = useState<string | null>(null)
  const [cardShown, setCardShown] = useState(false)
  const [correcting, setCorrecting] = useState<WorkoutLogItem | null>(null)
  const [trainingOpen, setTrainingOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmingPlan, setConfirmingPlan] = useState(false)
  const [draft, setDraft] = useState<TrainingDraft | null>(null)
  const activeSession = draft?.session ?? null
  // What the training screen was opened on. It stays open on that, whatever a
  // later read of the plan finds, and may be on an earlier day's workout.
  const [opened, setOpened] = useState<{ planId: string; day: PlanDay } | null>(null)
  const sessionDate = useRef(getTodayDate())
  // Start would open the unfinished workout, so it is not offered for another
  // plan day, nor for the same one when the workout is from an earlier date.
  const startBlocked =
    activeSession !== null &&
    (activeSession.dayName !== info?.todayDay?.name ||
      toLocalDateStr(activeSession.startedAt) < getTodayDate())
  const openTraining = () => {
    // Midnight may have passed moments ago, before the page has turned the day.
    if (draft && userId) {
      const { planId, session } = draft
      moveTrainingDraft({ userId, planId, from: sessionDate.current, to: getTodayDate() })
      setOpened({
        planId,
        day: {
          name: session.dayName,
          rest_day: false,
          exercises: session.exercises.map((ex) => ex.exercise),
        },
      })
    } else if (info?.plan && info.todayDay) {
      setOpened({
        planId: info.plan.id,
        day: {
          name: info.todayDay.name,
          rest_day: info.todayDay.isRestDay,
          exercises: info.exercises.map((e) => ({
            name: e.exerciseName,
            sets: e.sets ?? null,
            reps_min: e.repsMin ?? null,
            reps_max: e.repsMax ?? null,
            weight: e.weight ?? null,
          })),
        },
      })
    } else return
    setTrainingOpen(true)
  }
  // A finished training session is logged under the plan with the day's name.
  const doneLog =
    info?.plan && info.todayDay && !info.todayDay.isRestDay
      ? todayWorkoutLogs?.findLast(
          (log) => log.plan_id === info.plan?.id && log.workout_name === info.todayDay?.name
        )
      : undefined
  const lastWorkout = useLastWorkout(
    currentPlan?.id === info?.plan?.id ? currentPlan : null,
    info?.todayDay?.name
  )

  // Detect an in-progress training session in localStorage (minimized workout).
  // Re-check whenever the training modal closes (user minimized) or plan data changes.
  useEffect(() => {
    if (trainingOpen || !userId) {
      setDraft(null)
      return
    }
    sessionDate.current = getTodayDate()
    setDraft(findTrainingDraft({ userId, date: sessionDate.current, planId: info?.plan?.id }))
  }, [trainingOpen, userId, info])

  // The dashboard payload carries both the today slice and the whole plan, so
  // one refresh covers any change to the active plan.
  const { invalidate: refreshPlan, applyPlanStructure } = useDashboardActions()

  const handleDelete = useCallback(async () => {
    if (!currentPlan || deleting) return
    if (!confirm(t.plans.list.confirmDelete)) return
    setDeleting(true)
    try {
      const res = await settle(deletePlan(currentPlan.id))
      if (res.success) {
        setSheetOpen(false)
        refreshPlan()
        toast({ title: t.plans.list.deleteSuccess, description: t.plans.list.deleteSuccessDesc })
      } else {
        // It may be gone all the same: show what the server has.
        if (isUnanswered(res) || res.error === ActionError.PLAN_NOT_FOUND) refreshPlan()
        toast({
          variant: 'destructive',
          title: t.plans.list.deleteFailed,
          description: typeof res.error === 'string' ? tError(t, res.error) : t.plans.list.tryLater,
        })
      }
    } finally {
      setDeleting(false)
    }
  }, [currentPlan, deleting, refreshPlan, t, toast])

  const handleConfirmPlan = useCallback(
    async (preview: PlanPreviewPayload) => {
      setConfirmingPlan(true)
      try {
        const res = await settle(confirmWorkoutPlan(preview))
        if (res.success) {
          toast({ title: t.plans.detail.applied })
          setSheetOpen(false)
          refreshPlan()
        } else {
          // It may have been applied all the same: show what the server has.
          if (isUnanswered(res)) refreshPlan()
          // Stored under the preview's id, so applying again only activates it.
          const inactive = res.error === ActionError.PLAN_NOT_ACTIVE
          toast({
            variant: 'destructive',
            title: inactive ? t.resilience.planInactiveTitle : t.plans.detail.applyFailed,
            description: inactive ? t.resilience.planInactiveDesc : tError(t, res.error),
          })
        }
      } finally {
        setConfirmingPlan(false)
      }
    },
    [refreshPlan, t, toast]
  )

  // The plan went away under an open sheet; the next one must not open it again.
  if (!info && sheetOpen) setSheetOpen(false)

  // Once shown the card stays: `quiet` can come back (the first log is undone, a
  // failed week is read after all), and the card holds what the user typed.
  const showCard = !info && !onRetry && (!quiet || planAsked !== null || cardShown)
  if (showCard && !cardShown) setCardShown(true)

  const text = t.dashboard.todayPlan
  const openWeek = info ? () => setSheetOpen(true) : undefined

  const content = () => {
    // ── A workout is going on → it comes first, whatever became of its plan ──
    if (activeSession && draft && !trainingOpen) {
      return (
        <>
          <RunningWorkout
            userId={userId ?? ''}
            session={activeSession}
            onResume={openTraining}
            onExpand={openWeek}
          />
          {info && startBlocked && !info.todayDay?.isRestDay && (
            <p className="mt-2 flex shrink-0 gap-2 text-sm text-muted-foreground">
              <span className="font-display min-w-0 truncate font-bold text-foreground">
                {info.todayDay?.name || text.trainToday}
              </span>
              <span className="shrink-0 max-[359px]:hidden">{text.startBlocked}</span>
              <span className="shrink-0 min-[360px]:hidden">{text.startBlockedShort}</span>
            </p>
          )}
          {!info &&
            (onRetry ? (
              <LoadFailed
                message={t.common.loadFailed.plan}
                onRetry={onRetry}
                retrying={retrying}
                className="mt-2 shrink-0"
              />
            ) : (
              showCard && <div className="mt-3 shrink-0 short-phone:hidden">{generator}</div>
            ))}
        </>
      )
    }

    // ── Has active plan → today, and the whole week a tap away ─────────────
    if (info) {
      return (
        <TodayPlanCard
          info={info}
          done={doneLog}
          next={currentPlan && findNextWorkout(currentPlan.structure, weekdayIndex(getTodayDate()))}
          last={lastWorkout}
          onExpand={openWeek}
          onStartTraining={openTraining}
          onEditDone={setCorrecting}
        />
      )
    }

    // ── Not read → never offer a new plan ─────────────────────────────────
    if (onRetry) {
      return (
        <section aria-label={text.section}>
          <h2 className="font-display text-xl leading-tight font-bold md:text-2xl">
            {text.section}
          </h2>
          <LoadFailed message={t.common.loadFailed.plan} onRetry={onRetry} retrying={retrying} />
        </section>
      )
    }

    // ── No active plan → create one ───────────────────────────────────────
    if (showCard) return generator
    return (
      <>
        <TrainingBlock
          title={text.section}
          summary={() => text.noPlan}
          action={
            <Button
              variant="secondary"
              onClick={() => setPlanAsked('')}
              className="h-11 px-4 font-bold md:h-11"
            >
              {t.dashboard.firstStep.plan}
            </Button>
          }
        />
        {roomy && <PlanStarts onPick={setPlanAsked} />}
      </>
    )
  }
  const generator = (
    <PlanGeneratorCard
      onGenerated={refreshPlan}
      onManual={() => setEditorOpen(true)}
      autoFocus={planAsked !== null}
      initialGoal={planAsked ?? undefined}
      starts={roomy && !activeSession}
    />
  )

  return (
    <>
      <div
        className={cn(
          'flex flex-col',
          // On phones a workout takes the height that the day's log leaves, down to its
          // name, its short line and the button.
          activeSession
            ? cn(
                'max-md:max-h-max max-md:flex-[1_1_0]',
                info
                  ? startBlocked
                    ? 'min-h-25'
                    : 'min-h-18'
                  : onRetry
                    ? 'min-h-32'
                    : showCard && 'min-h-52 short-phone:min-h-18'
              )
            : info
              ? 'min-h-13 max-md:max-h-max max-md:flex-[1_1_0]'
              : 'shrink-0',
          className
        )}
      >
        {content()}
        {info && (
          <PlanDetailSheet
            plan={sheetOpen ? currentPlan : null}
            onOpenChange={setSheetOpen}
            onSaved={(structure) => {
              if (currentPlan) applyPlanStructure(currentPlan.id, structure)
              refreshPlan()
            }}
            onDelete={handleDelete}
            deleting={deleting}
            onConfirm={handleConfirmPlan}
            confirming={confirmingPlan}
          />
        )}
        <WorkoutEditSheet
          log={correcting}
          onClose={() => setCorrecting(null)}
          onSaved={(log) => onEdited?.(log)}
          onUnconfirmed={() => onEdited?.()}
          onEditDetails={(log) => onEditDetails?.(log)}
        />
        <PlanEditor open={editorOpen} onOpenChange={setEditorOpen} onCreated={refreshPlan} />
      </div>

      {/* Beside the plan, not inside it: it stays as it is when the plan changes or goes away. */}
      {trainingOpen && opened && <span hidden data-covers-today />}
      <AnimatePresence>
        {trainingOpen && opened && (
          <TrainingMode
            planId={opened.planId}
            userId={userId ?? ''}
            day={opened.day}
            onClose={() => {
              setTrainingOpen(false)
              // Discarded: a plan that could not be read may have been kept only for it.
              const date = getTodayDate()
              if (
                !loadTrainingSession({
                  userId: userId ?? '',
                  planId: opened.planId,
                  dayId: '',
                  date,
                })
              ) {
                onRetry?.()
              }
            }}
            onFinish={(summary) => {
              setTrainingOpen(false)
              toast({
                title: t.training.mode.savedTitle(opened.day.name),
                description: t.training.mode.summary(summary),
                duration: SUMMARY_MS,
              })
              // The finished workout is a new log that only the server has.
              onLogged?.()
            }}
          />
        )}
      </AnimatePresence>
    </>
  )
}
