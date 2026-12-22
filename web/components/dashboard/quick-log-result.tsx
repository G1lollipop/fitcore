'use client'

import { useState } from 'react'
import { deleteDietLog } from '@/app/actions/logFood'
import { deleteWorkoutLog } from '@/app/actions/logWorkout'
import { EntryRow, type DayEntry } from '@/components/dashboard/entry-row'
import { PhotoParts, usePhotoParts } from '@/components/dashboard/photo-parts'
import type { PhotoResult } from '@/components/log-form/meal-photo-upload'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import { ActionError } from '@/lib/errors'
import { useT } from '@/lib/i18n/provider'
import { useDashboardActions } from '@/lib/queries/dashboard'
import { useHistoryActions } from '@/lib/queries/history'
import { cn } from '@/lib/utils'
import { getTodayDate } from '@/lib/utils/date'
import { markSentence } from '@/lib/utils/mark-sentence'

interface QuickLogResultPanelProps {
  /** What the user typed. For a photo, the note sent with it, if any. */
  sentence: string
  /** Set when the entry came from a photo: its parts are listed to correct it. */
  photo?: PhotoResult
  /** The entries it became, in order, as they are now in today's logs. */
  entries: DayEntry[]
  /** Entries still waiting to be checked. */
  markedIds: ReadonlySet<string>
  onEdit: (entry: DayEntry) => void
  /** The user accepts the result, or everything in it is gone. */
  onDone: () => void
  /**
   * Fired after an undo. `patchedDate` is the day whose caches already match;
   * without it they have to be read from the server.
   */
  onChanged: (patchedDate?: string) => void
  className?: string
}

/**
 * What the AI made of the last Quick Log. The words it used are highlighted in
 * the user's own sentence when every entry can be found there; either way each
 * entry has a row whose estimated calories are highlighted until checked. A meal
 * photo is shown the same way, with the photo and its parts.
 */
