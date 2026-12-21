'use client'

import { useState } from 'react'
import { Dumbbell, GripVertical, Loader2, Plus, Trash2 } from 'lucide-react'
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
import { Label } from '@/components/ui/label'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { createCustomPlan, setCurrentPlan } from '@/app/actions/plans'
import { rowsToStructure, starterWeekRows } from '@/lib/plans/editor-rows'
import { useDragReorder, usePlanRows } from './use-plan-rows'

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
  const { overKey, resetDrag, itemProps } = useDragReorder<string>()

  const reset = () => {
    setName('')
    setDays(starterWeekRows())
    resetDrag()
  }

  const handleSave = async () => {
    const { days: planDays } = rowsToStructure(days, 'default')

    const trainingDays = planDays.filter((d) => !d.rest_day)
    if (trainingDays.length === 0) {
      toast({ variant: 'destructive', title: t.plans.editor.needTraining })
      return
    }

    setSaving(true)
    try {
      const res = await createCustomPlan({
        name: name.trim() || t.plans.list.workoutDefaultName,
        frequency_per_week: trainingDays.length,
        days: planDays,
      })
      if (res.success) {
        // Activate the newly created plan so the home "Today" card reflects it
        // right away; onCreated() then refreshes both the plans + dashboard caches.
        if ('data' in res && res.data?.id) {
          await setCurrentPlan(res.data.id)
        }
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
        <SheetHeader className="border-b border-border bg-card py-4 pl-5">
          <SheetTitle className="font-display text-base">{t.plans.editor.title}</SheetTitle>
          <SheetDescription className="text-xs">{t.plans.editor.subtitle}</SheetDescription>
        </SheetHeader>

        <SheetBody className="space-y-5 px-5 pt-5">
          <div className="space-y-1.5">
            <Label htmlFor="plan-editor-name">{t.plans.editor.nameLabel}</Label>
            <Input
              id="plan-editor-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t.plans.editor.namePlaceholder}
            />
          </div>

          <div className="space-y-3">
            {days.map((day, dayIdx) => (
              <div
                key={dayIdx}
                className={cn(
                  'rounded-xl border p-3',
                  day.rest ? 'border-border bg-secondary/30' : 'border-border bg-card'
                )}
              >
                <div className="flex items-center gap-2">
                  <span className="w-8 shrink-0 text-xs font-semibold text-muted-foreground">
                    {weekdays[dayIdx]}
                  </span>
                  <Input
                    value={day.name}
                    onChange={(e) => patchDay(dayIdx, { name: e.target.value })}
                    placeholder={t.plans.editor.dayNamePlaceholder}
                    disabled={day.rest}
                    className="flex-1"
                  />
                  <label className="flex h-11 shrink-0 items-center gap-1.5 text-xs text-muted-foreground md:h-9">
                    <input
                      type="checkbox"
                      checked={day.rest}
                      onChange={() => toggleRest(dayIdx)}
                      className="size-4 accent-primary"
                    />
                    {t.plans.editor.restDay}
                  </label>
                </div>

                {!day.rest && (
                  <div className="mt-2 space-y-2">
                    {day.exercises.map((ex, exIdx) => {
                      const dragKey = `${dayIdx}:${exIdx}`
                      return (
                      <div
                        key={exIdx}
                        {...itemProps(dragKey, exIdx, (from, to) => moveExercise(dayIdx, from, to))}
                        className={cn(
                          // Phone: name on the first line, numbers on the second. On one
                          // line the name field shrank to a few letters.
                          'flex flex-wrap items-center gap-1.5 rounded-lg border border-transparent py-1 transition-colors sm:flex-nowrap',
                          overKey === dragKey
                            ? 'border-primary/60 bg-primary/5'
                            : 'bg-transparent'
                        )}
                      >
                        <button
                          type="button"
                          aria-label={t.plans.editor.dragToReorder}
                          className="flex h-11 w-6 shrink-0 cursor-grab items-center justify-center rounded text-muted-foreground active:cursor-grabbing"
                        >
                          <GripVertical size={14} />
                        </button>
                        <Input
                          value={ex.name}
                          onChange={(e) => patchExercise(dayIdx, exIdx, { name: e.target.value })}
                          placeholder={t.plans.editor.exercisePlaceholder}
                          className="w-auto grow basis-[calc(100%-5rem)] sm:basis-0"
                        />
                        <Input
                          value={ex.sets}
                          onChange={(e) => patchExercise(dayIdx, exIdx, { sets: e.target.value })}
                          type="number"
                          inputMode="numeric"
                          aria-label={t.plans.editor.setsShort}
                          className="order-1 ml-7.5 w-14 px-1 text-center sm:order-none sm:ml-0 sm:w-11"
                        />
                        <span className="order-1 text-xs text-muted-foreground sm:order-none">×</span>
                        <Input
                          value={ex.repsMin}
                          onChange={(e) => patchExercise(dayIdx, exIdx, { repsMin: e.target.value })}
                          type="number"
                          inputMode="numeric"
                          aria-label={t.plans.editor.repsShort}
                          className="order-1 w-14 px-1 text-center sm:order-none sm:w-11"
                        />
                        <span className="order-1 text-xs text-muted-foreground sm:order-none">-</span>
                        <Input
                          value={ex.repsMax}
                          onChange={(e) => patchExercise(dayIdx, exIdx, { repsMax: e.target.value })}
                          type="number"
                          inputMode="numeric"
                          aria-label={t.plans.editor.repsShort}
                          className="order-1 w-14 px-1 text-center sm:order-none sm:w-11"
                        />
                        <button
                          type="button"
                          onClick={() => removeExercise(dayIdx, exIdx)}
                          aria-label={t.common.delete}
                          className="flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground md:size-8 transition-colors hover:bg-destructive/10 hover:text-destructive"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    )})}
                    <button
                      type="button"
                      onClick={() => addExercise(dayIdx)}
                      className="inline-flex h-10 items-center gap-1 rounded-lg px-2 text-xs font-medium text-primary transition-colors hover:bg-primary/10 md:h-8"
                    >
                      <Plus size={12} />
                      {t.plans.editor.addExercise}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="sticky bottom-0 z-10 -mx-5 border-t border-border bg-card px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            <Button onClick={handleSave} disabled={saving} className="w-full gap-2">
              {saving ? <Loader2 size={15} className="animate-spin" /> : <Dumbbell size={15} />}
              {saving ? t.plans.editor.creating : t.plans.editor.create}
            </Button>
          </div>
        </SheetBody>
      </SheetContent>
    </Sheet>
  )
}
