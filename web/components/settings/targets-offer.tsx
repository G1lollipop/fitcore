import { TargetNotes } from '@/components/goals/target-notes'
import { useT } from '@/lib/i18n/provider'
import type { DailyTargets } from '@/lib/metrics/daily-targets'
import type { NutritionGoals } from '@/lib/metrics/goals'
import { cn } from '@/lib/utils'

/** The current targets beside those that a changed profile gives, to choose from. */
export function TargetsOffer({
  current,
  isCustom,
  offer,
  useNew,
  onChoose,
}: {
  current: NutritionGoals
  /** The current ones were typed by the user. */
  isCustom: boolean
  offer: DailyTargets
  useNew: boolean
  onChoose: (useNew: boolean) => void
}) {
  const t = useT()
  return (
    <div role="group" aria-label={t.goals.offer.title} className="space-y-3">
      <div>
        <h4 className="font-bold">{t.goals.offer.title}</h4>
        <p className="text-sm text-muted-foreground">{t.goals.offer.hint}</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {[
          {
            label: t.goals.offer.keep,
            note: isCustom && t.goals.custom,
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
            onClick={() => onChoose(isNew)}
            className={cn(
              'rounded-2xl border bg-card px-3.5 py-3 text-left text-sm transition-colors',
              useNew === isNew
                ? 'on-panel border-primary bg-panel ring-1 ring-primary'
                : 'border-input text-muted-foreground hover:text-foreground'
            )}
          >
            <span className={cn('block', useNew === isNew && 'font-bold')}>
              {label}
              {note && ` (${note.toLowerCase()})`}
            </span>
            <span className="block text-xl font-bold text-foreground">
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
  )
}
