'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { DietLogItem } from '@/app/actions/types'
import { EntryRow, type DayEntry } from '@/components/dashboard/entry-row'
import { PhotoParts, reveal, useMealParts } from '@/components/dashboard/photo-parts'
import type { PhotoResult } from '@/components/log-form/meal-photo-upload'
import { PortionPicker } from '@/components/log-form/portion-picker'
import { Button } from '@/components/ui/button'
import { useToast } from '@/hooks/use-toast'
import { useUndoLog } from '@/hooks/use-undo-log'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'
import { addDays, formatDayLabel, getTodayDate } from '@/lib/utils/date'
import { markSentence } from '@/lib/utils/mark-sentence'
import { pastDayHint } from '@/lib/utils/past-day'
import { pendingSave } from '@/lib/utils/pending-saves'

interface QuickLogResultPanelProps {
  /** What the user typed. For a photo, the note sent with it, if any. */
  sentence: string
  /** Set when the entry came from a photo: its parts are listed to correct it. */
  photo?: PhotoResult
  /** The entries it became, in order, as they are now in today's logs. */
  entries: DayEntry[]
  /** The day they are on. */
  date: string
  /** Move entries to the day before `date`, at `time`. */
  onMove: (entries: DayEntry[], date: string, time: string) => void
  /** A move is on its way. */
  moving: boolean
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
 * entry has a row whose estimated calories are highlighted until checked, and each
 * food can be scaled there. A meal photo is shown the same way, with the photo and
 * its parts.
 */
export function QuickLogResultPanel({
  sentence,
  photo,
  entries,
  date,
  onMove,
  moving,
  markedIds,
  onEdit,
  onDone,
  onChanged,
  className,
}: QuickLogResultPanelProps) {
  const t = useT()
  const text = t.dashboard.result
  const { toast } = useToast()
  const undoLog = useUndoLog()
  const [undoing, setUndoing] = useState(false)
  const busy = undoing || moving
  /** The photo's note, until the user says it was about something else. */
  const [note, setNote] = useState(photo?.caption)

  const meal = photo && entries[0]?.kind === 'food' ? entries[0].log : undefined
  const photoParts = useMealParts(photo, meal, onChanged)

  /** Of several typed foods, the one whose portions are showing. A single one always shows them. */
  const [openId, setOpenId] = useState<string | null>(null)
  const foods = entries.filter((entry) => entry.kind === 'food').length
  const folds = (entry: DayEntry) => !photo && entry.kind === 'food' && foods > 1
  const edit = (entry: DayEntry) => {
    if (!busy) onEdit(entry)
  }
  const tap = (entry: DayEntry) => {
    if (folds(entry)) setOpenId(openId === entry.log.id ? null : entry.log.id)
    else edit(entry)
  }

  const hint = pastDayHint(photo ? (note ?? '') : sentence)
  const { listRef, below, showMore } = useRowsBelow()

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
    await Promise.all(entries.map((entry) => pendingSave(entry.log.id)))
    const today = getTodayDate()
    const gone = await undoLog(entries, today)
    onChanged(gone ? today : undefined)
    setUndoing(false)
    if (gone) {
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
          onNotAbout={photo.putNoteBack && !busy ? notAboutMeal : undefined}
        />
      ) : (
        <p className="line-clamp-4 shrink-0 pb-4 text-[1.3rem] leading-[1.45] break-words short-phone:line-clamp-3 short-phone:pb-2.5 max-[359px]:pb-1.5! short-phone:text-lg md:text-2xl md:leading-[1.45]">
          “
          {(parts ?? [{ text: sentence, marked: false }]).map((part, i) => {
            const entry = part.item === undefined ? undefined : entries[part.item]
            if (!entry || !markedIds.has(entry.log.id)) return <span key={i}>{part.text}</span>
            return (
              // A shortcut for pointers; the row below is the accessible control.
              <mark
                key={i}
                onClick={() => tap(entry)}
                className="cursor-pointer rounded-md bg-mark box-decoration-clone px-1 py-0.5 text-mark-foreground"
              >
                {part.text}
              </mark>
            )
          })}
          ”
        </p>
      )}

