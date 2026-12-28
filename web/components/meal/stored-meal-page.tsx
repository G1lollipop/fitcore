'use client'

import type { DietLogItem } from '@/app/actions/types'
import { PhotoMealPage } from '@/components/dashboard/photo-meal-page'

const NOTHING = () => {}

interface StoredMealPageProps {
  /** The entry as the list has it now; missing once it was deleted or moved. */
  log?: DietLogItem
  /** The day it is on. */
  date: string
  marked: boolean
  onClose: () => void
  /** The meal is right. */
  onChecked?: () => void
  /** Opens the form: on the name and numbers, or on the day and time. */
  onEdit: (log: DietLogItem, byHand: boolean) => void
  /** See `onChanged` in the result panel. */
  onChanged: (patchedDate?: string) => void
}

/**
 * The meal page of an entry that was stored with its foods, opened from a list. Its photo is
 * gone, so there is nothing the AI could read again. Render it while it is open, with the
 * entry's id as its key.
 */
export function StoredMealPage({
  log,
  date,
  marked,
  onClose,
  onChecked,
  onEdit,
  onChanged,
}: StoredMealPageProps) {
  return (
    <PhotoMealPage
      open
      photo={{ caption: '', foodName: log?.food_name ?? '', parts: [], fromLabel: false }}
      log={log}
      marked={marked}
      onClose={onClose}
      onDone={() => {
        onChecked?.()
        onClose()
      }}
      onEditNumbers={() => log && onEdit(log, true)}
      onReread={NOTHING}
      stored={{
        date,
        earlier: true,
        onMove: NOTHING,
        moving: false,
        onChanged,
        onEditTime: () => log && onEdit(log, false),
      }}
    />
  )
}
