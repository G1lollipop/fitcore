'use client'

import { ChevronDown, Loader2 } from 'lucide-react'
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
import { TRAINING_LIMITS } from '@/lib/training/limits'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { settle } from '@/lib/utils/settle'
import { isDemoLimit } from '@/lib/errors'
import { DemoSignUp } from '@/components/demo/sign-up'
import { updatePlanStructure } from '@/app/actions/plans'
import { getTodayDate, weekdayIndex } from '@/lib/utils/date'
import { previewWorkoutPlan } from '@/app/actions/generatePlan'
import { planChanges } from '@/lib/plans/plan-changes'
import {
  isSameVersion,
  normalizePlanStructure,
  type NoPlan,
  type PlanNotes as Notes,
  type PlanPreviewPayload,
  type PlanStructure,
  type PlanVersion,
} from '@/lib/plans/types'
import { rowsToStructure, structureToRows, type DayRow } from '@/lib/plans/editor-rows'
import { useGymUnit } from '@/components/units/units-context'
import { numbers, PlanChangeList } from './plan-change-list'
import { NoPlanMessage, PlanNotes } from './plan-notes'
import { PlanRequestField } from './plan-request-field'
import {
  ExerciseFields,
  isRequestTooLong,
  PlanSheetFooter,
  RestToggle,
} from './plan-sheet-parts'
import { useDragReorder, usePlanRows, useRowCheck } from './use-plan-rows'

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

/** What saving these rows would write, to tell whether anything was changed. */
const savedForm = (rows: DayRow[]) => JSON.stringify(rowsToStructure(rows, 'null'))

interface PlanDetailSheetProps {
  plan?: DetailPlan | null
  onOpenChange: (open: boolean) => void
  /** Fired with the new days after they are saved. */
  onSaved: (structure: PlanStructure) => void
  /** Optional delete/replace affordance — when provided, a delete button shows. */
  onDelete?: () => void
  /** Whether a delete is in flight (disables the sheet + shows a spinner). */
  deleting?: boolean
  /** Optional AI-generated plan preview for the review-and-confirm flow. */
  preview?: PlanPreviewPayload | null
  /** Fired when the user applies a preview, with the version of the plan it was made from. */
  onConfirm?: (preview: PlanPreviewPayload, before: PlanVersion | null) => void
  /** The plan before the last applied change, while it can still be brought back. */
  previousVersion?: () => PlanVersion | null
  /** Whether apply is in flight. */
  confirming?: boolean
}

/** How the last request ended. Said in the sheet and not in a toast, which would cover the title or Apply. */
interface Outcome {
  title: string
  detail?: string
  failed?: boolean
  /** A guest has no AI actions left: signing up is the way on. */
  demoOver?: boolean
  notes?: Notes
  /** Nothing was asked of the plan; said with the way to where it belongs. */
  noPlan?: { reason: Exclude<NoPlan, { kind: 'undo' }>; request: string }
}

/** What is in the sheet. While it closes there is no plan any more, so it stays as it was last. */
const Content = memo(
  ({ children }: { open: boolean; children: ReactNode }) => children,
  (_, next) => !next.open
)
Content.displayName = 'Content'

