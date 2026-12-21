'use client'

import { motion } from 'framer-motion'
import { ChevronRight, Pencil, UtensilsCrossed } from 'lucide-react'
import { useState } from 'react'
import { TodayHeading, TodayHero } from '@/components/dashboard/today-hero'
import { TodayMetrics } from '@/components/dashboard/today-metrics'
import { TodayDietDetails } from '@/components/dashboard/today-diet-details'
import { NutritionTargetsDialog } from '@/components/dashboard/nutrition-targets-dialog'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { useQuery } from '@tanstack/react-query'
import { getNutritionByDate } from '@/app/actions/history'
import { getTodayDate } from '@/lib/utils/date'

interface TodayOverviewProps {
  userId?: string
  kcalIntake?: number
  kcalGoal?: number
  protein?: number
  proteinGoal?: number
  carbs?: number
  carbsGoal?: number
  fat?: number
  fatGoal?: number
  /** Refresh dashboard goals/rings after the user edits nutrition targets. */
  onTargetsSaved?: () => void
  /**
   * Reconcile the dashboard rings/macros after the user edits or deletes a
   * meal from the expanded "today's diet" list. Optional so the card stays
   * backward-compatible with existing callers (defaults to a no-op).
   */
  onDietChanged?: () => void
  className?: string
}

/**
 * Combined "today overview" card: the calorie ring + intake/burn/minutes stats
 * and the macro progress bars share a single glass card (instead of two
 * stacked cards). Merging them removes a card's worth of vertical chrome so the
 * home tab stays closer to one phone screen.
 */
export function TodayOverview({
  userId,
  kcalIntake,
  kcalGoal,
  protein,
  proteinGoal,
  carbs,
  carbsGoal,
  fat,
  fatGoal,
  onTargetsSaved,
  onDietChanged,
  className,
}: TodayOverviewProps) {
  const t = useT()
  const [targetsOpen, setTargetsOpen] = useState(false)
  const { data: dietSummary, isPending: mealsLoading } = useQuery({
    queryKey: ['nutrition', getTodayDate()],
    queryFn: () => getNutritionByDate(getTodayDate()),
    enabled: !!userId,
    staleTime: 60_000,
  })
  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      className={cn(
        // overflow-clip, not overflow-hidden: the glows below overflow the
        // card, and an overflow-hidden box can still be scrolled by focus
        // returning to a control, which slid the date and ring out of view.
        'glass glass-highlight relative flex flex-col overflow-clip rounded-2xl p-3.5 md:p-5',
        className
      )}
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        <TodayHeading />
        <button
          type="button"
          onClick={() => setTargetsOpen(true)}
          aria-label={t.dashboard.targets.edit}
          className="-my-1 -mr-2 inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-xs font-medium text-primary transition-colors hover:bg-primary/10 md:h-9"
        >
          <Pencil size={13} />
          <span className="max-[359px]:hidden">{t.dashboard.targets.edit}</span>
        </button>
      </div>

      <div className="flex flex-1 items-center gap-4 md:gap-6">
        {/* Left: calorie ring */}
        <div className="shrink-0">
          <TodayHero
            kcalIntake={kcalIntake}
            kcalGoal={kcalGoal}
          />
        </div>

        {/* Right: macro targets */}
        <div className="min-w-0 flex-1">
          <TodayMetrics
            protein={protein}
            proteinGoal={proteinGoal}
            carbs={carbs}
            carbsGoal={carbsGoal}
            fat={fat}
            fatGoal={fatGoal}
          />
        </div>
      </div>

      <Sheet>
        <SheetTrigger asChild>
          <button
            type="button"
            suppressHydrationWarning
            className="relative mt-3 flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-secondary/60 px-3 text-left transition-colors hover:bg-secondary"
          >
            <span className="inline-flex items-center gap-2 text-xs font-medium text-foreground">
              <UtensilsCrossed size={14} className="text-primary" aria-hidden />
              {t.dashboard.overview.todaysMeals}
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              {(() => {
                const dietLogs = dietSummary?.dietLogs ?? []
                const count = dietLogs.length
                const kcal = dietLogs.reduce((sum, log) => sum + (log.calories ?? 0), 0)
                if (mealsLoading) return '…'
                if (count === 0) return 'No meals yet'
                return `${count} ${count === 1 ? 'item' : 'items'} · ${kcal.toLocaleString()} ${t.common.kcal}`
              })()}
              <ChevronRight size={14} />
            </span>
          </button>
        </SheetTrigger>
        <SheetContent side="bottom" className="h-[85dvh] rounded-t-2xl p-0">
          <SheetHeader className="px-4 pt-5 pb-2">
            <SheetTitle className="font-display text-lg">{t.dashboard.overview.todaysMeals}</SheetTitle>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
            <TodayDietDetails userId={userId} onDietChanged={onDietChanged} />
          </div>
        </SheetContent>
      </Sheet>

      <NutritionTargetsDialog
        open={targetsOpen}
        onOpenChange={setTargetsOpen}
        onSaved={onTargetsSaved}
      />
    </motion.section>
  )
}
