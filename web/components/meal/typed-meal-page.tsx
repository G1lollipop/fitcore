'use client'

import { useState } from 'react'
import type { DayEntry } from '@/components/dashboard/entry-row'
import {
  FoodRow,
  linkButton,
  MainButton,
  MealFrame,
  MovedLine,
  Total,
  useCloseWhenGone,
  useOpenRow,
  type StoredProps,
} from '@/components/dashboard/meal-page'
import { PortionPicker } from '@/components/log-form/portion-picker'
import { Button } from '@/components/ui/button'
import { DialogTitle } from '@/components/ui/dialog'
import { useDeleteEntry } from '@/hooks/use-delete-entry'
import { useMealParts } from '@/hooks/use-meal-parts'
import { useTakeBack } from '@/hooks/use-undo-log'
import { useT } from '@/lib/i18n/provider'

interface TypedMealPageProps extends StoredProps {
  userId: string
  open: boolean
  /** What the user typed. */
  sentence: string
  /** The entries it became, in order. */
  ids: readonly string[]
  /** Those that are logged today now. */
  entries: DayEntry[]
  markedIds: ReadonlySet<string>
  onClose: () => void
  onDone: () => void
  onEdit: (entry: DayEntry) => void
}

/** Three typed entries or more: each is an entry of its own, so an amount belongs to one of them. */
export function TypedMealPage({
  userId,
  open,
  sentence,
  ids,
  entries,
  markedIds,
  onClose,
  onDone,
  onEdit,
  ...stored
}: TypedMealPageProps) {
  const t = useT()
  const text = t.dashboard.mealPage
  const { undoing, takeBack } = useTakeBack(entries, stored.onChanged)
  const { leaveOut, putBack } = useDeleteEntry(userId)
  /** Entries left out here, as they were then. One is out only while it is not logged. */
  const [out, setOut] = useState<ReadonlyMap<string, DayEntry>>(new Map())
  const row = useOpenRow<string>()
  useCloseWhenGone(open, entries.length === 0, onClose)

  const busy = undoing || stored.moving
  const calories = entries.reduce(
    (sum, entry) => sum + (entry.kind === 'food' ? entry.log.calories : 0),
    0
  )
  const undo = async () => {
    if (await takeBack()) onClose()
  }

  return (
    <MealFrame
      id={ids[0]!}
      open={open && entries.length > 0}
      onClose={() => !busy && onClose()}
      action={
        <Button
          variant="ghost"
          className="h-11 px-3 text-[15px] md:h-11"
          disabled={busy}
          onClick={() => void undo()}
        >
          {undoing ? t.dashboard.result.undoing : t.dashboard.result.undo}
        </Button>
      }
      footer={<MainButton label={text.done} calories={calories} disabled={busy} onClick={onDone} />}
    >
      <DialogTitle className="sr-only">{text.typedTitle}</DialogTitle>
      <p className="pb-2 text-xl leading-snug wrap-anywhere">“{sentence}”</p>
      <Total calories={calories} marked={entries.some((entry) => markedIds.has(entry.log.id))} />
      <MovedLine {...stored} words={sentence} entries={entries} disabled={busy} />
      <h3 className="pt-4 text-[17px] font-bold">{text.inMeal}</h3>
      <ul className="divide-y divide-border">
        {ids.map((id) => {
          const entry = entries.find((one) => one.log.id === id)
          const shown = entry ?? out.get(id)
          if (!shown) return null
          return (
            <TypedRow
              key={id}
              entry={shown}
              removed={!entry}
              disabled={busy}
              open={row.open === id}
              onTap={() => (shown.kind === 'food' ? row.toggle(id) : onEdit(shown))}
              onEdit={() => onEdit(shown)}
              onRemove={
                entries.length > 1
                  ? () => {
                      setOut(new Map(out).set(id, shown))
                      row.close()
                      leaveOut(shown, stored.date)
                    }
                  : undefined
              }
              onPutBack={() => putBack(shown, stored.date)}
              onChanged={stored.onChanged}
            />
          )
        })}
      </ul>
    </MealFrame>
  )
}

function TypedRow({
  entry,
  onEdit,
  onChanged,
  ...props
}: {
  entry: DayEntry
  removed: boolean
  disabled: boolean
  open: boolean
  onTap: () => void
  onEdit: () => void
  onRemove?: () => void
  onPutBack: () => void
  onChanged: StoredProps['onChanged']
}) {
  const t = useT()
  const food = entry.kind === 'food' ? entry.log : undefined
  const { whole, setWhole } = useMealParts(undefined, food, onChanged)
  if (entry.kind === 'workout') {
    const { workout_name, calories_burned } = entry.log
    return (
      <FoodRow
        {...props}
        name={workout_name}
        detail={t.dashboard.overview.burned}
        calories={calories_burned}
        actionLabel={t.nutrition.editAria(workout_name)}
      />
    )
  }
  return (
    <FoodRow
      {...props}
      name={entry.log.food_name}
      detail={whole === 1 ? undefined : t.amounts.portions[whole]}
      calories={entry.log.calories}
    >
      <PortionPicker
        name={entry.log.food_name}
        value={whole}
        onChange={setWhole}
        disabled={props.disabled}
      />
      <button
        type="button"
        disabled={props.disabled}
        aria-label={t.nutrition.editAria(entry.log.food_name)}
        onClick={onEdit}
        className={linkButton}
      >
        {t.amounts.edit}
      </button>
    </FoodRow>
  )
}
