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
import { LoadFailed } from '@/components/ui/load-failed'
import { Skeleton } from '@/components/ui/skeleton'
import { ThemeToggle } from '@/components/layout/theme-toggle'
import { ToastAction } from '@/components/ui/toast'
import { useToast } from '@/hooks/use-toast'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import { signOut } from '@/app/actions/auth'
import { getDemoStatus } from '@/app/actions/demo'
import { updateUserSettings } from '@/app/actions/settings'
import { TargetNotes } from '@/components/goals/target-notes'
import { useLogChanges } from '@/lib/queries/log-changes'
import { goalsFromSettings } from '@/lib/metrics/goals'
import {
  calculateDailyTargets,
  deficitBlock,
  goalFromPreferences,
  goalOnOffer,
  GOALS,
  hasCustomTargets,
  invalidDetail,
  knownActivity,
  knownGender,
  sameTargets,
  type Goal,
} from '@/lib/metrics/daily-targets'
import { cn } from '@/lib/utils'
import { useUserSettings, useInvalidateUserSettings } from '@/lib/queries/settings'

type Gender = 'male' | 'female'
type Activity = 'sedentary' | 'light' | 'moderate' | 'heavy'
const ACTIVITY_OPTIONS: Activity[] = ['sedentary', 'light', 'moderate', 'heavy']

interface FormState {
  /** `null`: not stored yet. Never assumed: calories depend on it. */
  gender: Gender | null
  age: string
  height: string
  weight: string
  activityLevel: Activity | null
  /** `null`: never chosen. */
  goal: Goal | null
}

const EMPTY_FORM: FormState = {
  gender: null,
  age: '',
  height: '',
  weight: '',
  activityLevel: null,
  goal: null,
}

/** Long enough to read and act on; Settings still has the same way in afterwards. */
const TARGETS_OFFER_MS = 15_000

interface SettingsSheetProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Account + body profile settings and the goal. A change offers new targets next
 * to the current ones; they are saved only when chosen. They are also reassessed
 * from here (links to onboarding) and edited in the targets dialog on Today.
 */
