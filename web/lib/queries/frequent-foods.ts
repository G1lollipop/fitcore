'use client'

import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNowMinutes } from '@/hooks/use-now-minutes'
import { frequentFoods, type FrequentFood } from '@/lib/metrics/frequent-foods'
import { getTodayDate } from '@/lib/utils/date'
import { recordWeekNutrition } from './history-reads'

const NONE: FrequentFood[] = []
/** The order follows the clock in these steps, so it rarely moves while in view. */
const STEP = 30

/**
 * The user's frequent foods, from the week Record loads in the background. This
 * only watches that query and never reads anything itself, so it cannot delay a
 * log. `loading` ends without foods when the week could not be read.
 */
export function useFrequentFoods(userId?: string): { foods: FrequentFood[]; loading: boolean } {
  const today = getTodayDate()
  const now = Math.floor(useNowMinutes() / STEP) * STEP
  const { data, isPending } = useQuery({ ...recordWeekNutrition(today), enabled: false })
  const foods = useMemo(() => (data ? frequentFoods(data, today, now) : NONE), [data, today, now])
  return userId ? { foods, loading: isPending } : { foods: NONE, loading: false }
}