export function QuickLogResultPanel({
  sentence,
  photo,
  entries,
  markedIds,
  onEdit,
  onDone,
  onChanged,
  className,
}: QuickLogResultPanelProps) {
  const t = useT()
  const text = t.dashboard.result
  const { toast } = useToast()
  const { removeLogs } = useDashboardActions()
  const history = useHistoryActions()
  const [undoing, setUndoing] = useState(false)
  /** The photo's note, until the user says it was about something else. */
  const [note, setNote] = useState(photo?.caption)

  const meal = photo && entries[0]?.kind === 'food' ? entries[0].log : undefined
  const photoParts = usePhotoParts(photo, meal, onChanged)

  const parts = markSentence(
    sentence,
    entries.map((e) => (e.kind === 'food' ? e.log.food_name : e.log.workout_name))
  )

  const notAboutMeal = () => {
    if (photo?.putNoteBack?.(true)) setNote('')
    else {
      toast({
        title: t.dashboard.photoResult.barNotEmpty,
        description: t.dashboard.photoResult.barNotEmptyDesc,
      })
    }
  }

  const undo = async () => {
    setUndoing(true)
    // Or a correction still being saved would find its entry gone.
    await photoParts.settled()
    const today = getTodayDate()
    const removed = new Set<string>()
    for (const { kind, log } of entries) {
      try {
        const res = await (kind === 'food' ? deleteDietLog(log.id) : deleteWorkoutLog(log.id))
        // Already deleted elsewhere is what Undo wanted too.
        if (!res.success && res.error !== ActionError.RECORD_NOT_FOUND) continue
        removed.add(log.id)
        if (kind === 'food') history.removeFood(today, log.id)
        else history.removeWorkout(today, log.id)
      } catch {
        // Lost request: it may or may not be deleted. The row stays, and the
        // read below settles it.
      }
    }
    removeLogs(removed)
    onChanged(removed.size === entries.length ? today : undefined)
    setUndoing(false)
    if (removed.size === entries.length) {
      if (note) photo?.putNoteBack?.()
      onDone()
    } else {
      toast({ variant: 'destructive', title: text.undoFailed, description: t.nutrition.tryLater })
    }
  }

  return (
    <section aria-label={text.title} className={cn('flex min-h-0 flex-col', className)}>
      {photo ? (
        <PhotoHeader
          photo={photo}
          note={note}
          onNotAbout={photo.putNoteBack && !undoing ? notAboutMeal : undefined}
        />
      ) : (
        <p className="line-clamp-4 shrink-0 pb-4 text-[1.3rem] leading-[1.45] break-words short-phone:line-clamp-3 short-phone:pb-2.5 short-phone:text-lg md:text-2xl md:leading-[1.45]">
          “
          {(parts ?? [{ text: sentence, marked: false }]).map((part, i) => {
            const entry = part.item === undefined ? undefined : entries[part.item]
            if (!entry || !markedIds.has(entry.log.id)) return <span key={i}>{part.text}</span>
            return (
              // A shortcut for pointers; the row below is the accessible control.
              <mark
                key={i}
                onClick={() => onEdit(entry)}
                className="cursor-pointer rounded-xs bg-mark box-decoration-clone px-1 py-0.5 text-mark-foreground"
              >
                {part.text}
              </mark>
            )
          })}
          ”
        </p>
      )}

      {/* On phones, two entries and the top of a third before it scrolls. */}
      <div className="-mx-2 overflow-y-auto overscroll-contain px-2 max-md:max-h-38">
        {entries.map((entry) => (
          <EntryRow
            key={entry.log.id}
            entry={entry}
            marked={markedIds.has(entry.log.id)}
            detailed
            settle
            onEdit={onEdit}
          />
        ))}
      </div>

      {/* Scrolls on its own, so the total above stays in sight while a part changes. */}
      {meal && photoParts.current && (
        <div className="overflow-y-auto overscroll-contain max-md:max-h-41 short-phone:max-h-29">
          <PhotoParts
            parts={photoParts.parts}
            portions={photoParts.portions}
            setPortion={photoParts.setPortion}
            marked={markedIds.has(meal.id)}
            disabled={undoing}
          />
        </div>
      )}

      <div className="flex shrink-0 gap-2 border-t border-border pt-3">
        <Button
          variant="outline"
          className="h-11 md:h-11"
          onClick={() => void undo()}
          disabled={undoing}
        >
          {undoing ? text.undoing : text.undo}
        </Button>
        <Button className="h-11 md:h-11" onClick={onDone} disabled={undoing}>
          {text.done}
        </Button>
      </div>
    </section>
  )
}

/** The photo beside the user's note, and where the numbers come from. */
function PhotoHeader({
  photo,
  note,
  onNotAbout,
}: {
  photo: PhotoResult
  note?: string
  /** The note was a line of its own, typed before the photo was taken. */
  onNotAbout?: () => void
}) {
  const text = useT().dashboard.photoResult
  const source = [photo.fromLabel && text.fromLabel, photo.notes].filter(Boolean).join('. ')
  return (
    <div className="flex shrink-0 items-center gap-3 pb-4 short-phone:pb-2.5">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={photo.previewUrl}
        alt={text.photoAlt}
        className="size-14 shrink-0 rounded-lg object-cover short-phone:size-12 md:size-20"
      />
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3">
          <p className="line-clamp-2 text-lg leading-snug wrap-anywhere md:text-2xl">
            {note ? `“${note}”` : text.fromPhoto}
          </p>
          {note && onNotAbout && (
            <button
              type="button"
              onClick={onNotAbout}
              aria-label={text.notAboutAria}
              className="-my-2 h-10 shrink-0 text-[13px] font-medium text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground"
            >
              {text.notAbout}
            </button>
          )}
        </div>
        {source && (
          <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-muted-foreground wrap-anywhere">
            {source}
          </p>
        )}
      </div>
    </div>
  )
}
