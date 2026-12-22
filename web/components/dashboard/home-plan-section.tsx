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
import {
  loadTrainingSession,
  type TrainingSession,
} from '@/lib/training/session-state'
import { getTodayDate, toLocalDateStr } from '@/lib/utils/date'
import { moveTrainingDraft, moveTrainingDraftToPlan } from '@/lib/utils/training-draft-day'
import { cn } from '@/lib/utils'
import { LoadFailed } from '@/components/ui/load-failed'
import { ActiveSessionBanner } from '@/components/dashboard/active-session-banner'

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
 * The collapsed home view stays short (just today); the full week only appears
 * after the user taps to expand.
 */
export function HomePlanSection({
  info: latestInfo,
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
  const [activeSession, setActiveSession] = useState<TrainingSession | null>(null)
  // What the training screen was opened on. It stays open on that, whatever a
  // later read of the plan finds, and may be on an earlier day's workout.
  const [opened, setOpened] = useState<{ info: TodayWorkoutInfo; dayName?: string } | null>(null)
  const info = trainingOpen && opened ? opened.info : latestInfo
  const sessionDate = useRef(getTodayDate())
  const draftPlan = useRef<string | undefined>(undefined)
  // Start would open the unfinished workout, so it is not offered for another
  // plan day, nor for the same one when the workout is from an earlier date.
  const startBlocked =
    activeSession !== null &&
    (activeSession.dayName !== info?.todayDay?.name ||
      toLocalDateStr(activeSession.startedAt) < getTodayDate())
  const openTraining = () => {
    // Midnight may have passed moments ago, before the page has turned the day.
    if (activeSession && userId && info?.plan) {
      moveTrainingDraft({ userId, planId: info.plan.id, from: sessionDate.current, to: getTodayDate() })
    }
    setOpened({ info, dayName: activeSession?.dayName ?? info?.todayDay?.name })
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
    if (trainingOpen) {
      setActiveSession(null)
      return
    }
    if (!userId || !info?.plan) {
      setActiveSession(null)
      return
    }
    // The same lookup the training screen uses, so the banner offers exactly
    // the draft that Resume will open.
    sessionDate.current = getTodayDate()
    const date = sessionDate.current
    if (draftPlan.current) {
      moveTrainingDraftToPlan({ userId, date, fromPlan: draftPlan.current, toPlan: info.plan.id })
    }
    draftPlan.current = info.plan.id
    setActiveSession(
      loadTrainingSession({ userId, planId: info.plan.id, dayId: '', date })
    )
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

  // ── Not read → never offer a new plan ───────────────────────────────────
  if (!info && onRetry) {
    return (
      <LoadFailed
        message={t.common.loadFailed.plan}
        onRetry={onRetry}
        retrying={retrying}
        className={cn('border-t-2 border-foreground py-2 lg:border-0 lg:py-0', className)}
      />
    )
  }

  // Once shown the card stays: `quiet` can come back (the first log is undone, a
  // failed week is read after all), and the card holds what the user typed.
  const showCard = !info && (!quiet || planAsked || cardShown)
  if (showCard && !cardShown) setCardShown(true)

  // ── No active plan → create surface ─────────────────────────────────────
  if (!info) {
    return (
      <div className={className}>
        {!showCard ? (
          <button
            type="button"
            onClick={() => setPlanAsked(true)}
            className="h-11 text-[13px] font-medium text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground lg:-mt-3 lg:text-[15px]"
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
        <PlanEditor open={editorOpen} onOpenChange={setEditorOpen} onCreated={refreshPlan} />
      </div>
    )
  }

  // ── Has active plan → today slice + expandable full week ────────────────
  return (
    <div className={cn('flex flex-col', className)}>
      {activeSession && !trainingOpen && (
        <ActiveSessionBanner
          startedAt={activeSession.startedAt}
          dayName={activeSession.dayName}
          onResume={openTraining}
        />
      )}

      <TodayPlanCard
        info={info}
        doneToday={doneToday}
        onExpand={() => setSheetOpen(true)}
        onStartTraining={openTraining}
        startBlocked={startBlocked}
        // A running workout takes the row's place where there is no room for both.
        className={cn(activeSession && !trainingOpen && 'short-phone:hidden')}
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

      <PlanEditor open={editorOpen} onOpenChange={setEditorOpen} onCreated={refreshPlan} />

      <AnimatePresence>
        {trainingOpen && info?.plan && info?.todayDay && (
          <TrainingMode
            planId={info.plan.id}
            userId={userId ?? ''}
            day={{
              name: info.todayDay.name,
              rest_day: info.todayDay.isRestDay,
              exercises: info.exercises.map((e) => ({
                name: e.exerciseName,
                sets: e.sets ?? null,
                reps_min: e.repsMin ?? null,
                reps_max: e.repsMax ?? null,
                weight: e.weight ?? null,
              })),
            } as PlanDay}
            onClose={() => {
              setTrainingOpen(false)
              // Discarded: a plan that could not be read may have been kept only for it.
              const date = getTodayDate()
              if (!loadTrainingSession({ userId: userId ?? '', planId: info.plan!.id, dayId: '', date })) {
                onRetry?.()
              }
            }}
            onFinish={() => {
              setTrainingOpen(false)
              toast({
                title: 'Workout saved',
                description: `${opened?.dayName ?? 'Workout'} is in today's Record.`,
              })
              // The finished workout is a new log that only the server has.
              onLogged?.()
            }}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
