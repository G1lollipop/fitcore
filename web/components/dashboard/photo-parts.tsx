'use client'

import { useRef, useState, type MouseEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ChevronDown } from 'lucide-react'
import type { DashboardData, DietLogItem } from '@/app/actions/types'
import { updateDietLog } from '@/app/actions/updateDietLog'
import type { PhotoResult } from '@/components/log-form/meal-photo-upload'
import { useToast } from '@/hooks/use-toast'
import { trackLoggingEvent } from '@/lib/analytics/logging-events'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import { mealName, mealTotal, PORTIONS, scalePart, type Portion } from '@/lib/metrics/meal-parts'
import { DASHBOARD_KEY, useDashboardActions } from '@/lib/queries/dashboard'
import { useHistoryActions } from '@/lib/queries/history'
import { cn } from '@/lib/utils'
import { toLocalDateStr } from '@/lib/utils/date'
import { pendingSave, trackSave } from '@/lib/utils/pending-saves'
import { NUTRITION_FIELDS, type Nutrition } from '@/lib/validation/nutrition-check'

const sameNutrition = (a: Nutrition, b: Nutrition) =>
  NUTRITION_FIELDS.every((field) => a[field] === b[field])
const sameRow = (a: DietLogItem, b: DietLogItem) =>
  a.food_name === b.food_name && sameNutrition(a, b)

/** Setting the same values twice is harmless, so a lost answer is asked for once more. */
async function update(row: DietLogItem) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await updateDietLog(row.id, row)
    } catch (err) {
      console.error('[photo-parts] No answer:', err)
    }
  }
  return null
}

interface Version {
  portions: Portion[]
  row: DietLogItem
}

/**
 * Corrects a photographed meal by its parts. The entry changes on screen at
 * once and is saved behind it; quick taps in a row end in one last save. If
 * that fails, the last saved values come back.
 */
export function usePhotoParts(
  photo: PhotoResult | undefined,
  log: DietLogItem | undefined,
  /** See `onChanged` in the result panel. */
  onChanged: (patchedDate?: string) => void
) {
  const t = useT()
  const { toast } = useToast()
  const qc = useQueryClient()
  const { applyDietLog } = useDashboardActions()
  const history = useHistoryActions()
  const parts = photo?.parts ?? []
  const [portions, setPortions] = useState<Portion[]>(() => parts.map(() => 1))
  // Every total these portions have given the entry. The cache tells the page
  // about a new total a moment after `portions` changed, so for that moment the
  // entry still shows the one before.
  const [totals, setTotals] = useState<Nutrition[]>(() => [mealTotal(parts, portions)])
  const wanted = useRef<Version | null>(null)
  const saving = useRef<Promise<void> | null>(null)

  const save = async (saved: Version, date: string) => {
    const show = (row: DietLogItem) => {
      applyDietLog(row)
      history.addPendingFood(date, row)
    }
    const shown = () =>
      qc
        .getQueryData<DashboardData | null>(DASHBOARD_KEY)
        ?.today?.diet_logs.find((entry) => entry.id === saved.row.id)

    while (wanted.current && wanted.current !== saved) {
      const target = wanted.current
      const res = await update(target.row)
      const now = shown()
      if (!res?.success) {
        // Unless the entry was edited or deleted elsewhere in the meantime.
        if (now && sameRow(now, wanted.current.row)) show(saved.row)
        setPortions(saved.portions)
        toast({
          variant: 'destructive',
          title: t.dashboard.photoResult.saveFailed,
          description: res ? tError(t, res.error) : t.dashboard.photoResult.saveFailedDesc,
        })
        onChanged()
        return
      }
      // A read that started before this save may have brought the old values back.
      if (now && wanted.current === target && sameRow(now, saved.row)) show(target.row)
      saved = target
    }
    trackLoggingEvent('FitCore Logging Correction', {
      source: 'photo',
      entry_point: 'meal_photo',
      log_type: 'food',
    })
    onChanged(date)
  }

  const setPortion = (index: number, portion: Portion) => {
    if (!photo || !log || portions[index] === portion) return
    const next = portions.map((old, i) => (i === index ? portion : old))
    // On a quick second tap `log` may still be the entry before the first one.
    const now = (saving.current && wanted.current?.row) || log
    const row: DietLogItem = {
      ...now,
      ...mealTotal(parts, next),
      // Follows the parts, unless the user has given the meal a name.
      food_name:
        now.food_name === mealName(photo.foodName, parts, portions)
          ? mealName(photo.foodName, parts, next)
          : now.food_name,
    }
    const date = toLocalDateStr(new Date(log.logged_at))
    setPortions(next)
    setTotals((old) => [...old, mealTotal(parts, next)])
    applyDietLog(row)
    history.addPendingFood(date, row)
    wanted.current = { portions: next, row }
    saving.current ??= trackSave(log.id, save({ portions, row: log }, date)).finally(() => {
      saving.current = null
    })
  }

  return {
    parts,
    portions,
    setPortion,
    /** False once the entry was edited by hand: the parts no longer describe it. */
    current: !!log && parts.length > 0 && totals.some((total) => sameNutrition(log, total)),
    /** Resolves when no change is still being saved. */
    settled: () => (log ? pendingSave(log.id) : Promise.resolve()),
  }
}

