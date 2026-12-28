'use client'

import type { DayEntry } from '@/components/dashboard/entry-row'
import { PhotoMealPage } from '@/components/dashboard/photo-meal-page'
import { TypedMealPage } from '@/components/dashboard/typed-meal-page'
import type { MealResult } from '@/hooks/use-meal-pages'

interface MealPagesProps {
  pages: readonly MealResult[]
  /** The entries of today by id, as they are now. */
  byId: ReadonlyMap<string, DayEntry>
  /** The day they are on. */
  date: string
  userId: string
  markedIds: ReadonlySet<string>
  onMove: (entries: DayEntry[], date: string, time: string) => void
  moving: boolean
  onEdit: (entry: DayEntry, startByHand?: boolean) => void
  /** Closes a page, or gives it other values. */
  onChange: (id: string, next: Partial<MealResult>) => void
  /** The entries themselves were changed. See `onChanged` in the result panel. */
  onLogged: (patchedDate?: string) => void
  onChecked: (ids: string[]) => void
  /** The AI estimated this again, and nobody has checked that. */
  onEstimated: (ids: string[]) => void
}

/** The pages of the meals that were logged since the app was opened (`useMealPages`). */
export function MealPages({
  pages,
  byId,
  date,
  userId,
  markedIds,
  onMove,
  moving,
  onEdit,
  onChange,
  onLogged,
  onChecked,
  onEstimated,
}: MealPagesProps) {
  return pages.map(({ ids, sentence, photo, open }) => {
    const id = ids[0]!
    const entries = ids.flatMap((one) => byId.get(one) ?? [])
    const onClose = () => onChange(id, { open: false })
    const page = {
      open,
      onClose,
      onDone: () => {
        onChecked(entries.map((entry) => entry.log.id))
        onClose()
      },
    }
    const stored = { date, onMove, moving, onChanged: onLogged }
    if (!photo) {
      return (
        <TypedMealPage
          key={id}
          {...page}
          {...stored}
          userId={userId}
          sentence={sentence}
          ids={ids}
          entries={entries}
          markedIds={markedIds}
          onEdit={onEdit}
        />
      )
    }
    const [entry] = entries
    return (
      <PhotoMealPage
        key={id}
        {...page}
        photo={photo}
        log={entry?.kind === 'food' ? entry.log : undefined}
        marked={markedIds.has(id)}
        onEditNumbers={() => entry && onEdit(entry, true)}
        onReread={({ food_name: foodName, parts, fromLabel, notes }) => {
          onEstimated([id])
          onChange(id, { photo: { ...photo, foodName, parts, fromLabel, notes } })
        }}
        stored={{ ...stored, onEditTime: () => entry && onEdit(entry) }}
      />
    )
  })
}