      {/* On phones, up to two entries take what they need. More of them share the room the
          page has left, and scroll once that is used up. */}
      <div
        ref={listRef}
        className={cn(
          '-mx-2 overflow-y-auto overscroll-contain px-2',
          entries.length > 2
            ? 'max-md:min-h-30 max-md:flex-1 max-md:basis-0'
            : 'max-md:max-h-44 short-phone:max-h-41',
          // A small phone also has to fit the offer below.
          entries.length > 2 && (hint ? 'max-md:min-h-28 short-phone:min-h-24' : 'short-phone:min-h-41')
        )}
      >
        {!photo && foods > 1 && (
          <p className="pt-2 pb-1 text-[13px] text-muted-foreground">
            {t.dashboard.photoResult.partHint(foods)}
          </p>
        )}
        {entries.map((entry) => {
          const marked = markedIds.has(entry.log.id)
          return (
            <div key={entry.log.id} data-result>
              {photo || entry.kind !== 'food' ? (
            <EntryRow
              entry={entry}
              marked={marked}
              detailed
              settle
              onEdit={edit}
            />
          ) : (
            <TypedFood
              log={entry.log}
              marked={marked}
              expanded={folds(entry) ? openId === entry.log.id : undefined}
              disabled={busy}
              brief={!!hint}
              onTap={() => tap(entry)}
              onEdit={() => edit(entry)}
              onChanged={onChanged}
            />
          )}
            </div>
          )
        })}
      </div>

      {/* Scrolls on its own, so the total above stays in sight while a part changes. */}
      {meal && photoParts.current && (
        <div
          className={cn(
            'overflow-y-auto overscroll-contain max-md:max-h-38 short-phone:max-h-27',
            // Then the panel has the room that is left, and this what is left in it.
            photoParts.parts.length > 2 && 'max-md:min-h-27 max-md:flex-1 max-md:basis-0'
          )}
        >
          <PhotoParts
            parts={photoParts.parts}
            portions={photoParts.portions}
            setPortion={photoParts.setPortion}
            marked={markedIds.has(meal.id)}
            disabled={busy}
          />
        </div>
      )}

      {hint && (
        <PastDayOffer
          entries={entries}
          day={formatDayLabel(addDays(date, -1), t.common.locale)}
          // One entry, or a line about one day only, needs no choice.
          choose={hint.mixed && entries.length > 1}
          moving={moving}
          disabled={busy}
          onMove={(chosen) => onMove(chosen, date, hint.time)}
        />
      )}

      <div className="flex shrink-0 gap-2 pt-3 max-[359px]:pt-2">
        <Button
          variant="outline"
          className="h-11 md:h-11"
          onClick={() => void undo()}
          disabled={busy}
        >
          {undoing ? text.undoing : text.undo}
        </Button>
        <Button className="h-11 md:h-11" onClick={onDone} disabled={busy}>
          {text.done}
        </Button>
        {below > 0 && (
          <button
            type="button"
            onClick={showMore}
            aria-label={text.moreAria(below)}
            className="ml-auto flex h-11 items-center gap-1 rounded-lg px-2 text-[13px] font-semibold transition-colors hover:bg-secondary"
          >
            {text.more(below)}
            <ChevronDown size={16} aria-hidden />
          </button>
        )}
      </div>
    </section>
  )
}

/**
 * How many entries of a scrolling list are not fully in sight below its edge, so that
 * none can be accepted without a sign that it is there.
 */
function useRowsBelow() {
  const listRef = useRef<HTMLDivElement>(null)
  const [below, setBelow] = useState(0)
  const hidden = () => {
    const list = listRef.current
    if (!list) return []
    const edge = list.getBoundingClientRect().bottom
    // The row itself, not the portions that open under it.
    return [...list.querySelectorAll('[data-result]')].filter(
      (row) => (row.querySelector('button') ?? row).getBoundingClientRect().bottom > edge + 1
    )
  }
  // After every render, because rows come, go and unfold; the count settles at once.
  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const measure = () => setBelow(hidden().length)
    measure()
    list.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    return () => {
      list.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
    }
  })
  return { listRef, below, showMore: () => reveal(hidden().at(-1) as HTMLElement) }
}

