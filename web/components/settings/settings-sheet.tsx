'use client'

import { useCallback, useState, cloneElement, useId } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import { LogOut, Loader2, RefreshCw, Sparkles } from 'lucide-react'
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
import { Skeleton } from '@/components/ui/skeleton'
import { ThemeToggle } from '@/components/layout/theme-toggle'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import { cn } from '@/lib/utils'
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
        <SheetHeader className="border-b border-border bg-card py-4 pl-5">
          <SheetTitle className="font-display text-base">{t.settings.title}</SheetTitle>
          <SheetDescription className="text-xs">{t.settings.subtitle}</SheetDescription>
        </SheetHeader>

        {loading ? (
          <SheetBody className="space-y-4 p-5">
            <Skeleton className="h-9 w-full rounded-lg" />
            <Skeleton className="h-24 w-full rounded-lg" />
            <Skeleton className="h-24 w-full rounded-lg" />
          </SheetBody>
        ) : (
          <SheetBody className="space-y-6 p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
            {/* ── Profile ── */}
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-foreground">
                {t.settings.profileTitle}
              </h3>

              <div className="space-y-1.5">
                <Label>{t.settings.gender}</Label>
                <div className="grid grid-cols-2 gap-2">
                  {(['male', 'female'] as Gender[]).map((g) => (
                    <button
                      key={g}
                      type="button"
                      aria-pressed={form.gender === g}
                      onClick={() => set('gender', g)}
                      className={cn(
                        'h-11 rounded-md border text-sm font-medium transition-colors md:h-9',
                        form.gender === g
                          ? 'border-primary/40 bg-primary/12 text-primary'
                          : 'border-border bg-card text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {g === 'male' ? t.settings.male : t.settings.female}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <Field label={t.settings.age}>
                  <Input
                    type="number"
                    inputMode="numeric"
                    value={form.age}
                    onChange={(e) => set('age', e.target.value)}
                  />
                </Field>
                <Field label={t.settings.height}>
                  <Input
                    type="number"
                    inputMode="numeric"
                    value={form.height}
                    onChange={(e) => set('height', e.target.value)}
                  />
                </Field>
                <Field label={t.settings.weight}>
                  <Input
                    type="number"
                    inputMode="numeric"
                    value={form.weight}
                    onChange={(e) => set('weight', e.target.value)}
                  />
                </Field>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="settings-activity">{t.settings.activity}</Label>
                <select
                  id="settings-activity"
                  value={form.activityLevel}
                  onChange={(e) => set('activityLevel', e.target.value as Activity)}
                  className="h-11 w-full rounded-md border border-input bg-card px-3 text-base md:h-9 md:text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  {ACTIVITY_OPTIONS.map((a) => (
                    <option key={a} value={a}>
                      {t.settings.activityLevels[a]}
                    </option>
                  ))}
                </select>
              </div>
            </section>

            <Button type="button" onClick={handleSave} disabled={saving} className="w-full">
              {saving ? <Loader2 size={15} className="animate-spin" /> : null}
              {saving ? t.settings.saving : t.settings.save}
            </Button>

            {/* ── Appearance ── */}
            <section className="flex items-center justify-between border-t border-border pt-4">
              <h3 className="text-sm font-semibold text-foreground">
                {t.settings.appearanceTitle}
              </h3>
              <ThemeToggle />
            </section>

            {/* ── Nutrition goals ── */}
            <section className="space-y-3 border-t border-border pt-4">
              <h3 className="text-sm font-semibold text-foreground">
                {t.settings.goalsTitle}
              </h3>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => router.push('/onboarding?reassess=true')}
              >
                <RefreshCw size={15} />
                {t.settings.reassessGoals}
              </Button>
            </section>

            {/* ── Account ── */}
            <section className="space-y-3 border-t border-border pt-4">
              {demo?.isGuest && (
                <div className="rounded-xl border border-primary/30 bg-primary/5 p-3 text-xs text-muted-foreground">
                  <p className="mb-1 flex items-center gap-1.5 font-semibold text-foreground">
                    <Sparkles size={13} className="text-primary" />
                    You&apos;re using the demo
                  </p>
                  <p>
                    AI actions left: <span className="font-semibold text-foreground tabular-nums">{demo.aiLeft} of {demo.aiLimit}</span>.
                    This guest account and its data are deleted after three days, or when you sign out.
                  </p>
                </div>
              )}
              <form
                action={signOut}
                onSubmit={(e) => {
                  // A guest has no way back into this account once signed out.
                  if (isGuest && !window.confirm('Sign out of the demo? This guest account and everything logged in it will be lost.')) {
                    e.preventDefault()
                  }
                }}
              >
                <Button type="submit" variant="outline" className="w-full text-destructive">
                  <LogOut size={15} />
                  {isGuest ? 'End demo' : t.settings.signOut}
                </Button>
              </form>
            </section>
          </SheetBody>
        )}
      </SheetContent>
    </Sheet>
  )
}

/** A label tied to its single input by id, so the field is named for screen readers. */
function Field({ label, children }: { label: string; children: React.ReactElement<{ id?: string }> }) {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">{label}</Label>
      {cloneElement(children, { id })}
    </div>
  )
}
