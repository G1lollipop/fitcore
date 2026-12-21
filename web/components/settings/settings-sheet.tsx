'use client'

import { useCallback, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import { ChevronRight, Loader2 } from 'lucide-react'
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
import { ChoiceRow, Field } from '@/components/ui/field'
import { Skeleton } from '@/components/ui/skeleton'
import { ThemeToggle } from '@/components/layout/theme-toggle'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import { signOut } from '@/app/actions/auth'
import { getDemoStatus } from '@/app/actions/demo'
import { updateUserSettings } from '@/app/actions/settings'
import { useUserSettings, useInvalidateUserSettings } from '@/lib/queries/settings'

type Gender = 'male' | 'female'
type Activity = 'sedentary' | 'light' | 'moderate' | 'heavy'
const ACTIVITY_OPTIONS: Activity[] = ['sedentary', 'light', 'moderate', 'heavy']

interface FormState {
  gender: Gender
  age: string
  height: string
  weight: string
  activityLevel: Activity
}

const EMPTY_FORM: FormState = {
  gender: 'male',
  age: '',
  height: '',
  weight: '',
  activityLevel: 'moderate',
}

interface SettingsSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved?: () => void
}

/**
 * Account + body profile settings. Nutrition targets are reassessed from here
 * (links to onboarding) and edited in the targets dialog on Today.
 */
export function SettingsSheet({ open, onOpenChange, onSaved }: SettingsSheetProps) {
  const t = useT()
  const router = useRouter()
  const { toast } = useToast()
  // Shared cache: warmed on home mount, so opening the sheet is instant.
  const { data: settings, isPending } = useUserSettings()
  const invalidateUserSettings = useInvalidateUserSettings()
  const [saving, setSaving] = useState(false)
  const [seeded, setSeeded] = useState(false)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  // Fetched on each open, so the AI count is current after using the coach.
  const { data: demo } = useQuery({
    queryKey: ['demo-status'],
    queryFn: () => getDemoStatus(),
    enabled: open,
    staleTime: 0,
  })
  const isGuest = demo?.isGuest === true

  // Seed the form from the cached settings when the sheet opens, using the
  // render-time "adjust state on prop change" pattern (no effect, no
  // fetch-on-open). If the cache is warm this seeds on the first open render
  // (no skeleton); otherwise it waits for the query to resolve.
  if (open && !seeded && !isPending) {
    setForm(
      settings
        ? {
            gender: (settings.gender as Gender) ?? 'male',
            age: settings.age != null ? String(settings.age) : '',
            height: settings.height != null ? String(settings.height) : '',
            weight: settings.weight != null ? String(settings.weight) : '',
            activityLevel: (settings.activity_level as Activity) ?? 'moderate',
          }
        : EMPTY_FORM
    )
    setSeeded(true)
  }
  if (!open && seeded) setSeeded(false)

  const loading = open && !seeded

  const set = useCallback(
    <K extends keyof FormState>(key: K, val: FormState[K]) =>
      setForm((prev) => ({ ...prev, [key]: val })),
    []
  )

  const handleSave = useCallback(async () => {
    setSaving(true)
    try {
      const res = await updateUserSettings({
        gender: form.gender,
        age: Number(form.age),
        height: Number(form.height),
        weight: Number(form.weight),
        activityLevel: form.activityLevel,
      })
      if (res.success) {
        invalidateUserSettings()
        toast({ title: t.settings.saved })
        onSaved?.()
        onOpenChange(false)
      } else {
        toast({ variant: 'destructive', title: t.settings.saveFailed, description: tError(t, res.error) })
      }
    } finally {
      setSaving(false)
    }
  }, [form, invalidateUserSettings, onSaved, onOpenChange, t, toast])

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full bg-background p-0 sm:max-w-md">
        <SheetHeader className="border-b border-border px-5 py-4">
          <SheetTitle className="font-display text-2xl leading-tight font-extrabold">
            {t.settings.title}
          </SheetTitle>
          <SheetDescription className="text-sm">{t.settings.subtitle}</SheetDescription>
        </SheetHeader>

        {loading ? (
          <SheetBody className="space-y-4 p-5">
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </SheetBody>
        ) : (
          <>
            <SheetBody className="px-5 pt-5 pb-6">
              {/* ── Profile ── */}
              <section className="space-y-4">
                <h3 className="text-lg font-extrabold">{t.settings.profileTitle}</h3>
                <ChoiceRow<Gender>
                  label={t.settings.gender}
                  options={[
                    { value: 'male', label: t.settings.male },
                    { value: 'female', label: t.settings.female },
                  ]}
                  value={form.gender}
                  onChange={(gender) => set('gender', gender)}
                />
                <div className="grid grid-cols-3 gap-3">
                  {(['age', 'height', 'weight'] as const).map((key) => (
                    <Field key={key} label={t.settings[key]}>
                      <Input
                        type="number"
                        inputMode={key === 'weight' ? 'decimal' : 'numeric'}
                        step={key === 'weight' ? 'any' : 1}
                        value={form[key]}
                        onChange={(e) => set(key, e.target.value)}
                        className="font-bold"
                      />
                    </Field>
                  ))}
                </div>
                <Field label={t.settings.activity}>
                  <select
                    value={form.activityLevel}
                    onChange={(e) => set('activityLevel', e.target.value as Activity)}
                    className="h-11 w-full rounded-lg border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring md:h-10 md:text-sm"
                  >
                    {ACTIVITY_OPTIONS.map((a) => (
                      <option key={a} value={a}>
                        {t.settings.activityLevels[a]}
                      </option>
                    ))}
                  </select>
                </Field>
              </section>

              {/* ── Everything else, one line each ── */}
              <div className="mt-7 border-b border-border">
                <button
                  type="button"
                  onClick={() => router.push('/onboarding?reassess=true')}
                  className="flex h-14 w-full items-center justify-between border-t border-border text-left text-base font-bold transition-colors hover:bg-secondary/60"
                >
                  {t.settings.reassessGoals}
                  <ChevronRight size={18} className="text-muted-foreground" aria-hidden />
                </button>
                <div className="flex h-14 items-center justify-between border-t border-border">
                  <h3 className="text-base font-bold">{t.settings.appearanceTitle}</h3>
                  <ThemeToggle />
                </div>
                {demo?.isGuest && (
                  <p className="border-t border-border py-3 text-sm text-muted-foreground">
                    You&apos;re using the demo. AI actions left:{' '}
                    <strong className="text-foreground">
                      {demo.aiLeft} of {demo.aiLimit}
                    </strong>
                    . This guest account and its data are deleted after three days, or when you sign out.
                  </p>
                )}
                <form
                  action={signOut}
                  onSubmit={(e) => {
                    // A guest has no way back into this account once signed out.
                    if (isGuest && !window.confirm('Sign out of the demo? This guest account and everything logged in it will be lost.')) {
                      e.preventDefault()
                    }
                  }}
                  className="border-t border-border"
                >
                  <button
                    type="submit"
                    className="flex h-14 w-full items-center text-base font-bold text-destructive transition-colors hover:bg-secondary/60"
                  >
                    {isGuest ? 'End demo' : t.settings.signOut}
                  </button>
                </form>
              </div>
            </SheetBody>

            <div className="flex shrink-0 border-t border-border px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
              <Button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="h-12 flex-1 text-base font-bold md:h-12"
              >
                {saving && <Loader2 className="animate-spin" />}
                {saving ? t.settings.saving : t.settings.save}
              </Button>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
