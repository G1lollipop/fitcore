'use client'

import { Loader2 } from 'lucide-react'
import { useCallback, useMemo, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/ui/field'
import { LoadFailed } from '@/components/ui/load-failed'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import { calculateNutritionRecommendation } from '@/app/actions/onboarding'
import { updateDietPlan } from '@/app/actions/settings'
import { settle } from '@/lib/utils/settle'
import { useUserSettings, useInvalidateUserSettings } from '@/lib/queries/settings'

interface NutritionTargetsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Fired after targets are saved so the home rings/goals refresh. */
  onSaved?: () => void
}

interface FormState {
  calories: string
  protein: string
  carbs: string
  fat: string
}

const EMPTY: FormState = { calories: '', protein: '', carbs: '', fat: '' }

/**
 * Dialog for editing the user's daily nutrition targets (calories / macros)
 * right where the home overview shows the matching progress. Values can
 * be edited by hand or recomputed from the body profile via AI (the same engine
 * onboarding uses). Replaces the standalone Diet Plan card that lived on the
 * retired Plans tab.
 */
export function NutritionTargetsDialog({ open, onOpenChange, onSaved }: NutritionTargetsDialogProps) {
  const t = useT()
  const { toast } = useToast()
  // Read on the first open and cached, shared with the Settings sheet.
  const { data: settings, isLoading } = useUserSettings(open)
  const invalidateUserSettings = useInvalidateUserSettings()
  const [saving, setSaving] = useState(false)
  const [recalculating, setRecalculating] = useState(false)
  const [seeded, setSeeded] = useState(false)
  const [form, setForm] = useState<FormState>(EMPTY)

  // Body profile derived from the cached settings, kept for the AI recalc
  // (not edited here). Null until the profile is complete enough to recompute.
  const profile = useMemo(() => {
    const s = settings
    if (s && s.gender && s.age && s.height && s.weight && s.activity_level) {
      return {
        gender: s.gender as 'male' | 'female',
        age: s.age,
        height: s.height,
        weight: s.weight,
        activityLevel: s.activity_level as 'sedentary' | 'light' | 'moderate' | 'heavy',
      }
    }
    return null
  }, [settings])

  // Seed the targets from the cached settings when the dialog opens, using the
  // render-time "adjust state on prop change" pattern (no effect). If the
  // cache is warm this seeds on the first open render
  // (no skeleton); otherwise it waits for the query to resolve. Reopening
  // reflects the latest saved values.
  // `undefined`: the request failed, which is not the same as having no targets.
  if (open && !seeded && !isLoading && settings !== undefined) {
    setForm(
      settings
        ? {
            calories: settings.target_calories != null ? String(settings.target_calories) : '',
            protein: settings.target_protein != null ? String(settings.target_protein) : '',
            carbs: settings.target_carbs != null ? String(settings.target_carbs) : '',
            fat: settings.target_fat != null ? String(settings.target_fat) : '',
          }
        : EMPTY
    )
    setSeeded(true)
  }
  if (!open && seeded) setSeeded(false)

  const loading = open && !seeded
  const loadFailed = loading && !isLoading

  const set = useCallback(
    <K extends keyof FormState>(key: K, val: FormState[K]) =>
      setForm((prev) => ({ ...prev, [key]: val })),
    []
  )

  const handleRecalc = useCallback(async () => {
    if (!profile) {
      toast({ variant: 'destructive', title: t.plans.dietPlan.profileIncomplete })
      return
    }
    setRecalculating(true)
    try {
      const res = await settle(calculateNutritionRecommendation(profile))
      if (res.success && res.recommendation) {
        const r = res.recommendation
        setForm((prev) => ({
          ...prev,
          calories: String(r.targetCalories),
          protein: String(r.targetProtein),
          carbs: String(r.targetCarbs),
          fat: String(r.targetFat),
        }))
        toast({ title: t.plans.dietPlan.recalcDone })
      } else {
        toast({ variant: 'destructive', title: t.plans.dietPlan.recalcFailed, description: tError(t, res.error) })
      }
    } finally {
      setRecalculating(false)
    }
  }, [profile, t, toast])

  const handleSave = useCallback(async () => {
    setSaving(true)
    try {
      const res = await settle(
        updateDietPlan({
          targetCalories: Number(form.calories),
          targetProtein: Number(form.protein),
          targetCarbs: Number(form.carbs),
          targetFat: Number(form.fat),
        })
      )
      if (res.success) {
        invalidateUserSettings()
        toast({ title: t.plans.dietPlan.saved })
        onSaved?.()
        onOpenChange(false)
      } else {
        toast({ variant: 'destructive', title: t.plans.dietPlan.saveFailed, description: tError(t, res.error) })
      }
    } finally {
      setSaving(false)
    }
  }, [form, invalidateUserSettings, onOpenChange, onSaved, t, toast])

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.dashboard.targets.title}</DialogTitle>
          <DialogDescription>{t.dashboard.targets.subtitle}</DialogDescription>
        </DialogHeader>

        {loadFailed ? (
          <LoadFailed message={t.common.loadFailed.targets} onRetry={invalidateUserSettings} />
        ) : loading ? (
          <Skeleton className="h-56 w-full rounded-lg" />
        ) : (
          <>
            <div className="grid grid-cols-3 gap-3">
              <Field label={t.plans.dietPlan.calories} className="col-span-3">
                <Input
                  type="number"
                  inputMode="numeric"
                  value={form.calories}
                  onChange={(e) => set('calories', e.target.value)}
                  className="h-14 text-2xl font-extrabold md:h-14 md:text-2xl"
                />
              </Field>
              <Field label={t.plans.dietPlan.protein}>
                <Input
                  type="number"
                  inputMode="numeric"
                  value={form.protein}
                  onChange={(e) => set('protein', e.target.value)}
                  className="px-2 font-bold"
                />
              </Field>
              <Field label={t.plans.dietPlan.carbs}>
                <Input
                  type="number"
                  inputMode="numeric"
                  value={form.carbs}
                  onChange={(e) => set('carbs', e.target.value)}
                  className="px-2 font-bold"
                />
              </Field>
              <Field label={t.plans.dietPlan.fat}>
                <Input
                  type="number"
                  inputMode="numeric"
                  value={form.fat}
                  onChange={(e) => set('fat', e.target.value)}
                  className="px-2 font-bold"
                />
              </Field>
            </div>
            <button
              type="button"
              onClick={handleRecalc}
              disabled={recalculating}
              className="-my-2 inline-flex h-11 items-center gap-2 justify-self-start text-sm font-bold underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground disabled:opacity-60"
            >
              {recalculating && <Loader2 size={14} className="animate-spin" />}
              {t.plans.dietPlan.recalc}
            </button>

            <DialogFooter>
              <Button type="button" onClick={handleSave} disabled={saving}>
                {saving && <Loader2 className="animate-spin" />}
                {saving ? t.plans.dietPlan.saving : t.plans.dietPlan.save}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