/** The line named the day before, but its entries count today. Nothing moves by itself. */
function PastDayOffer({
  entries,
  day,
  choose,
  moving,
  disabled,
  onMove,
}: {
  entries: DayEntry[]
  day: string
  /** The line is about today as well: the user picks what to move. */
  choose: boolean
  moving: boolean
  disabled: boolean
  onMove: (entries: DayEntry[]) => void
}) {
  const text = useT().dashboard.pastDay
  if (choose) {
    return (
      <div className="shrink-0 py-2">
        <p className="pb-1.5 text-[13px] text-muted-foreground">
          {moving ? text.moving : text.askWhich(day)}
        </p>
        <div className="-mx-px flex gap-2 overflow-x-auto px-px [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {entries.map((entry) => {
            const name = entry.kind === 'food' ? entry.log.food_name : entry.log.workout_name
            return (
              <Button
                key={entry.log.id}
                variant="outline"
                className="h-11 max-w-48 px-3 md:h-11"
                aria-label={text.moveOne(name)}
                disabled={disabled}
                onClick={() => onMove([entry])}
              >
                <span className="truncate">{name}</span>
              </Button>
            )
          })}
        </div>
      </div>
    )
  }
  return (
    <div className="flex shrink-0 items-center justify-between gap-3 py-2">
      <p className="text-[13px] text-muted-foreground">{text.ask(day)}</p>
      <Button
        variant="outline"
        className="h-11 md:h-11"
        disabled={disabled}
        onClick={() => onMove(entries)}
      >
        {moving ? text.moving : entries.length > 1 ? text.moveAll : text.move}
      </Button>
    </div>
  )
}

/** A food from the typed line, with the portions a photographed meal has. */
function TypedFood({
  log,
  marked,
  expanded,
  disabled,
  brief,
  onTap,
  onEdit,
  onChanged,
}: {
  log: DietLogItem
  marked: boolean
  /** Whether its portions show; `undefined` when they always do. */
  expanded?: boolean
  disabled: boolean
  /** There is an offer below that needs room. */
  brief: boolean
  onTap: () => void
  onEdit: () => void
  onChanged: (patchedDate?: string) => void
}) {
  const t = useT()
  const { portions, setPortion } = useMealParts(undefined, log, onChanged)
  const picker = (
    <PortionPicker
      name={log.food_name}
      value={portions[0]!}
      onChange={(portion) => setPortion(0, portion)}
      disabled={disabled}
    />
  )
  return (
    <div>
      <EntryRow
        entry={{ kind: 'food', log }}
        marked={marked}
        detailed
        settle
        actionLabel={expanded === undefined ? undefined : t.amounts.change}
        expanded={expanded}
        onEdit={onTap}
      />
      {expanded === undefined ? (
        <div className="px-px pb-2.5">
          <p
            className={cn(
              'pb-1.5 text-[13px] text-muted-foreground',
              // A small phone needs the line for the offer to move the entry.
              brief && 'short-phone:sr-only'
            )}
          >
            {t.amounts.howMuch}
          </p>
          {picker}
        </div>
      ) : (
        expanded && (
          <div ref={reveal} className="flex items-center gap-1.5 px-px pt-0.5 pb-2.5">
            {picker}
            <button
              type="button"
              disabled={disabled}
              aria-label={t.nutrition.editAria(log.food_name)}
              onClick={onEdit}
              className="h-11 shrink-0 rounded-lg px-2 text-[13px] font-semibold underline underline-offset-4 transition-colors hover:bg-secondary"
            >
              {t.amounts.edit}
            </button>
          </div>
        )
      )}
    </div>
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
