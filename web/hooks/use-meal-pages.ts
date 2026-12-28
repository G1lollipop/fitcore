'use client'

import { useCallback, useState } from 'react'
import type { PhotoResult } from '@/components/log-form/meal-photo-upload'

/** What a photo or one typed line became, for a page of its own. */
export interface MealResult {
  sentence: string
  ids: string[]
  photo?: PhotoResult
  open: boolean
}

/**
 * Meals with a page, for as long as the app is open: a tap on the entry, on Today or on
 * phones in Record, opens it again. A meal goes by the id of its first entry.
 */
export function useMealPages() {
  const [pages, setPages] = useState<MealResult[]>([])
  const change = useCallback(
    (id: string, next: Partial<MealResult>) =>
      setPages((prev) => prev.map((meal) => (meal.ids[0] === id ? { ...meal, ...next } : meal))),
    []
  )
  const add = useCallback((meal: MealResult) => setPages((prev) => [...prev, meal]), [])
  const open = useCallback((id: string) => change(id, { open: true }), [change])
  /** The page this entry is on. False if it has none. */
  const openFor = (entryId: string) => {
    const meal = pages.find(({ ids }) => ids.includes(entryId))
    if (meal) open(meal.ids[0]!)
    return !!meal
  }
  return { pages, add, change, open, openFor }
}
