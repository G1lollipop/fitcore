'use client'

import { useCallback, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check } from 'lucide-react'
import { deleteDietLog } from '@/app/actions/logFood'
import { saveDietLog } from '@/app/actions/saveDietLog'
import type { DashboardData, DietLogItem } from '@/app/actions/types'
import { ToastAction } from '@/components/ui/toast'
import type { QuickLogContextValue } from '@/hooks/use-quick-log'
import { useToast } from '@/hooks/use-toast'
import { elapsedLoggingMs, trackLoggingEvent } from '@/lib/analytics/logging-events'
import { ActionError } from '@/lib/errors'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import type { FrequentFood } from '@/lib/metrics/frequent-foods'
import { DASHBOARD_KEY, useDashboardActions } from '@/lib/queries/dashboard'
import { useHistoryActions } from '@/lib/queries/history'
import { cn } from '@/lib/utils'
import { getTodayDate } from '@/lib/utils/date'

/** A second tap on the same food within this time is a double tap, not a second portion. */
const DOUBLE_TAP_MS = 1000
/** After this long, a tap is more likely another portion than a retry. */
const RETRY_WINDOW_MS = 10 * 60 * 1000
/** Longer than other messages: this one has to be read and acted on. */
const UNDO_MS = 10_000

const TRACKED = { source: 'frequent', entry_point: 'frequent_foods' } as const

interface Unconfirmed {
  item: DietLogItem
  date: string
  failedAt: number
  dismiss: () => void
}

/**
 * Entries whose save failed, by user and food. One may still have been stored
 * (only its answer was lost), so trying again sends the same entry with the
 * same id, which the server stores once. Kept outside the component because it
 * has to survive a visit to another page.
 */
const unconfirmed = new Map<string, Unconfirmed>()

function rememberFailure(key: string, failure: Omit<Unconfirmed, 'failedAt'>) {
  unconfirmed.set(key, { ...failure, failedAt: Date.now() })
}

const isRecent = ({ failedAt }: Unconfirmed) => Date.now() - failedAt < RETRY_WINDOW_MS

function startAttempt(): number {
  trackLoggingEvent('FitCore Logging Attempt', TRACKED)
  return performance.now()
}

/**
 * Both actions are safe to repeat with the same id, so a request that got no
 * answer is sent once more before the user hears about it. `null`: still none.
 */
async function ask<T>(action: () => Promise<T>): Promise<T | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await action()
    } catch (err) {
      console.error('[frequent-foods] No answer:', err)
    }
  }
  return null
}

interface FrequentFoodsProps {
  userId: string
  foods: FrequentFood[]
  /** See `onLogged` in `QuickLogContextValue`. */
  onLogged?: QuickLogContextValue['onLogged']
  className?: string
}

