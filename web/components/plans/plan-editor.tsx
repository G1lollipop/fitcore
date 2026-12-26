'use client'

import { useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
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
import { Label } from '@/components/ui/label'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import { createCustomPlan, setCurrentPlan } from '@/app/actions/plans'
import { newId } from '@/lib/utils/new-id'
import { isUnanswered, settle } from '@/lib/utils/settle'
import { rowsToStructure, starterWeekRows } from '@/lib/plans/editor-rows'
import { ExerciseFields, PlanSheetFooter, RestToggle } from './plan-sheet-parts'
import { useDragReorder, usePlanRows, useRowCheck } from './use-plan-rows'

interface PlanEditorProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: () => void
}

/**
 * Free-text plan editor (AI-first app, no exercise library): the user names the
 * plan, marks rest days, and types exercise names with optional sets/reps.
 * Exercises inside each day can be reordered by dragging the grip handle.
 * Saved as a single JSON `structure` via `createCustomPlan`.
 */
export function PlanEditor({ open, onOpenChange, onCreated }: PlanEditorProps) {
  const t = useT()
  const { toast } = useToast()
  const weekdays = t.training.calendar.weekDaysMonFirst

  const [name, setName] = useState('')
  const {
    days,
    setDays,
    patchDay,
    toggleRest,
    patchExercise,
    addExercise,
    removeExercise,
    moveExercise,
  } = usePlanRows(starterWeekRows)
  const [saving, setSaving] = useState(false)
  const { problems, listRef, check, reset: resetCheck } = useRowCheck(days)
  const drag = useDragReorder<string>()
  // A plan stored as it is on screen that could not be made current: saving
  // again only activates it, instead of storing another copy.
  const storedRef = useRef<{ id: string; content: string } | null>(null)

  // Kept until the plan is created, so that a save whose answer was lost is
  // stored only once, also when the plan was changed before trying again.
  const idRef = useRef<string | null>(null)

  const reset = () => {
    setName('')
    setDays(starterWeekRows())
    resetCheck()
    drag.resetDrag()
  }

  const handleSave = async () => {
    if (check() !== null) return
    const { days: planDays } = rowsToStructure(days, 'default')

    const trainingDays = planDays.filter((d) => !d.rest_day)
    if (trainingDays.length === 0) {
      toast({ variant: 'destructive', title: t.plans.editor.needTraining })
      return
    }

    const plan = {
      name: name.trim() || t.plans.list.workoutDefaultName,
      frequency_per_week: trainingDays.length,
      days: planDays,
    }
    const content = JSON.stringify(plan)
    const stored = storedRef.current?.content === content ? storedRef.current : null

    setSaving(true)
    try {
      const res = stored
        ? { success: true, data: { id: stored.id } }
        : await settle(createCustomPlan(plan, undefined, (idRef.current ??= newId())))
      if (res.success) {
        // Activate the newly created plan so the home "Today" card reflects it
        // right away; onCreated() then refreshes both the plans + dashboard caches.
        if ('data' in res && res.data?.id) {
          storedRef.current = { id: res.data.id, content }
          const activated = await settle(setCurrentPlan(res.data.id))
          if (!activated.success) {
            toast({
              variant: 'destructive',
              title: t.resilience.planInactiveTitle,
              description: isUnanswered(activated)
                ? tError(t, activated.error)
                : t.resilience.planInactiveDesc,
            })
            return
          }
        }
        storedRef.current = null
        idRef.current = null
        toast({ title: t.plans.editor.created, description: t.plans.editor.createdDesc })
        reset()
        onCreated()
        onOpenChange(false)
      } else {
        const err = (res as { error?: unknown }).error
        toast({
          variant: 'destructive',
          title: t.plans.editor.createFailed,
          description: typeof err === 'string' ? tError(t, err) : t.plans.list.tryLater,
        })
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <SheetContent side="right" className="w-full bg-background p-0 sm:max-w-lg">
        <SheetHeader className="border-b border-border px-5 py-4">
          <SheetTitle className="font-display text-2xl leading-tight font-bold">
            {t.plans.editor.title}
          </SheetTitle>
          <SheetDescription className="text-sm">{t.plans.editor.subtitle}</SheetDescription>
        </SheetHeader>

        <SheetBody className="px-5 pt-4 pb-6">
          <div className="space-y-1.5">
            <Label htmlFor="plan-editor-name">{t.plans.editor.nameLabel}</Label>
            <Input
              id="plan-editor-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.plans.editor.namePlaceholder}
              
            />
          </div>

          <ol ref={listRef} className="mt-5 border-b border-border">
            {days.map((day, dayIdx) => (
              <li key={dayIdx} className="border-t border-border py-1.5">
                <div className="flex items-center gap-3">
                  <span className="w-9 shrink-0 text-sm font-bold">{weekdays[dayIdx]}</span>
                  <div className="min-w-0 flex-1">
                    {!day.rest && (
                      <Input
                        value={day.name}
                        onChange={(e) => patchDay(dayIdx, { name: e.target.value })}
                        maxLength={TRAINING_LIMITS.nameLength}
                        aria-label={t.plans.detail.dayName}
                        placeholder={t.plans.detail.dayNamePlaceholder}
                        
                      />
                    )}
                  </div>
                  <RestToggle checked={day.rest} onChange={() => toggleRest(dayIdx)} />
                </div>
                {!day.rest && (
                  <div className="mt-3">
                    <ExerciseFields
                      dayIdx={dayIdx}
                      exercises={day.exercises}
                      drag={drag}
                      problems={problems}
                      onPatch={patchExercise}
                      onAdd={addExercise}
                      onRemove={removeExercise}
                      onMove={moveExercise}
                    />
                  </div>
                )}
              </li>
            ))}
          </ol>
        </SheetBody>

        <PlanSheetFooter>
          <Button onClick={handleSave} disabled={saving} className="h-12 flex-1 text-base font-bold md:h-12">
            {saving && <Loader2 className="animate-spin" />}
            {saving ? t.plans.editor.creating : t.plans.editor.create}
          </Button>
        </PlanSheetFooter>
      </SheetContent>
    </Sheet>
  )
}
