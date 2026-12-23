'use client'

import { ChevronRight } from 'lucide-react'
import type { DietLogItem } from '@/app/actions/types'
import { TodayDietDetails } from '@/components/dashboard/today-diet-details'
import type { EntryDays } from '@/components/log-form/when-fields'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { useT } from '@/lib/i18n/provider'

interface TodayMealsProps {
  userId?: string
  dietLogs: DietLogItem[]
  /** Entries the AI estimated that the user has not checked yet. */
  markedIds?: ReadonlySet<string>
  /** Reconcile Today after an edit or delete in the sheet. */
  onDietChanged?: (saved?: DietLogItem, days?: EntryDays) => void
}

/** Opens the day's food grouped by meal, with macros and Delete. */
export function TodayMeals({ userId, dietLogs, markedIds, onDietChanged }: TodayMealsProps) {
  const text = useT().dashboard.overview
  return (
    <Sheet>
      <SheetTrigger asChild>
        <button
          type="button"
          suppressHydrationWarning
          className="-mr-1 flex h-11 shrink-0 items-center gap-0.5 rounded-lg px-1 text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"
        >
          <span aria-hidden>{text.meals}</span>
          <span className="sr-only">
            {text.todaysMeals}, {text.items(dietLogs.length)}
          </span>
          <ChevronRight size={15} aria-hidden />
        </button>
      </SheetTrigger>
      <SheetContent side="bottom" className="h-[85dvh] rounded-t-2xl p-0">
        <SheetHeader className="px-4 pt-5 pb-2">
          <SheetTitle className="font-display text-lg">{text.todaysMeals}</SheetTitle>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
          <TodayDietDetails userId={userId} markedIds={markedIds} onDietChanged={onDietChanged} />
        </div>
      </SheetContent>
    </Sheet>
  )
}