/** The user's own foods. One tap logs one again as it was last saved, without AI. */
export function FrequentFoods({ userId, foods, onLogged, className }: FrequentFoodsProps) {
  const t = useT()
  const text = t.logForm.frequent
  const { toast } = useToast()
  const qc = useQueryClient()
  const { applyDietLog, removeLogs } = useDashboardActions()
  const history = useHistoryActions()
  // The ref stops a second tap that comes before React has rendered the first.
  const busyRef = useRef(new Set<string>())
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set())

  const setFoodBusy = useCallback((key: string, on: boolean) => {
    if (on) busyRef.current.add(key)
    else busyRef.current.delete(key)
    setBusy(new Set(busyRef.current))
  }, [])

  const shownDay = () => qc.getQueryData<DashboardData | null>(DASHBOARD_KEY)
  const isListed = (id: string) => !!shownDay()?.today?.diet_logs.some((log) => log.id === id)

  const show = (item: DietLogItem, date: string) => {
    // A page left open past midnight still shows yesterday; `onLogged` reads the new day.
    if (shownDay()?.date === date) applyDietLog(item)
    history.addPendingFood(date, item)
  }
  const hide = (id: string, date: string) => {
    removeLogs(new Set([id]))
    history.removeFood(date, id)
  }

  const summary = (item: DietLogItem) => (
    <span className="line-clamp-2 wrap-anywhere">
      <bdi>{item.food_name}</bdi> · {text.kcal(item.calories)}
    </span>
  )

  const undo = async (item: DietLogItem, date: string) => {
    hide(item.id, date)
    const res = await ask(() => deleteDietLog(item.id))
    // Already deleted elsewhere is what Undo wanted too.
    if (res?.success || res?.error === ActionError.RECORD_NOT_FOUND) {
      onLogged?.(date)
      toast({ title: text.removed, description: summary(item) })
      return
    }
    show(item, date)
    onLogged?.()
    toast({ variant: 'destructive', title: text.undoFailed, description: summary(item) })
  }

  const save = async (key: string, item: DietLogItem, date: string) => {
    const retryKey = `${userId}\n${key}`
    const startedAt = startAttempt()
    setFoodBusy(key, true)
    show(item, date)

    const res = await ask(() => saveDietLog(item, date))

    if (!res?.success) {
      trackLoggingEvent('FitCore Logging Failed', {
        ...TRACKED,
        failure_reason: 'save_failed',
        elapsed_ms: elapsedLoggingMs(startedAt),
      })
      hide(item.id, date)
      const { dismiss } = toast({
        variant: 'destructive',
        duration: Infinity,
        title: text.failedTitle,
        description: (
          <>
            {summary(item)}
            <span className="block">{res ? tError(t, res.error) : text.lost}</span>
          </>
        ),
        action: (
          <ToastAction
            altText={text.retryAlt(item.food_name)}
            onClick={() => {
              if (busyRef.current.has(key)) return
              // A later read may have shown that it was stored after all.
              if (isListed(item.id)) unconfirmed.delete(retryKey)
              else void save(key, item, date)
            }}
          >
            {t.logForm.quick.retry}
          </ToastAction>
        ),
      })
      rememberFailure(retryKey, { item, date, dismiss })
      setFoodBusy(key, false)
      return
    }

    unconfirmed.delete(retryKey)
    trackLoggingEvent('FitCore Logging Completed', {
      ...TRACKED,
      elapsed_ms: elapsedLoggingMs(startedAt),
      item_count: 1,
    })
    // Again, now as stored: a read that started before the save may have
    // replaced the lists in the meantime.
    const saved = res.data ?? item
    show(saved, date)
    onLogged?.(date)
    let undone = false
    toast({
      title: t.logForm.quick.logged,
      description: summary(saved),
      duration: UNDO_MS,
      action: (
        <ToastAction
          altText={text.undoAlt(saved.food_name)}
          onClick={() => {
            if (undone) return
            undone = true
            void undo(saved, date)
          }}
        >
          {text.undo}
        </ToastAction>
      ),
    })
    const rest = DOUBLE_TAP_MS - elapsedLoggingMs(startedAt)
    setTimeout(() => setFoodBusy(key, false), Math.max(0, rest))
  }

  const log = ({ key, ...food }: FrequentFood) => {
    if (busyRef.current.has(key)) return
    const date = getTodayDate()
    const failed = unconfirmed.get(`${userId}\n${key}`)
    failed?.dismiss()
    const isRetry = failed && failed.date === date && isRecent(failed) && !isListed(failed.item.id)
    const item = isRetry
      ? failed.item
      : { ...food, id: crypto.randomUUID(), logged_at: new Date().toISOString() }
    void save(key, item, date)
  }

  return (
    <div
      role="group"
      aria-label={text.title}
      className={cn(
        'flex gap-1.5 max-md:overflow-x-auto max-md:[scrollbar-width:none] md:flex-wrap max-md:[&::-webkit-scrollbar]:hidden',
        className
      )}
    >
      {foods.map((food) => {
        const saving = busy.has(food.key)
        return (
          <button
            key={food.key}
            type="button"
            // Not `disabled`, which would drop the keyboard focus.
            aria-disabled={saving}
            aria-label={text.logAria(food.food_name, food.calories)}
            title={food.food_name}
            onClick={() => log(food)}
            // A key held down repeats the click.
            onKeyDown={(e) => {
              if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
            }}
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-lg border border-border px-2.5 text-[13px] font-medium text-foreground outline-none transition-colors hover:bg-secondary focus-visible:border-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <bdi className="max-w-36 truncate">{food.food_name}</bdi>
            <span className="relative text-muted-foreground">
              <span className={cn(saving && 'invisible')}>
                {Math.round(food.calories).toLocaleString('en-US')}
              </span>
              {saving && (
                <Check size={16} className="absolute inset-0 m-auto text-foreground" aria-hidden />
              )}
            </span>
          </button>
        )
      })}
    </div>
  )
}
