'use client'

import { Loader2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { LoadFailed } from '@/components/ui/load-failed'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import { updateDietPlan } from '@/app/actions/settings'
import { TargetNotes } from '@/components/goals/target-notes'
import {
  BelowFloorNotice,
  EMPTY_TARGETS,
  storedTargetForm,
  TargetFields,
  toTargetForm,
  toTargetNumbers,
  type TargetForm,
} from '@/components/goals/target-fields'
import {
  calculateDailyTargets,
  calorieFloor,
  goalFromPreferences,
  hasCustomTargets,
  isBelowFloor,
  profileFromSettings,
  sameTargets,
} from '@/lib/metrics/daily-targets'
import { isUnanswered, settle } from '@/lib/utils/settle'
import { useUserSettings, useInvalidateUserSettings } from '@/lib/queries/settings'

interface NutritionTargetsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Fired after targets are saved so the home rings/goals refresh. */
  onSaved?: () => void
}

/**
 * Dialog for editing the user's daily nutrition targets (calories / macros)
 * right where the home overview shows the matching progress. Typed by hand, or
 * the ones suggested for the profile and goal, which only fill the form.
 */
export function NutritionTargetsDialog({
  open,
  onOpenChange,
  onSaved,
}: NutritionTargetsDialogProps) {
  const t = useT()
  const { toast } = useToast()
  // Read on the first open and cached, shared with the Settings sheet.
  const { data: settings, isLoading } = useUserSettings(open)
  const invalidateUserSettings = useInvalidateUserSettings()
  const [saving, setSaving] = useState(false)
  // The user was told that the typed calories are very low.
  const [warned, setWarned] = useState(false)
  const [seeded, setSeeded] = useState(false)
  const [form, setForm] = useState<TargetForm>(EMPTY_TARGETS)

  // `null` until the profile is complete.
  const profile = useMemo(() => profileFromSettings(settings), [settings])
  // Also `null` for details the formula says nothing useful about.
  const suggested = useMemo(
    () => profile && calculateDailyTargets(profile, goalFromPreferences(settings?.preferences)),
    [profile, settings]
  )
  const typed = toTargetNumbers(form)
  // Where the numbers came from, for as long as they are the suggested ones.
  const isSuggested = suggested !== null && sameTargets(suggested, typed)
  const isStoredCustom =
    settings != null &&
    hasCustomTargets(settings.preferences) &&
    Object.entries(storedTargetForm(settings)).every(
      ([key, value]) => form[key as keyof TargetForm] === value
    )

  // Seed the targets from the cached settings when the dialog opens, using the
  // render-time "adjust state on prop change" pattern (no effect). If the
  // cache is warm this seeds on the first open render
  // (no skeleton); otherwise it waits for the query to resolve. Reopening
  // reflects the latest saved values.
  // `undefined`: the read failed, which is not the same as having no targets.
  if (open && !seeded && !isLoading && settings !== undefined) {
    setForm(settings ? storedTargetForm(settings) : EMPTY_TARGETS)
    setWarned(false)
    setSeeded(true)
  }
  if (!open && seeded) setSeeded(false)

  const loading = open && !seeded
  const loadFailed = loading && !isLoading

  const change = (next: TargetForm) => {
    setForm(next)
    setWarned(false)
  }

  const handleUseSuggested = () => {
    if (suggested) change(toTargetForm(suggested))
    else toast({ variant: 'destructive', title: t.plans.dietPlan.profileIncomplete })
  }

  const handleSave = async () => {
    if (!isSuggested && !warned && isBelowFloor(typed.calories, settings?.gender)) {
      setWarned(true)
      return
    }
    const refresh = () => {
      invalidateUserSettings()
      onSaved?.()
    }
    setSaving(true)
    try {
      const res = await settle(updateDietPlan(typed))
      if (res.success) {
        refresh()
        toast({ title: t.plans.dietPlan.saved })
        onOpenChange(false)
      } else {
        // Without an answer they may have been stored all the same.
        if (isUnanswered(res)) refresh()
        toast({
          variant: 'destructive',
          title: t.plans.dietPlan.saveFailed,
          description: tError(t, res.error),
        })
      }
    } finally {
      setSaving(false)
    }
  }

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
            <TargetFields form={form} onChange={change} />
            {isStoredCustom && (
              <p className="text-sm text-muted-foreground">
                <strong className="text-foreground">{t.goals.custom}.</strong> {t.goals.customHint}
              </p>
            )}
            {isSuggested ? (
              <TargetNotes targets={suggested} />
            ) : profile && !suggested ? (
              <p className="text-sm text-muted-foreground">{t.goals.noSuggestion}</p>
            ) : (
              <button
                type="button"
                onClick={handleUseSuggested}
                className="-my-2 h-11 justify-self-start text-sm font-bold underline decoration-border underline-offset-4 transition-colors hover:decoration-foreground"
              >
                {t.goals.useSuggested}
                {suggested && ` (${suggested.calories.toLocaleString('en-US')} ${t.common.kcal})`}
              </button>
            )}
            {warned && <BelowFloorNotice floor={calorieFloor(settings?.gender)} />}

            <DialogFooter>
              <Button type="button" onClick={handleSave} disabled={saving}>
                {saving && <Loader2 className="animate-spin" />}
                {saving
                  ? t.plans.dietPlan.saving
                  : warned
                    ? t.goals.saveAnyway
                    : t.plans.dietPlan.save}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
