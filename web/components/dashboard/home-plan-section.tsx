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
import { PlanGeneratorCard } from '@/components/plans/plan-generator-card'
import { PlanEditor } from '@/components/plans/plan-editor'
import { PlanDetailSheet } from '@/components/plans/plan-detail-sheet'
import { TrainingMode } from '@/components/training/training-mode'
import { loadTrainingSession } from '@/lib/training/session-state'
import { getTodayDate, toLocalDateStr } from '@/lib/utils/date'
import {
  findTrainingDraft,
  moveTrainingDraft,
  type TrainingDraft,
} from '@/lib/utils/training-draft-day'
import { cn } from '@/lib/utils'
import { LoadFailed } from '@/components/ui/load-failed'
import { ActiveSessionBanner } from '@/components/dashboard/active-session-banner'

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
  /** Before the first log: creating a plan is only a link, so the log bar leads. */
  quiet?: boolean
  /** The whole active plan from the same payload, for the expanded sheet. */
  currentPlan?: CurrentPlan | null
  /** Today's logged workouts, to tell whether today's plan day is done. */
  todayWorkoutLogs?: WorkoutLogItem[]
  userId?: string
  /** Refresh the dashboard after a finished training session. */
  onLogged?: () => void
  className?: string
}

/**
 * The single-plan surface on the home tab (folded in from the retired Plans tab).
 *
 * - **Plan not read** → says so, with a way to try again.
 * - **No active plan** → a compact "create your plan" card: AI generate
 *   (auto-activates) with a manual-create fallback. Before the first log it is
 *   one link that opens the card.
 * - **Has active plan** → the compact today slice ({@link TodayPlanCard}); tapping
 *   it expands to the full-week {@link PlanDetailSheet} (view all 7 days, inline
 *   edit, "let AI adjust", and delete/replace).
 *
 * An unfinished workout is offered above any of these, because the plan it came
 * from can be deleted or replaced while it is minimized.
 *
 * The collapsed home view stays short (just today); the full week only appears
 * after the user taps to expand.
 */
export function HomePlanSection({
  info,
  onRetry,
  retrying,
  quiet = false,
  currentPlan = null,
  todayWorkoutLogs,
  userId,
  onLogged,
  className,
}: HomePlanSectionProps) {
  const t = useT()
  const { toast } = useToast()
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const [planAsked, setPlanAsked] = useState(false)
  const [cardShown, setCardShown] = useState(false)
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
  const doneToday = Boolean(
    info?.plan &&
      info.todayDay &&
      !info.todayDay.isRestDay &&
      todayWorkoutLogs?.some(
        (log) => log.plan_id === info.plan?.id && log.workout_name === info.todayDay?.name
      )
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
            description: inactive
              ? t.resilience.planInactiveDesc
              : tError(t, res.error),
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
  const showCard = !info && !onRetry && (!quiet || planAsked || cardShown)
  if (showCard && !cardShown) setCardShown(true)

  const content = () => {
    // ── Not read → never offer a new plan ─────────────────────────────────
    if (!info && onRetry) {
      return (
        <LoadFailed
          message={t.common.loadFailed.plan}
          onRetry={onRetry}
          retrying={retrying}
          className="border-t-2 border-foreground py-2 lg:border-0 lg:py-0"
        />
      )
    }

    // ── No active plan → create surface ───────────────────────────────────
    if (!info) {
      return (
        // A running workout takes its place where there is no room for both.
        <div className={cn(draft && 'mt-3 short-phone:hidden lg:mt-6')}>
          {!showCard ? (
            <button
              type="button"
              onClick={() => setPlanAsked(true)}
              className={cn(
                'h-11 text-[13px] font-medium text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground lg:text-[15px]',
                !draft && 'lg:-mt-3'
              )}
            >
              {t.dashboard.firstStep.plan}
            </button>
          ) : (
            <PlanGeneratorCard
              onGenerated={refreshPlan}
              onManual={() => setEditorOpen(true)}
              autoFocus={planAsked}
            />
          )}
        </div>
      )
    }

    // ── Has active plan → today slice + expandable full week ──────────────
    return (
      <>
        <TodayPlanCard
          info={info}
          doneToday={doneToday}
          onExpand={() => setSheetOpen(true)}
          // The same workout is already going on: the banner above goes back to it.
          onStartTraining={activeSession ? undefined : openTraining}
          startBlocked={startBlocked}
          // A running workout takes the row's place where there is no room for both.
          className={cn(draft && 'short-phone:hidden')}
        />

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
      </>
    )
  }

  return (
    <>
      <div className={cn('flex flex-col', className)}>
        {activeSession && !trainingOpen && (
          <ActiveSessionBanner
            startedAt={activeSession.startedAt}
            dayName={activeSession.dayName}
            onResume={openTraining}
          />
        )}
        {content()}
        <PlanEditor open={editorOpen} onOpenChange={setEditorOpen} onCreated={refreshPlan} />
      </div>

      {/* Beside the plan, not inside it: it stays as it is when the plan changes or goes away. */}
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
              if (!loadTrainingSession({ userId: userId ?? '', planId: opened.planId, dayId: '', date })) {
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
