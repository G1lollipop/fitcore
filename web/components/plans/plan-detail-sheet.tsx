'use client'

import {
  Check,
  ChevronLeft,
  ChevronRight,
  GripVertical,
  Loader2,
  Moon,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react'
import { useState } from 'react'
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { updatePlanStructure } from '@/app/actions/plans'
import { getTodayDate, weekdayIndex } from '@/lib/utils/date'
import { previewWorkoutPlan } from '@/app/actions/generatePlan'
import { type PlanPreviewPayload } from '@/lib/plans/types'
import { rowsToStructure, structureToRows } from '@/lib/plans/editor-rows'
import { useDragReorder, usePlanRows } from './use-plan-rows'

/** Minimal shape needed to open the detail sheet for a plan. */
export interface DetailPlan {
  id: string
  name: string
  description?: string | null
  structure?: unknown
}

/**
 * 0 = Mon … 6 = Sun, matching the stored 7-day array order. The weekday of the
 * app's calendar day — the same one the server uses to pick today's workout —
 * not of the browser's clock.
 */
function todayWeekdayIndex(): number {
  return weekdayIndex(getTodayDate())
}

interface PlanDetailSheetProps {
  plan?: DetailPlan | null
  onOpenChange: (open: boolean) => void
  /** Fired after the plan structure is saved or AI-adjusted. */
  onSaved: () => void
  /** Optional delete/replace affordance — when provided, a delete button shows. */
  onDelete?: () => void
  /** Whether a delete is in flight (disables the sheet + shows a spinner). */
  deleting?: boolean
  /** Optional AI-generated plan preview for the review-and-confirm flow. */
  preview?: PlanPreviewPayload | null
  /** Fired when the user applies a preview. The parent persists it. */
  onConfirm?: (preview: PlanPreviewPayload) => void
  /** Whether apply is in flight. */
  confirming?: boolean
}

/**
 * Full-plan detail sheet with a two-level master → detail flow:
 *
 * - Level 1 (week overview): today's workout is surfaced at the top, followed
 *   by a compact AI-adjust trigger and a glanceable list of the 7 days
 *   (Mon→Sun). Tapping a day drills into it.
 * - Level 2 (single-day editor): a focused editor for the selected day only
 *   (rename, toggle rest, add/remove/reorder + edit exercises). Exercises are
 *   reordered by dragging the grip handle.
 *
 * Both levels edit the same shared `days` state, so navigating between them
 * never loses unsaved edits. Saving writes `workout_plans.structure` and lets
 * the caller refresh both the plans list and the dashboard "today" card.
 */
export function PlanDetailSheet({
  plan,
  onOpenChange,
  onSaved,
  onDelete,
  deleting = false,
  preview,
  onConfirm,
  confirming = false,
}: PlanDetailSheetProps) {
  const t = useT()
  const { toast } = useToast()
  const weekdays = t.training.calendar.weekDaysMonFirst

  const {
    days,
    setDays,
    patchDay,
    toggleRest,
    patchExercise,
    addExercise,
    removeExercise,
    moveExercise,
  } = usePlanRows(() => [])
  const [saving, setSaving] = useState(false)
  const [instruction, setInstruction] = useState('')
  const [adjusting, setAdjusting] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const [selectedDayIdx, setSelectedDayIdx] = useState<number | null>(null)
  const { overKey: dragOverIdx, resetDrag, itemProps } = useDragReorder<number>()

  // Local preview state lets the user iterate with "Ask AI to adjust" without
  // forcing the parent to re-render for every regeneration.
  const [localPreview, setLocalPreview] = useState<PlanPreviewPayload | null>(null)
  const isPreview = localPreview !== null

  // Sync local preview with the external preview prop at render time.
  const previewKey = preview ? `preview:${preview.name}` : null
  const [syncedPreviewKey, setSyncedPreviewKey] = useState<string | null>(null)
  if (previewKey !== syncedPreviewKey) {
    setSyncedPreviewKey(previewKey)
    setLocalPreview(preview ?? null)
  }

  // A preview lasts for one opening: once the parent closes the sheet (plan
  // applied, Escape, X), drop it, or it would hold the sheet open.
  if (!plan && !preview && localPreview) setLocalPreview(null)

  // Seed editable state whenever the source plan or preview changes.
  // When a preview is active it takes precedence, so the sheet shows the
  // generated plan instead of the original one being edited. Previews are
  // told apart by object, since an adjusted plan often keeps its name.
  const sourceKey = localPreview ?? plan?.id ?? null
  const [seededKey, setSeededKey] = useState<PlanPreviewPayload | string | null>(null)
  if (sourceKey && sourceKey !== seededKey) {
    setSeededKey(sourceKey)
    if (localPreview) {
      setDays(structureToRows({ days: localPreview.days }))
    } else if (plan) {
      setDays(structureToRows(plan.structure))
    } else {
      setDays([])
    }
    setInstruction('')
    setAiOpen(false)
    setSelectedDayIdx(null)
    resetDrag()
  }

  const busy = saving || adjusting || deleting || confirming

  const handleSave = async () => {
    if (!plan) return
    setSaving(true)
    try {
      const res = await updatePlanStructure(plan.id, rowsToStructure(days, 'null'))
      if (res.success) {
        toast({ title: t.plans.detail.saved })
        onSaved()
        onOpenChange(false)
      } else {
        const err = (res as { error?: unknown }).error
        toast({
          variant: 'destructive',
          title: t.plans.detail.saveFailed,
          description: typeof err === 'string' ? tError(t, err) : t.plans.list.tryLater,
        })
      }
    } finally {
      setSaving(false)
    }
  }

  const handleAdjust = async () => {
    const text = instruction.trim()
    if (!text || busy) return
    setAdjusting(true)
    try {
      const res = await previewWorkoutPlan({ instruction: text })
      if (res.success && 'data' in res && res.data) {
        setLocalPreview(res.data as PlanPreviewPayload)
        setInstruction('')
        setAiOpen(false)
        toast({ title: t.plans.detail.previewGenerated })
      } else {
        const err = (res as { error?: unknown }).error
        toast({
          variant: 'destructive',
          title: t.plans.detail.aiFailed,
          description: typeof err === 'string' ? tError(t, err) : t.plans.list.tryLater,
        })
      }
    } catch (e) {
      console.error('[PlanDetailSheet] previewWorkoutPlan threw:', e)
      toast({
        variant: 'destructive',
        title: t.plans.detail.aiFailed,
        description: t.plans.list.tryLater,
      })
    } finally {
      setAdjusting(false)
    }
  }

  const handleConfirm = async () => {
    if (!localPreview) return
    const structure = rowsToStructure(days, 'null')
    const updated: PlanPreviewPayload = {
      ...localPreview,
      days: structure.days,
      frequency_per_week: structure.days.filter((d) => !d.rest_day).length,
    }
    onConfirm?.(updated)
  }

  const handleDiscard = () => {
    if (plan) {
      setLocalPreview(null)
    } else {
      onOpenChange(false)
    }
  }

  const selectedDay = selectedDayIdx != null ? days[selectedDayIdx] : undefined
  const todayIdx = todayWeekdayIndex()
  const todayDay = days[todayIdx]

  return (
    <Sheet open={plan != null || localPreview != null} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <SheetContent side="right" className="w-full bg-background p-0 sm:max-w-lg">
        <SheetHeader className="border-b border-border bg-card py-4 pl-5">
          <SheetTitle className="font-display text-base leading-snug">
            {isPreview ? t.plans.detail.reviewTitle : plan?.name || t.plans.detail.title}
          </SheetTitle>
          <SheetDescription className="text-xs">
            {isPreview ? t.plans.detail.reviewSubtitle : t.plans.detail.subtitle}
          </SheetDescription>
        </SheetHeader>

        {selectedDay && selectedDayIdx != null ? (
          /* ── Level 2: single-day editor ─────────────────────────────── */
          <SheetBody className="space-y-5 px-5 pt-5">
            <button
              type="button"
              onClick={() => setSelectedDayIdx(null)}
              className="-my-2 -ml-2 inline-flex h-11 items-center gap-1 rounded-lg px-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            >
              <ChevronLeft size={16} />
              {t.plans.detail.back}
            </button>

            <div className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm font-semibold text-primary">
                  {weekdays[selectedDayIdx]}
                </span>
                <label className="-my-2 flex h-11 items-center gap-2 text-sm font-medium text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={selectedDay.rest}
                    onChange={() => toggleRest(selectedDayIdx)}
                    className="size-5 accent-primary"
                  />
                  {t.plans.detail.restDay}
                </label>
              </div>
              <Input
                value={selectedDay.name}
                onChange={(e) => patchDay(selectedDayIdx, { name: e.target.value })}
                placeholder={t.plans.detail.dayNamePlaceholder}
                disabled={selectedDay.rest}
                className="h-11 text-base"
              />
            </div>

            {selectedDay.rest ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-secondary/30 px-4 py-10 text-center">
                <Moon size={22} className="text-muted-foreground" />
                <p className="text-sm font-medium text-muted-foreground">{t.plans.detail.restDay}</p>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="px-0.5 text-xs font-medium text-muted-foreground">
                  {t.plans.detail.dragToReorder}
                </p>
                {selectedDay.exercises.map((ex, exIdx) => (
                  <div
                    key={exIdx}
                    {...itemProps(exIdx, exIdx, (from, to) => moveExercise(selectedDayIdx, from, to))}
                    className={cn(
                      'rounded-xl border border-border bg-card p-3 transition-colors',
                      dragOverIdx === exIdx && 'border-primary/60 bg-primary/5'
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label={t.plans.detail.dragToReorder}
                        className="-ml-1.5 flex h-11 w-7 shrink-0 cursor-grab items-center justify-center rounded-lg text-muted-foreground active:cursor-grabbing"
                      >
                        <GripVertical size={16} />
                      </button>
                      <Input
                        value={ex.name}
                        onChange={(e) => patchExercise(selectedDayIdx, exIdx, { name: e.target.value })}
                        placeholder={t.plans.detail.exercisePlaceholder}
                        className="h-11 flex-1 text-base"
                      />
                      <button
                        type="button"
                        onClick={() => removeExercise(selectedDayIdx, exIdx)}
                        aria-label={t.common.delete}
                        className="flex h-11 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                    <div className="mt-2.5 flex items-end gap-2">
                      <div className="flex flex-col items-center gap-1">
                        <label className="text-[11px] font-medium text-muted-foreground">
                          {t.plans.detail.setsShort}
                        </label>
                        <Input
                          value={ex.sets}
                          onChange={(e) => patchExercise(selectedDayIdx, exIdx, { sets: e.target.value })}
                          type="number"
                          inputMode="numeric"
                          aria-label={t.plans.detail.setsShort}
                          className="w-14 px-1 text-center"
                        />
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col items-center gap-1">
                        <label className="text-[11px] font-medium text-muted-foreground">
                          {t.plans.detail.repsShort}
                        </label>
                        <div className="flex w-full items-center gap-1.5">
                          <Input
                            value={ex.repsMin}
                            onChange={(e) => patchExercise(selectedDayIdx, exIdx, { repsMin: e.target.value })}
                            type="number"
                            inputMode="numeric"
                            aria-label={t.plans.detail.repsShort}
                            className="flex-1 px-1 text-center"
                          />
                          <span className="text-xs text-muted-foreground">-</span>
                          <Input
                            value={ex.repsMax}
                            onChange={(e) => patchExercise(selectedDayIdx, exIdx, { repsMax: e.target.value })}
                            type="number"
                            inputMode="numeric"
                            aria-label={t.plans.detail.repsShort}
                            className="flex-1 px-1 text-center"
                          />
                        </div>
                      </div>
                      <div className="flex flex-col items-center gap-1">
                        <label className="text-[11px] font-medium text-muted-foreground">
                          {t.plans.detail.weightShort}
                        </label>
                        <Input
                          value={ex.weight}
                          onChange={(e) => patchExercise(selectedDayIdx, exIdx, { weight: e.target.value })}
                          type="number"
                          inputMode="decimal"
                          aria-label={t.plans.detail.weightShort}
                          placeholder={t.plans.detail.weightPlaceholder}
                          className="w-18 px-1 text-center"
                        />
                      </div>
                    </div>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => addExercise(selectedDayIdx)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border py-3 text-sm font-medium text-primary transition-colors hover:bg-primary/5"
                >
                  <Plus size={16} />
                  {t.plans.detail.addExercise}
                </button>
              </div>
            )}

            <PlanSheetActions
              isPreview={isPreview}
              busy={busy}
              saving={saving}
              confirming={confirming}
              onConfirm={handleConfirm}
              onDiscard={handleDiscard}
              onSave={handleSave}
              t={t}
            />
          </SheetBody>
        ) : (
          /* ── Level 1: week overview ─────────────────────────────────── */
          <SheetBody className="space-y-5 px-5 pt-5">
            {/* Today's workout */}
            <div className="rounded-xl border border-border bg-card p-3.5">
              <p className="text-xs font-semibold text-muted-foreground">
                {t.plans.detail.todayWorkout}
              </p>
              {todayDay?.rest || !todayDay || todayDay.exercises.length === 0 ? (
                <div className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">
                  <Moon size={16} />
                  <span>{t.plans.detail.todayRest}</span>
                </div>
              ) : (
                <div className="mt-2 space-y-1">
                  <p className="text-sm font-semibold text-foreground">
                    {todayDay.name.trim() || t.plans.detail.dayNamePlaceholder}
                  </p>
                  <ul className="space-y-0.5">
                    {todayDay.exercises.map((ex, i) => (
                      <li key={i} className="truncate text-xs text-muted-foreground">
                        {ex.name.trim() || t.plans.detail.exercisePlaceholder}
                        {ex.sets && ex.repsMin && ex.repsMax
                          ? ` · ${ex.sets}×${ex.repsMin}-${ex.repsMax}`
                          : ex.sets
                            ? ` · ${ex.sets} ${t.plans.detail.setsShort.toLowerCase()}`
                            : null}
                        {ex.weight ? ` · ${ex.weight}${t.plans.detail.weightShort}` : null}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* AI adjust trigger */}
            {!aiOpen ? (
              <button
                type="button"
                onClick={() => setAiOpen(true)}
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border min-h-11 text-sm font-medium text-primary transition-colors hover:bg-primary/5 disabled:opacity-50"
              >
                <Sparkles size={14} />
                {t.plans.detail.aiAdjustTrigger}
              </button>
            ) : (
              <div className="rounded-xl border border-border bg-card p-3">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/15 text-primary">
                    <Wand2 size={13} />
                  </span>
                  <p className="text-xs font-semibold text-foreground">{t.plans.detail.aiTitle}</p>
                </div>
                <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                  <div className="flex flex-1 items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-2 focus-within:border-primary/60">
                    <Sparkles size={14} className="shrink-0 text-primary" aria-hidden />
                    <input
                      type="text"
                      value={instruction}
                      onChange={(e) => setInstruction(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleAdjust()
                      }}
                      disabled={busy}
                      placeholder={t.plans.detail.aiPlaceholder}
                      className="h-7 min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground md:text-sm disabled:opacity-60"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      onClick={() => setAiOpen(false)}
                      disabled={busy}
                      variant="ghost"
                      size="sm"
                    >
                      {t.common.cancel}
                    </Button>
                    <Button
                      type="button"
                      onClick={handleAdjust}
                      disabled={busy || !instruction.trim()}
                      size="sm"
                      className="gap-1.5"
                    >
                      {adjusting ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />}
                      {adjusting ? t.plans.detail.aiAdjusting : t.plans.detail.aiAdjust}
                    </Button>
                  </div>
                </div>
              </div>
            )}

            {/* Week overview: one tappable row per day */}
            <div className="space-y-1">
              <p className="text-sm font-semibold text-foreground">
                {t.plans.detail.weekOverview}
              </p>
              <p className="pb-1 text-xs text-muted-foreground">
                {t.plans.detail.tapDayHint}
              </p>
              <div className="space-y-2">
                {days.map((day, dayIdx) => {
                  const count = day.exercises.filter((e) => e.name.trim()).length
                  const preview = day.exercises
                    .map((e) => e.name.trim())
                    .filter(Boolean)
                    .slice(0, 3)
                    .join(', ')
                  return (
                    <button
                      key={dayIdx}
                      type="button"
                      onClick={() => setSelectedDayIdx(dayIdx)}
                      aria-label={t.plans.detail.editDayAria(day.name || weekdays[dayIdx]!)}
                      className={cn(
                        'flex min-h-[56px] w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors',
                        day.rest
                          ? 'border-border bg-secondary/30 hover:bg-secondary/50'
                          : 'border-border bg-card hover:border-primary/40 hover:bg-card/80'
                      )}
                    >
                      <span
                        className={cn(
                          'w-9 shrink-0 text-xs font-semibold',
                          day.rest ? 'text-muted-foreground' : 'text-primary'
                        )}
                      >
                        {weekdays[dayIdx]}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-foreground">
                          {day.rest
                            ? t.plans.detail.restDay
                            : day.name.trim() || t.plans.detail.dayNamePlaceholder}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {day.rest ? (
                            <span className="inline-flex items-center gap-1">
                              <Moon size={11} />
                              {t.plans.detail.restDay}
                            </span>
                          ) : count > 0 ? (
                            preview || t.plans.detail.exercisesCount(count)
                          ) : (
                            t.plans.detail.noExercises
                          )}
                        </p>
                      </div>
                      {!day.rest && count > 0 && (
                        <span className="shrink-0 rounded-full bg-secondary px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
                          {t.plans.detail.exercisesCount(count)}
                        </span>
                      )}
                      <ChevronRight size={18} className="shrink-0 text-muted-foreground" />
                    </button>
                  )
                })}
              </div>
            </div>

            {!isPreview && onDelete && (
              <Button
                type="button"
                onClick={onDelete}
                disabled={busy}
                variant="ghost"
                className="w-full gap-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                {deleting ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
                {deleting ? t.plans.detail.deleting : t.plans.detail.deletePlan}
              </Button>
            )}

            <PlanSheetActions
              isPreview={isPreview}
              busy={busy}
              saving={saving}
              confirming={confirming}
              onConfirm={handleConfirm}
              onDiscard={handleDiscard}
              onSave={handleSave}
              t={t}
            />
          </SheetBody>
        )}
      </SheetContent>
    </Sheet>
  )
}

interface PlanSheetActionsProps {
  isPreview: boolean
  busy: boolean
  saving: boolean
  confirming: boolean
  onConfirm: () => void
  onDiscard: () => void
  onSave: () => void
  t: ReturnType<typeof useT>
}

/** Save / apply bar, pinned to the bottom of the sheet's scroll area. */
function PlanSheetActions({
  isPreview,
  busy,
  saving,
  confirming,
  onConfirm,
  onDiscard,
  onSave,
  t,
}: PlanSheetActionsProps) {
  if (isPreview) {
    return (
      <div className="sticky bottom-0 z-10 -mx-5 border-t border-border bg-card px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] space-y-2">
        <Button onClick={onConfirm} disabled={busy} className="w-full gap-2">
          {confirming ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
          {confirming ? t.plans.detail.applying : t.plans.detail.applyPlan}
        </Button>
        <Button
          type="button"
          onClick={onDiscard}
          disabled={busy}
          variant="outline"
          className="w-full"
        >
          {t.plans.detail.discard}
        </Button>
      </div>
    )
  }
  return (
    <div className="sticky bottom-0 z-10 -mx-5 border-t border-border bg-card px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
      <Button onClick={onSave} disabled={busy} className="w-full gap-2">
        {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
        {saving ? t.plans.detail.saving : t.plans.detail.save}
      </Button>
    </div>
  )
}