export function SettingsSheet({ open, onOpenChange }: SettingsSheetProps) {
  const t = useT()
  const router = useRouter()
  const { toast } = useToast()
  // Read on the first open and cached, shared with the targets dialog.
  const { data: settings, isLoading } = useUserSettings(open)
  const invalidateUserSettings = useInvalidateUserSettings()
  const { handleTargetsSaved } = useLogChanges()
  const [saving, setSaving] = useState(false)
  const [seeded, setSeeded] = useState(false)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  // The form as it was filled in, to tell whether anything was changed.
  const [saved, setSaved] = useState<FormState>(EMPTY_FORM)
  const changed = (Object.keys(form) as (keyof FormState)[]).some((key) => form[key] !== saved[key])
  // The user chose the new targets on offer over the current ones.
  const [useNew, setUseNew] = useState(false)

  const body = {
    age: Number(form.age),
    height: Number(form.height),
    weight: Number(form.weight),
  }
  const usable = !invalidDetail(body)
  const noDeficit = usable ? deficitBlock(body) : null
  const goal = usable ? goalOnOffer(form.goal, body) : form.goal
  const profile =
    form.gender && form.activityLevel
      ? { ...body, gender: form.gender, activityLevel: form.activityLevel }
      : null
  const current = goalsFromSettings(settings)
  const calculated =
    changed && usable && profile ? calculateDailyTargets(profile, form.goal) : undefined
  const offer = calculated && !sameTargets(calculated, current) ? calculated : null
  // Fetched on each open, so the AI count is current after using the coach.
  const { data: demo } = useQuery({
    queryKey: ['demo-status'],
    queryFn: () => getDemoStatus(),
    enabled: open,
    staleTime: 0,
  })
  const isGuest = demo?.isGuest === true

  // Seed the form from the cached settings when the sheet opens, using the
  // render-time "adjust state on prop change" pattern (no effect). If the
  // cache is warm this seeds on the first open render
  // (no skeleton); otherwise it waits for the query to resolve.
  // `undefined`: the read failed, which is not the same as an empty profile.
  if (open && !seeded && !isLoading && settings !== undefined) {
    const seed: FormState = settings
      ? {
          gender: knownGender(settings.gender),
          age: settings.age != null ? String(settings.age) : '',
          height: settings.height != null ? String(settings.height) : '',
          weight: settings.weight != null ? String(settings.weight) : '',
          activityLevel: knownActivity(settings.activity_level),
          goal: goalFromPreferences(settings.preferences),
        }
      : EMPTY_FORM
    setForm(seed)
    setSaved(seed)
    setUseNew(false)
    setSeeded(true)
  }
  if (!open && seeded) setSeeded(false)

  const loadFailed = open && !seeded && !isLoading
  const loading = open && !seeded && !loadFailed

  const set = useCallback(<K extends keyof FormState>(key: K, val: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: val }))
    // Other details give other numbers, which nobody has accepted yet.
    setUseNew(false)
  }, [])

  /** Save the profile; says so itself when that fails. */
  const saveProfile = async () => {
    if (!profile) {
      toast({
        variant: 'destructive',
        title: t.settings.saveFailed,
        description: t.goals.chooseFirst,
      })
      return false
    }
    const targets = offer && useNew ? offer : null
    const refresh = () => {
      invalidateUserSettings()
      if (targets) handleTargetsSaved()
    }
    setSaving(true)
    try {
      const res = await updateUserSettings({
        ...profile,
        // Only a goal chosen here: this page may not know a newer one.
        ...(goal !== saved.goal && { goal }),
        ...(targets && {
          targets: {
            calories: targets.calories,
            protein: targets.protein,
            carbs: targets.carbs,
            fat: targets.fat,
          },
        }),
      })
      if (res.success) {
        refresh()
        return true
      }
      toast({
        variant: 'destructive',
        title: t.settings.saveFailed,
        description: tError(t, res.error),
      })
    } catch (error) {
      console.error('[SettingsSheet] save failed:', error)
      // Without an answer it may have been stored all the same.
      refresh()
      toast({ variant: 'destructive', title: t.settings.saveFailed })
    } finally {
      setSaving(false)
    }
    return false
  }

  const openReassess = useCallback(() => router.push('/onboarding?reassess=true'), [router])

  const handleSave = async () => {
    if (!(await saveProfile())) return
    // Targets are worked out from the profile, but only when asked to.
    toast(
      offer && !useNew
        ? {
            title: t.settings.saved,
            description: t.settings.targetsUnchanged,
            duration: TARGETS_OFFER_MS,
            action: (
              <ToastAction altText={t.settings.updateTargets} onClick={openReassess}>
                {t.settings.updateTargets}
              </ToastAction>
            ),
          }
        : { title: offer ? t.goals.offer.saved : t.settings.saved }
    )
    onOpenChange(false)
  }

  // Reassessing starts from the saved profile and leaves this page, so what is
  // typed here is saved first; if that fails, stay on it.
  const handleReassess = async () => {
    if (changed && !(await saveProfile())) return
    openReassess()
  }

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
                {loadFailed ? (
                  <LoadFailed
                    message={t.resilience.profileFailed}
                    onRetry={invalidateUserSettings}
                  />
                ) : (
                  <>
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
                            inputMode={key === 'age' ? 'numeric' : 'decimal'}
                            step={key === 'age' ? 1 : 'any'}
                            value={form[key]}
                            onChange={(e) => set(key, e.target.value)}
                            className="font-bold"
                          />
                        </Field>
                      ))}
                    </div>
                    <Field label={t.settings.activity}>
                      <select
                        value={form.activityLevel ?? ''}
                        onChange={(e) => set('activityLevel', e.target.value as Activity)}
                        className="h-11 w-full rounded-lg border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring md:h-10 md:text-sm"
                      >
                        {!form.activityLevel && (
                          <option value="" disabled>
                            {t.settings.activityNotSet}
                          </option>
                        )}
                        {ACTIVITY_OPTIONS.map((a) => (
                          <option key={a} value={a}>
                            {t.settings.activityLevels[a]}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <ChoiceRow<Goal>
                      label={goal ? t.goals.label : t.goals.notSet}
                      options={GOALS.filter((value) => value !== 'lose' || !noDeficit).map(
                        (value) => ({ value, label: t.goals.options[value].short })
                      )}
                      value={goal}
                      onChange={(value) => set('goal', value)}
                    />
                    {calculated === null && (
                      <p className="text-sm font-medium">{t.goals.noSuggestion}</p>
                    )}
                    {noDeficit && !offer && (
                      <p className="text-sm text-muted-foreground">
                        {t.goals.noDeficit[noDeficit]}
                      </p>
                    )}
                    {offer && (
                      <div role="group" aria-label={t.goals.offer.title} className="space-y-3">
                        <div>
                          <h4 className="font-bold">{t.goals.offer.title}</h4>
                          <p className="text-sm text-muted-foreground">{t.goals.offer.hint}</p>
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          {[
                            {
                              label: t.goals.offer.keep,
                              note: hasCustomTargets(settings?.preferences) && t.goals.custom,
                              targets: current,
                              isNew: false,
                            },
                            {
                              label: t.goals.offer.update,
                              note: null,
                              targets: offer,
                              isNew: true,
                            },
                          ].map(({ label, note, targets, isNew }) => (
                            <button
                              key={label}
                              type="button"
                              aria-pressed={useNew === isNew}
                              onClick={() => setUseNew(isNew)}
                              className={cn(
                                'rounded-lg border bg-card px-3 py-2.5 text-left text-sm transition-colors',
                                useNew === isNew
                                  ? 'border-foreground ring-1 ring-foreground'
                                  : 'border-input text-muted-foreground hover:text-foreground'
                              )}
                            >
                              <span className={cn('block', useNew === isNew && 'font-bold')}>
                                {label}
                                {note && ` (${note.toLowerCase()})`}
                              </span>
                              <span className="block text-xl font-extrabold text-foreground">
                                {targets.calories.toLocaleString('en-US')} {t.common.kcal}
                              </span>
                              {(['protein', 'carbs', 'fat'] as const).map((key) => (
                                <span key={key} className="flex justify-between">
                                  <span>{t.onboarding[key]}</span> <span>{targets[key]} g</span>
                                </span>
                              ))}
                            </button>
                          ))}
                        </div>
                        <TargetNotes targets={offer} />
                        <p className="text-sm text-muted-foreground">{t.goals.health}</p>
                      </div>
                    )}
                  </>
                )}
              </section>

              {/* ── Everything else, one line each ── */}
              <div className="mt-7 border-b border-border">
                <button
                  type="button"
                  onClick={handleReassess}
                  disabled={saving}
                  className="flex h-14 w-full items-center justify-between border-t border-border text-left text-base font-bold transition-colors hover:bg-secondary/60 disabled:opacity-50"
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
                    . This guest account and its data are deleted after three days, or when you sign
                    out.
                  </p>
                )}
                <form
                  action={signOut}
                  onSubmit={(e) => {
                    // A guest has no way back into this account once signed out.
                    if (
                      isGuest &&
                      !window.confirm(
                        'Sign out of the demo? This guest account and everything logged in it will be lost.'
                      )
                    ) {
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

            {!loadFailed && (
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
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