/** The list scrolls inside the panel, so what a tap opens may be below its edge. */
const reveal = (el: HTMLElement | null) => el?.scrollIntoView?.({ block: 'nearest' })

interface PhotoPartsProps extends Pick<
  ReturnType<typeof usePhotoParts>,
  'parts' | 'portions' | 'setPortion'
> {
  /** The entry has not been checked yet, so neither have its parts. */
  marked: boolean
  disabled: boolean
}

/** The foods the AI saw in one meal. Tapping one offers other portions, or takes it out. */
export function PhotoParts({ parts, portions, setPortion, marked, disabled }: PhotoPartsProps) {
  const t = useT()
  const text = t.dashboard.photoResult
  const [open, setOpen] = useState<number | null>(null)
  const canRemove = portions.filter((portion) => portion !== 0).length > 1

  const choices = (index: number) => (
    <div
      role="group"
      aria-label={text.portionOf(parts[index]!.name)}
      className="flex flex-1 gap-1.5"
    >
      {PORTIONS.map((portion) => (
        <button
          key={portion}
          type="button"
          disabled={disabled}
          aria-pressed={portions[index] === portion}
          aria-label={text.portionAria(portion)}
          onClick={() => setPortion(index, portion)}
          className={cn(
            'h-11 min-w-11 flex-1 rounded-lg border bg-card text-[15px] transition-colors md:max-w-16',
            portions[index] === portion
              ? 'border-foreground font-bold text-foreground ring-1 ring-foreground'
              : 'border-input text-muted-foreground hover:text-foreground'
          )}
        >
          {text.portions[portion]}
        </button>
      ))}
    </div>
  )

  if (parts.length === 1) {
    return (
      <div className="border-t border-border py-2">
        <p className="pb-1.5 text-[13px] text-muted-foreground">{text.wholeHint}</p>
        {choices(0)}
      </div>
    )
  }

  return (
    <div>
      <p className="border-t border-border pt-2 pb-1 text-[13px] text-muted-foreground">
        {text.partHint(parts.length)}
      </p>
      <ul aria-label={text.parts}>
        {parts.map((part, i) => {
          const portion = portions[i]!
          const removed = portion === 0
          const expanded = open === i && !removed
          return (
            <li key={i} className="border-t border-border first:border-t-0">
              <button
                type="button"
                disabled={disabled}
                aria-expanded={removed ? undefined : expanded}
                aria-label={removed ? text.putBackAria(part.name) : undefined}
                onClick={() => {
                  if (removed) setPortion(i, 1)
                  setOpen(expanded || removed ? null : i)
                }}
                className="flex min-h-11 w-full items-center gap-2 text-left transition-colors hover:bg-secondary/60"
              >
                <bdi
                  className={cn(
                    'min-w-0 flex-1 truncate text-[15px]',
                    removed && 'text-muted-foreground line-through'
                  )}
                >
                  {part.name}
                </bdi>
                {removed ? (
                  <span className="shrink-0 text-[13px] font-semibold underline underline-offset-4">
                    {text.putBack}
                  </span>
                ) : (
                  <>
                    {portion !== 1 && (
                      <span className="shrink-0 text-[13px] text-muted-foreground">
                        × {text.portions[portion]}
                      </span>
                    )}
                    <span className="shrink-0 text-[15px]">
                      <span
                        className={cn(
                          marked && 'rounded-xs bg-mark px-1 py-0.5 text-mark-foreground'
                        )}
                      >
                        {scalePart(part, portion).calories.toLocaleString('en-US')}
                      </span>
                      <span className="sr-only"> {t.common.kcal}</span>
                    </span>
                    <ChevronDown
                      size={16}
                      aria-hidden
                      className={cn('shrink-0 text-muted-foreground', expanded && 'rotate-180')}
                    />
                  </>
                )}
              </button>
              {expanded && (
                <div ref={reveal} className="flex items-center gap-1.5 px-px pt-0.5 pb-2.5">
                  {choices(i)}
                  {canRemove && (
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={text.removeAria(part.name)}
                      onClick={(e: MouseEvent<HTMLButtonElement>) => {
                        // This button goes away; keep the keyboard on the row.
                        e.currentTarget.closest('li')?.querySelector('button')?.focus()
                        setPortion(i, 0)
                        setOpen(null)
                      }}
                      className="h-11 shrink-0 rounded-lg px-2 text-[13px] font-semibold underline underline-offset-4 transition-colors hover:bg-secondary"
                    >
                      {text.remove}
                    </button>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
