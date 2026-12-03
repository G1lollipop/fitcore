'use client'

import { useCallback, useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AnimatePresence } from 'framer-motion'
import { getCurrentPlanLight, deletePlan } from '@/app/actions/plans'
import { confirmWorkoutPlan } from '@/app/actions/generatePlan'
import { DASHBOARD_KEY } from '@/lib/queries/dashboard'
import type { PlanPreviewPayload, PlanDay } from '@/lib/plans/types'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import type { TodayWorkoutInfo, WorkoutLogItem } from '@/app/actions/types'
import { TodayPlanCard } from '@/components/dashboard/today-plan-card'
import { PlanGeneratorCard } from '@/components/plans/plan-generator-card'
import { PlanEditor } from '@/components/plans/plan-editor'
import { PlanDetailSheet, type DetailPlan } from '@/components/plans/plan-detail-sheet'
import { TrainingMode } from '@/components/training/training-mode'
import {
  findResumableTrainingSession,
  type TrainingSession,
} from '@/lib/training/session-state'
import { getTodayDate } from '@/lib/utils/date'
import { ActiveSessionBanner } from '@/components/dashboard/active-session-banner'

/** Loose shape for the active plan row (body lives in `structure`). */
interface PlanRow {
  id: string
  name: string
  description?: string | null
  structure?: unknown
}

interface HomePlanSectionProps {
  /** Today's workout slice from the dashboard payload (null → no active plan). */
  info: TodayWorkoutInfo
  /** Today's logged workouts, to tell whether today's plan day is done. */
  todayWorkoutLogs?: WorkoutLogItem[]
  userId?: string
  /** Refresh dashboard after a successful batch log from the today card. */
  onLogged?: () => void
  className?: string
}

/**
 * The single-plan surface on the home tab (folded in from the retired Plans tab).
 *
 * - **No active plan** → a compact "create your plan" card: AI generate
 *   (auto-activates) with a manual-create fallback.
 * - **Has active plan** → the compact today slice ({@link TodayPlanCard}); tapping
 *   it expands to the full-week {@link PlanDetailSheet} (view all 7 days, inline
 *   edit, "let AI adjust", and delete/replace).
 *
 * The collapsed home view stays short (just today); the full week only appears
 * after the user taps to expand.
 */
export function HomePlanSection({ info, todayWorkoutLogs, userId, onLogged, className }: HomePlanSectionProps) {
  const t = useT()
  const qc = useQueryClient()
  const { toast } = useToast()
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const [trainingOpen, setTrainingOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmingPlan, setConfirmingPlan] = useState(false)
  const [activeSession, setActiveSession] = useState<TrainingSession | null>(null)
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
    // the draft that Resume will open (including one from before the app's
    // time zone changed).
    const found = findResumableTrainingSession({
      userId,
      planId: info.plan.id,
      dayId: '',
      date: getTodayDate(),
    })
    setActiveSession(found?.session ?? null)
  }, [trainingOpen, userId, info])

  // Full active-plan structure (needed for the expanded sheet). The dashboard
  // payload only carries today's slice, so we fetch the whole plan separately.
  const { data: currentPlan } = useQuery({
    queryKey: ['plans'],
    queryFn: async () => {
      const res = await getCurrentPlanLight()
      return res.success && res.data ? (res.data.plan as PlanRow) : null
    },
    enabled: !!userId,
  })

  // Refresh both the plan cache (this section) and the dashboard payload (the
  // today card + rings) whenever the active plan changes.
  const refreshPlan = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ['plans'] })
    void qc.invalidateQueries({ queryKey: DASHBOARD_KEY })
  }, [qc])

  const detailPlan: DetailPlan | null = currentPlan
    ? {
        id: currentPlan.id,
        name: currentPlan.name,
        description: currentPlan.description,
        structure: currentPlan.structure,
      }
    : null

  const handleDelete = useCallback(async () => {
    if (!currentPlan || deleting) return
    if (!confirm(t.plans.list.confirmDelete)) return
    setDeleting(true)
    try {
      const res = await deletePlan(currentPlan.id)
      if (res.success) {
        setSheetOpen(false)
        refreshPlan()
        toast({ title: t.plans.list.deleteSuccess, description: t.plans.list.deleteSuccessDesc })
      } else {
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
        const res = await confirmWorkoutPlan(preview)
        if (res.success && 'data' in res && res.data) {
          toast({ title: t.plans.detail.applied })
          setSheetOpen(false)
          refreshPlan()
        } else {
          const err = (res as { error?: unknown }).error
          toast({
            variant: 'destructive',
            title: t.plans.detail.applyFailed,
            description: typeof err === 'string' ? tError(t, err) : t.plans.list.tryLater,
          })
        }
      } finally {
        setConfirmingPlan(false)
      }
    },
    [refreshPlan, t, toast]
  )

  // ── No active plan → create surface ─────────────────────────────────────
  if (!info) {
    return (
      <div className={className}>
        <PlanGeneratorCard onGenerated={refreshPlan} onManual={() => setEditorOpen(true)} />
        <PlanEditor open={editorOpen} onOpenChange={setEditorOpen} onCreated={refreshPlan} />
      </div>
    )
  }

  // ── Has active plan → today slice + expandable full week ────────────────
  return (
    <div className={className}>
      {activeSession && !trainingOpen && (
        <ActiveSessionBanner
          startedAt={activeSession.startedAt}
          dayName={activeSession.dayName}
          onResume={() => setTrainingOpen(true)}
        />
      )}

      <TodayPlanCard
        info={info}
        doneToday={doneToday}
        userId={userId}
        onLogged={onLogged}
        onExpand={() => setSheetOpen(true)}
        onStartTraining={() => setTrainingOpen(true)}
        onCreate={() => setEditorOpen(true)}
      />

      <PlanDetailSheet
        plan={sheetOpen ? detailPlan : null}
        onOpenChange={setSheetOpen}
        onSaved={refreshPlan}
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
                name: e.text,
                sets: e.sets ?? null,
                reps_min: e.repsMin ?? null,
                reps_max: e.repsMax ?? null,
                weight: e.weight ?? null,
              })),
            } as PlanDay}
            onClose={() => setTrainingOpen(false)}
            onFinish={() => {
              setTrainingOpen(false)
              toast({
                title: 'Workout saved',
                description: `${info.todayDay?.name ?? 'Workout'} is in today's Record.`,
              })
              refreshPlan()
              // The finished workout is a new log: refresh Today's totals and
              // the Record tab like every other logging surface does.
              onLogged?.()
            }}
          />
        )}
      </AnimatePresence>
    </div>
  )
}
