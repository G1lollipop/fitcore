'use client'

import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { frequentFoods, type FrequentFood } from '@/lib/metrics/frequent-foods'
import { getTodayDate, minutesOfDay } from '@/lib/utils/date'
import { recordWeekNutrition } from './history-reads'

const NONE: FrequentFood[] = []

/**
 * The time of day when the page was last opened or came back into view. It stands
 * still in between, or the foods would change places under the user's finger.
 */
function useMinutesWhenShown(): number {
  const [minutes, setMinutes] = useState(() => minutesOfDay(new Date()))
  useEffect(() => {
    const onChange = () => {
      if (document.visibilityState === 'visible') setMinutes(minutesOfDay(new Date()))
    }
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])
  return minutes
}

/**
 * The user's frequent foods, from the week Record loads in the background. This
 * only watches that query and never reads anything itself, so it cannot delay a
 * log. `loading` ends without foods when the week could not be read.
 */
export function useFrequentFoods(userId?: string): { foods: FrequentFood[]; loading: boolean } {
  const today = getTodayDate()
  const now = useMinutesWhenShown()
  const { data, isPending } = useQuery({ ...recordWeekNutrition(today), enabled: false })
  const foods = useMemo(() => (data ? frequentFoods(data, today, now) : NONE), [data, today, now])
  return userId ? { foods, loading: isPending } : { foods: NONE, loading: false }
}
