'use client'

import { useState, type ReactNode } from 'react'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import type { DayEntry } from '@/components/dashboard/entry-row'
import { StoredMealPage } from '@/components/dashboard/stored-meal-page'
import { DietLogEditDialog } from '@/components/log-form/diet-log-edit-dialog'
import type { EntryDays } from '@/components/log-form/when-fields'
import { WorkoutLogEditDialog } from '@/components/log-form/workout-log-edit-dialog'

interface EntryEditorOptions {
  /** The day the entries are on (`YYYY-MM-DD`). */
  date?: string
  /** The food entries of that day as the list has them now. */
  foods?: readonly DietLogItem[]
  /** Entries whose values are an unchecked AI estimate. */
  markedIds?: ReadonlySet<string>
  /** Another meal page is open behind the form and shows what is saved. */
  onMealPage?: boolean
  /** The meal page of this entry was closed with its main button: the meal is right. */
  onChecked: (id: string) => void
  /** The form saved an entry: `saved` is what it is now, and `days` where it was and is. */
  onSaved: (
    saved: DietLogItem | WorkoutLogItem,
    days: EntryDays | undefined,
    before: DayEntry
  ) => void
  /** Nobody knows whether the entry was stored. */
  onUnconfirmed: (kind: DayEntry['kind'], days?: EntryDays) => void
  /** The foods or the amount of a meal were changed. See `onChanged` in the result panel. */
  onMealChanged: (patchedDate?: string) => void
  /** Deletes an entry, and calls `then` once that is decided. */
  onDelete: (entry: DayEntry, then: () => void) => void
}

/**
 * How a stored entry opens on Today, in "Today's meals" and in Record: a meal that was stored
 * with its foods on its own page, every other entry on its form. `editor` has to be rendered.
 */
export function useEntryEditor({
  date,
  foods = [],
  markedIds,
  onMealPage = false,
  onChecked,
  onSaved,
  onUnconfirmed,
  onMealChanged,
  onDelete,
}: EntryEditorOptions): {
  open: (entry: DayEntry) => void
  edit: (entry: DayEntry, startByHand?: boolean) => void
  editor: ReactNode
} {
  const [editing, setEditing] = useState<DayEntry | null>(null)
  const [byHand, setByHand] = useState(false)
  /** The id of the meal whose page is open. */
  const [meal, setMeal] = useState<string | null>(null)

  /** The form of an entry: with `startByHand` a food's name and numbers, not how much was eaten. */
  const edit = (entry: DayEntry, startByHand = false) => {
    setByHand(startByHand)
    setEditing(entry)
  }
  const open = (entry: DayEntry) => {
    if (entry.kind === 'food' && entry.log.meal) setMeal(entry.log.id)
    else edit(entry)
  }

  const marked = (id: string) => !!markedIds?.has(id)
  const form = {
    dateStr: date,
    onClose: () => setEditing(null),
    onSuccess: (saved?: DietLogItem | WorkoutLogItem, days?: EntryDays) => {
      if (editing && saved) onSaved(saved, days, editing)
    },
    onDelete: () => {
      if (editing) onDelete(editing, () => setEditing(null))
    },
  }

  return {
    open,
    edit,
    editor: (
      <>
        {meal && date && (
          <StoredMealPage
            key={meal}
            log={foods.find((log) => log.id === meal)}
            date={date}
            marked={marked(meal)}
            onClose={() => setMeal(null)}
            onChecked={() => onChecked(meal)}
            onEdit={(log, startByHand) => edit({ kind: 'food', log }, startByHand)}
            onChanged={onMealChanged}
          />
        )}
        <DietLogEditDialog
          {...form}
          log={editing?.kind === 'food' ? editing.log : null}
          startByHand={byHand}
          quiet={!!meal || onMealPage}
          marked={!!editing && marked(editing.log.id)}
          onUnconfirmed={(days) => onUnconfirmed('food', days)}
        />
        <WorkoutLogEditDialog
          {...form}
          log={editing?.kind === 'workout' ? editing.log : null}
          onUnconfirmed={(days) => onUnconfirmed('workout', days)}
        />
      </>
    ),
  }
}