/**
 * The whole week as seven ruled lines, Monday to Sunday. Under it stays the field to
 * change the plan in words, and Save or Apply once there is something to save.
 * Tapping a line opens that day in place, for exact edits.
 *
 * All lines edit the same `days` state, so opening another day never loses
 * unsaved edits. Saving writes `workout_plans.structure` and lets the caller
 * refresh both the plans list and the dashboard "today" card.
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
  previousVersion,
}: PlanDetailSheetProps) {
  const t = useT()
  const { toast } = useToast()
  const gym = useGymUnit()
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
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const statusRef = useRef<HTMLDivElement>(null)
  // The answer is at the top of the week, which may be scrolled away.
  useEffect(() => {
    if (outcome) statusRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [outcome])
  const [openDay, setOpenDay] = useState<number | null>(null)
  const drag = useDragReorder<string>()

  // Local preview state lets the user iterate with several requests without
  // forcing the parent to re-render for every regeneration.
  const [localPreview, setLocalPreview] = useState<PlanPreviewPayload | null>(null)
  const isPreview = localPreview !== null
  // The plan an adjustment started from. Not read from `plan`: that becomes the
  // new plan when applying worked but its answer was lost.
  const [before, setBefore] = useState<PlanVersion | null>(null)
  // The requests of this review, each with the preview it was made on (`null`: the
  // saved plan), for "make that 95" and for "undo that".
  const [steps, setSteps] = useState<{ request: string; from: PlanPreviewPayload | null }[]>([])
  const changes = useMemo(
    () =>
      isPreview && before ? planChanges(before.days, rowsToStructure(days, 'null').days) : null,
    [isPreview, before, days]
  )
  // The same week the server compares with: the one that would be replaced.
  const { problems, listRef, check, reset: resetCheck } = useRowCheck(
    days,
    isPreview ? before?.days : normalizePlanStructure(plan?.structure).days
  )
  /** False, with the day open and the reason in it, when a row cannot be saved. */
  const rowsFit = () => {
    const wrong = check()
    if (wrong !== null) setOpenDay(wrong)
    return wrong === null
  }
  const changedDays = changes?.filter(Boolean).length ?? 0
  const newName = localPreview && before && localPreview.name !== before.name ? localPreview.name : null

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
  // Closing the sheet forgets the source, so the next opening starts from the
  // plan as saved, not from changes that were dropped.
  const [seededKey, setSeededKey] = useState<PlanPreviewPayload | string | null>(null)
  const [original, setOriginal] = useState<DayRow[]>([])
  if (!sourceKey && seededKey) {
    setSeededKey(null)
    setOutcome(null)
  }
  if (sourceKey && sourceKey !== seededKey) {
    setSeededKey(sourceKey)
    const rows = structureToRows(localPreview ? { days: localPreview.days } : plan?.structure)
    setDays(rows)
    setOriginal(rows)
    setInstruction('')
    setOpenDay(null)
    resetCheck()
    drag.resetDrag()
  }
  if (!localPreview && steps.length) setSteps([])

  // The same plan can get other days under the open sheet, by an Undo for example.
  // Show those, unless they would take the place of the user's own edits.
  const saved = plan && !localPreview && seededKey === plan.id ? plan.structure : null
  const [seededStructure, setSeededStructure] = useState<unknown>(null)
  if (saved && saved !== seededStructure) {
    setSeededStructure(saved)
    const rows = structureToRows(saved)
    if (savedForm(rows) !== savedForm(original) && savedForm(days) === savedForm(original)) {
      setDays(rows)
      setOriginal(rows)
    }
  }

  const tooLong = isRequestTooLong(instruction)
  const busy = saving || adjusting || deleting || confirming

  const edited = savedForm(days) !== savedForm(original)

  /** True when nothing would be lost, or the user agrees to lose it. */
  const mayDropChanges = () => !edited || confirm(t.plans.detail.unsavedConfirm)

  /** Take back the last request of this review, or all; without one, the last applied change. */
  const goBack = (current: PlanVersion, all: boolean) => {
    const from = all ? null : (steps.at(-1)?.from ?? null)
    if (localPreview) {
      setLocalPreview(from && { ...from })
      setSteps(from ? steps.slice(0, -1) : [])
      setInstruction('')
      setOutcome({ title: t.planAdjust.wentBack })
      return
    }
    const earlier = previousVersion?.()
    if (!earlier) {
      setOutcome({ title: t.planAdjust.noEarlierPlan, detail: t.planAdjust.noEarlierPlanDesc })
      return
    }
    setBefore(current)
    setLocalPreview({
      ...earlier,
      frequency_per_week: earlier.days.filter((day) => !day.rest_day).length,
    })
    setOutcome({ title: t.planAdjust.earlierPlan, detail: t.planAdjust.earlierPlanDesc })
  }

  const handleSave = async () => {
    if (!plan || !rowsFit()) return
    setSaving(true)
    try {
      const structure = rowsToStructure(days, 'null')
      const res = await settle(updatePlanStructure(plan.id, structure))
      if (res.success) {
        toast({ title: t.plans.detail.saved })
        onSaved(structure)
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
    if (!plan || !text || tooLong || busy) return
    // An adjustment builds on the plan as saved, or on the preview as it is on
    // screen, with the weights the user has filled in there.
    if (localPreview ? !rowsFit() : !mayDropChanges()) return
    const current = {
      name: localPreview?.name ?? plan.name,
      days: rowsToStructure(localPreview ? days : original, 'null').days,
    }
    const version: PlanVersion = { ...current, description: (localPreview ?? plan).description ?? null }
    // What "the old one" can be: the plan before this review, or before the last change.
    const old = localPreview ? before : previousVersion?.()
    setAdjusting(true)
    try {
      const res = await settle(
        previewWorkoutPlan({
          instruction: text,
          current: { ...localPreview, ...current, planId: plan.id },
          ...(steps.length && { earlier: steps.map(({ request }) => request) }),
          ...(old && { before: old.days }),
        })
      )
      if (res.success && res.noPlan) {
        const { noPlan } = res
        if (noPlan.kind === 'undo') goBack(version, noPlan.all)
        else setOutcome({ title: '', noPlan: { reason: noPlan, request: text } })
      } else if (res.success) {
        const { data: next, notes } = res
        if (isSameVersion(next, current)) {
          const why = notes && (notes.notDone.length > 0 || notes.weights.length > 0)
          setOutcome({
            title: t.planAdjust.noChange,
            detail: why ? undefined : t.planAdjust.noChangeDesc,
            notes,
          })
          return
        }
        // Back where the review began, such as with "put the old one back".
        if (localPreview && before && isSameVersion(next, before)) {
          setLocalPreview(null)
          setInstruction('')
          setOutcome({ title: t.planAdjust.wentBack, notes })
          return
        }
        if (!localPreview) setBefore(version)
        setSteps([...steps, { request: text, from: localPreview && { ...localPreview, days: current.days } }])
        setLocalPreview(next)
        setInstruction('')
        setOutcome({ title: t.plans.detail.previewGenerated, notes })
      } else {
        setOutcome({ title: t.plans.detail.aiFailed, detail: tError(t, res.error), failed: true, demoOver: isDemoLimit(res.error) })
      }
    } finally {
      setAdjusting(false)
    }
  }

  const handleConfirm = async () => {
    if (!localPreview || !rowsFit()) return
    const structure = rowsToStructure(days, 'null')
    const updated: PlanPreviewPayload = {
      ...localPreview,
      days: structure.days,
      frequency_per_week: structure.days.filter((d) => !d.rest_day).length,
    }
    onConfirm?.(updated, before)
  }

  const handleDiscard = () => {
    if (plan) {
      setLocalPreview(null)
      setOutcome(null)
    } else {
      onOpenChange(false)
    }
  }

  const open = plan != null || localPreview != null
  const todayIdx = todayWeekdayIndex()
  const trainingDays = days.filter((d) => !d.rest).length

  return (
    <Sheet open={open} onOpenChange={(next) => !busy && (next || mayDropChanges()) && onOpenChange(next)}>
      {/* Its buttons are still to be seen while it closes, and must not work twice. */}
      <SheetContent side="right" inert={!open} className="w-full bg-background p-0 sm:max-w-lg">
        <Content open={open}>
          <SheetHeader className="px-5 pt-4 pb-2">
            <SheetTitle className="font-display text-2xl leading-tight font-bold wrap-anywhere">
              {isPreview ? localPreview.name || t.plans.detail.reviewTitle : plan?.name || t.plans.detail.title}
            </SheetTitle>
            <SheetDescription className="text-sm">
              {isPreview ? t.plans.detail.reviewSubtitle : t.plans.detail.subtitle(trainingDays)}
            </SheetDescription>
          </SheetHeader>

          <SheetBody className="px-5 pb-6">
            {/* Always there, since a screen reader only announces what changes in it. In
                between it says "Adjusting", so the same outcome twice is announced twice. */}
            <div
              ref={statusRef}
              role="status"
              className={cn('scroll-mt-4 text-[15px]', (adjusting || outcome) && 'pt-3')}
            >
              {adjusting ? (
                <p className="font-bold">{t.plans.detail.aiAdjusting}</p>
              ) : outcome?.noPlan ? (
                <NoPlanMessage
                  noPlan={outcome.noPlan.reason}
                  request={outcome.noPlan.request}
                  onLeave={() => onOpenChange(false)}
                />
              ) : (
                outcome && (
                  <>
                    <p className={cn('font-bold', outcome.failed && 'text-destructive')}>{outcome.title}</p>
                    {outcome.detail && <p>{outcome.detail}</p>}
                    {outcome.demoOver && (
                      <DemoSignUp className="h-11 font-bold underline underline-offset-4" />
                    )}
                    <PlanNotes notes={outcome.notes} className="pt-2" />
                  </>
                )
              )}
            </div>
            {changes && (
              <div className={cn('text-[15px]', adjusting || outcome ? 'pt-2' : 'pt-3')}>
                <p>{t.planAdjust.summary(changedDays)}</p>
                {newName && <p className="wrap-anywhere">{t.planAdjust.newName(newName)}</p>}
                <p className="text-muted-foreground">{t.planAdjust.weightNote}</p>
              </div>
            )}

            <ol ref={listRef} className="-mx-2 mt-3 space-y-1">
              {days.map((day, dayIdx) => {
                const open = openDay === dayIdx
                const isToday = dayIdx === todayIdx
                const names = day.exercises.map((e) => e.name.trim()).filter(Boolean)
                // Today on a phone has only the names; the whole workout is here, one tap away.
                const whole = isToday && !isPreview && !open && !day.rest && names.length > 0
                return (
                  <li
                    key={dayIdx}
                    className={cn(
                      'relative rounded-3xl',
                      isToday && 'on-panel bg-panel',
                      // Its fields stand together, apart from the other days.
                      open && !isToday && 'bg-secondary'
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => setOpenDay(open ? null : dayIdx)}
                      aria-expanded={open}
                      aria-current={isToday ? 'date' : undefined}
                      aria-label={t.plans.detail.editDayAria(day.name || weekdays[dayIdx]!)}
                      className={cn(
                        'flex w-full items-center gap-3 rounded-3xl px-3 text-left transition-colors hover:bg-secondary/60',
                        day.rest && !open ? 'min-h-11 py-1' : whole ? 'pt-2.5 pb-1' : 'min-h-16 py-2.5',
                        // The list under it opens the day too.
                        whole && 'after:absolute after:inset-0'
                      )}
                    >
                      <span className={cn('w-12 shrink-0 text-sm', isToday ? 'font-bold' : 'text-muted-foreground')}>
                        {isToday ? t.nav.dashboard : weekdays[dayIdx]}
                      </span>
                      <span className="min-w-0 flex-1">
                        {/* Open, the fields below say all of this. */}
                        {open ? null : day.rest ? (
                          <span className="text-[15px] text-muted-foreground">{t.plans.detail.rest}</span>
                        ) : (
                          <>
                            <span className="font-display block truncate text-lg leading-snug font-bold">
                              {day.name.trim() || t.plans.detail.unnamedDay}
                            </span>
                            {!whole && (
                              <span className="block truncate text-sm text-muted-foreground">
                                {names.join(', ') || t.plans.detail.noExercises}
                              </span>
                            )}
                          </>
                        )}
                      </span>
                      <ChevronDown
                        size={18}
                        aria-hidden
                        className={cn('shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
                      />
                    </button>

                    {whole && (
                      <ul className="space-y-1 pr-3 pb-3 pl-[4.5rem] text-sm">
                        {rowsToStructure([day], 'null').days[0]?.exercises.map((exercise, i) => (
                          <li key={i} className="flex items-baseline gap-3">
                            <span className="min-w-0 flex-1 wrap-anywhere">{exercise.name}</span>
                            <span className="shrink-0 text-muted-foreground">{numbers(exercise, gym)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {!open && changes?.[dayIdx] && (
                      <div className="px-3 pb-3">
                        <PlanChangeList day={weekdays[dayIdx]!} changes={changes[dayIdx]} />
                      </div>
                    )}

                    {open && (
                      <div className="px-3 pb-2">
                        <div className="flex items-center gap-4 pb-3">
                          {!day.rest && (
                            <Input
                              value={day.name}
                              onChange={(e) => patchDay(dayIdx, { name: e.target.value })}
                              maxLength={TRAINING_LIMITS.nameLength}
                              aria-label={t.plans.detail.dayName}
                              placeholder={t.plans.detail.dayNamePlaceholder}
                              className="flex-1"
                            />
                          )}
                          <RestToggle checked={day.rest} onChange={() => toggleRest(dayIdx)} />
                        </div>
                        {!day.rest && (
                          <ExerciseFields
                            dayIdx={dayIdx}
                            exercises={day.exercises}
                            showWeight
                            drag={drag}
                            problems={problems}
                            onPatch={patchExercise}
                            onAdd={addExercise}
                            onRemove={removeExercise}
                            onMove={moveExercise}
                          />
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
            </ol>

            {!isPreview && onDelete && (
              <button
                type="button"
                onClick={onDelete}
                disabled={busy}
                className="mt-3 flex h-11 items-center gap-2 text-sm font-medium text-destructive underline-offset-4 hover:underline disabled:opacity-50"
              >
                {deleting && <Loader2 size={15} className="animate-spin" />}
                {deleting ? t.plans.detail.deleting : t.plans.detail.deletePlan}
              </button>
            )}
          </SheetBody>

          <PlanSheetFooter>
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              {plan && (
                <PlanRequestField
                  value={instruction}
                  onChange={setInstruction}
                  onSend={handleAdjust}
                  busy={busy}
                  sending={adjusting}
                  main={!isPreview && !edited}
                />
              )}
              {isPreview ? (
                <div className="flex gap-2">
                  <Button
                    type="button"
                    onClick={handleDiscard}
                    disabled={busy}
                    variant="outline"
                    className="h-12 flex-1 font-bold md:h-12"
                  >
                    {t.plans.detail.discard}
                  </Button>
                  <Button onClick={handleConfirm} disabled={busy} className="h-12 flex-2 text-base font-bold md:h-12">
                    {confirming && <Loader2 className="animate-spin" />}
                    {confirming ? t.plans.detail.applying : t.plans.detail.applyPlan}
                  </Button>
                </div>
              ) : (
                edited && (
                  <Button onClick={handleSave} disabled={busy} className="h-12 text-base font-bold md:h-12">
                    {saving && <Loader2 className="animate-spin" />}
                    {saving ? t.plans.detail.saving : t.plans.detail.save}
                  </Button>
                )
              )}
            </div>
          </PlanSheetFooter>
        </Content>
      </SheetContent>
    </Sheet>
  )
}
