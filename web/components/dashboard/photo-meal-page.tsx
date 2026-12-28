'use client'

import { useEffect, useId, useRef, useState } from 'react'
import type { ParsedMealPhoto } from '@/app/actions/parseFoodFromPhoto'
import type { DietLogItem } from '@/app/actions/types'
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
import { TellAi } from '@/components/dashboard/tell-ai'
import { useMealPhoto } from '@/components/log-form/meal-photo-context'
import type { PhotoResult } from '@/components/log-form/meal-photo-upload'
import { PortionPicker } from '@/components/log-form/portion-picker'
import { Button } from '@/components/ui/button'
import { DialogTitle } from '@/components/ui/dialog'
import { useBackAsks } from '@/hooks/use-back-asks'
import { useMealParts } from '@/hooks/use-meal-parts'
import { useToast } from '@/hooks/use-toast'
import { useTakeBack } from '@/hooks/use-undo-log'
import { useT } from '@/lib/i18n/provider'
import { clockLabel } from '@/lib/metrics/day-line'
import { shownCalories, type Portion } from '@/lib/metrics/meal-parts'
import { cn } from '@/lib/utils'
import { formatDayLabel, getTodayDate, minutesOfDay } from '@/lib/utils/date'
import { saysHowMuch } from '@/lib/utils/said-amount'

/** From here on a meal is often shared, so "A little" is offered too. */
const SHARED_FROM = 4

interface PhotoMealPageProps {
  open: boolean
  photo: PhotoResult
  /** The meal as it is now; missing once it was deleted. */
  log?: DietLogItem
  /** Nobody has checked the numbers yet. */
  marked: boolean
  /** The meal stays as it is, stored or not. A draft is asked about first. */
  onClose: () => void
  /** The main button: the meal is right. */
  onDone: () => void
  /** Opens the form for the name and numbers. */
  onEditNumbers: () => void
  /** The AI read the photo again, and the meal has its new values. */
  onReread: (parsed: ParsedMealPhoto) => void
  /** A meal that is stored already. */
  stored?: StoredProps & {
    onEditTime: () => void
    /** Opened from a list: Undo takes back what was changed here, not the meal. */
    earlier?: boolean
  }
  /** A meal the AI was not sure about: nothing is stored before the main button. */
  draft?: {
    /** Why it has to be checked. */
    reason: string
    saving: boolean
    error?: string
    onChange: (row: DietLogItem) => void
  }
}

const NOTHING = () => {}
/** As long as `animate-arrive` in app/globals.css. */
const DOUBLE_TAP_MS = 500

/** A photographed meal: how much of it was eaten, and the foods in it to leave out or correct. */
export function PhotoMealPage({
  open,
  photo,
  log,
  marked,
  onClose,
  onDone,
  onEditNumbers,
  onReread,
  stored,
  draft,
}: PhotoMealPageProps) {
  const t = useT()
  const text = t.dashboard.mealPage
  const { toast } = useToast()
  const entries: DayEntry[] = log ? [{ kind: 'food', log }] : []
  const { undoing, takeBack } = useTakeBack(entries, stored?.onChanged ?? NOTHING)
  const [failed, setFailed] = useState<string>()
  // A failure is about what was done while the page was open, not the next time it is.
  const [wasOpen, setWasOpen] = useState(open)
  /** Undo stays for as long as the page does, also once the numbers were corrected by hand. */
  const [undoable, setUndoable] = useState(marked)
  if (open !== wasOpen) {
    setWasOpen(open)
    setFailed(undefined)
    setUndoable(marked)
  }
  const inSight = useRef(open)
  useEffect(() => {
    inSight.current = open
  }, [open])
  const meal = useMealParts(photo, log, stored?.onChanged ?? NOTHING, {
    onDraft: draft?.onChange,
    date: stored?.date,
    onFailed: (title, description) => {
      if (inSight.current) setFailed(`${title}. ${description}`)
      else toast({ variant: 'destructive', title, description })
    },
  })
  const row = useOpenRow<number>()
  /** Where the box for a correction is open: at a food's row, or for the meal. */
  const [telling, setTelling] = useState<number | 'meal' | null>(null)
  const [asked, setAsked] = useState(false)
  /** Words typed for the AI and not sent: the main button sends them, or they would be lost. */
  const [unsent, setUnsent] = useState(false)
  const [storing, setStoring] = useState(false)
  const tellId = useId()
  /**
   * The main button sent the words, and is Done or Save again as soon as there is an answer.
   * A refusal can come at once: the second tap of a double tap must not press that too.
   */
  const sentHere = useRef(false)
  const heldUntil = useRef(0)
  /** Closing would throw the meal away: the footer asks. */
  const [asking, setAsking] = useState(false)
  /** The photo's note, until the user says it was about something else. */
  const [note, setNote] = useState(photo.caption)
  useCloseWhenGone(open, !log, onClose)
  // Not while it is being saved, like Close: a meal thrown away then would still be stored.
  // Nor for a meal that still waits for its turn behind another one.
  const { turns } = useMealPhoto()
  const asksBack = !!draft && open && turns[0] === log?.id
  useBackAsks(asksBack, () => !draft?.saving && setAsking(true))
  if (!log) return null

  const { parts, whole, portions } = meal
  const saving = undoing || !!stored?.moving || !!draft?.saving
  const busy = saving || asked
  const error = failed ?? draft?.error
  const left = portions.filter((portion) => portion !== 0).length
  const calories = shownCalories(parts, portions, whole)
  const change = (step: () => void) => {
    setFailed(undefined)
    step()
  }

  const undo = async () => {
    if (!(await takeBack())) return
    if (note) photo.putNoteBack?.()
    onClose()
  }
  const notAbout = () => {
    if (photo.putNoteBack?.()) setNote('')
    else {
      toast({
        title: t.dashboard.photoResult.barNotEmpty,
        description: t.dashboard.photoResult.barNotEmptyDesc,
      })
    }
  }
  const close = () => {
    if (saving) return
    // An answer that is still on its way is not wanted any more.
    setTelling(null)
    if (!draft) onClose()
    else setAsking(!asking)
  }

  const tellAi = (about?: string) => (
    <TellAi
      id={tellId}
      photo={photo}
      note={note}
      about={about}
      parts={parts}
      onAsking={(asking) => {
        setAsked(asking)
        if (asking || !sentHere.current) return
        sentHere.current = false
        heldUntil.current = performance.now() + DOUBLE_TAP_MS
      }}
      onUnsent={setUnsent}
      storing={storing}
      onAnswer={async (parsed, words) => {
        setFailed(undefined)
        setStoring(true)
        const kept = await meal.replace(
          { foodName: parsed.food_name, parts: parsed.parts },
          saysHowMuch(words) && telling !== null ? telling : undefined
        )
        setStoring(false)
        if (kept) onReread(parsed)
        return kept
      }}
      onClose={() => setTelling(null)}
    />
  )
  const [only] = parts

  // The AI's own note says which amount of a label it used. Of a meal it only repeats the page.
  const source =
    photo.fromLabel && [t.dashboard.photoResult.fromLabel, photo.notes].filter(Boolean).join('. ')

  return (
    <MealFrame
      id={log.id}
      open={open}
      onClose={close}
      asksBack={asksBack}
      onEscape={telling === null ? undefined : () => !storing && setTelling(null)}
      action={
        stored?.earlier ? (
          meal.changed && (
            <Button
              variant="ghost"
              className="h-11 px-3 text-[15px] md:h-11"
              disabled={busy}
              aria-label={text.undoAria}
              onClick={() => {
                row.close()
                change(meal.undoChanges)
              }}
            >
              {t.dashboard.result.undo}
            </Button>
          )
        ) : stored && (marked || undoable) && (
          <Button
            variant="ghost"
            className="h-11 px-3 text-[15px] md:h-11"
            disabled={busy}
            onClick={() => void undo()}
          >
            {undoing ? t.dashboard.result.undoing : t.dashboard.result.undo}
          </Button>
        )
      }
      footer={
        asking ? (
          <div role="group" aria-label={text.discardAsk}>
            <p role="alert" className="pb-2 text-center text-[15px] font-semibold">
              {text.discardAsk}
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                className="h-14 flex-1 text-base md:h-14"
                autoFocus
                onClick={() => setAsking(false)}
              >
                {text.keep}
              </Button>
              <Button
                variant="destructive"
                className="h-14 flex-1 text-base md:h-14"
                onClick={onClose}
              >
                {text.discard}
              </Button>
            </div>
          </div>
        ) : (
          <>
            {error && (
              <p role="alert" className="pb-2 text-sm font-medium text-destructive">
                {error}
              </p>
            )}
            {unsent && !busy ? (
              <Button
                type="submit"
                form={tellId}
                onClick={() => {
                  sentHere.current = true
                }}
                className="h-14 w-full text-lg font-bold md:h-14"
              >
                {text.tell.sendWords}
              </Button>
            ) : (
              <MainButton
                label={draft ? text.save : text.done}
                calories={log.calories}
                busy={draft?.saving}
                disabled={busy}
                onClick={() => {
                  if (performance.now() >= heldUntil.current) onDone()
                }}
              />
            )}
          </>
        )
      }
    >
      <div className="flex items-start gap-3.5">
        {photo.previewUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={photo.previewUrl}
            alt={t.dashboard.photoResult.photoAlt}
            className="size-18 shrink-0 rounded-2xl object-cover"
          />
        )}
        <div className="min-w-0 flex-1 space-y-1" aria-live="polite">
          <DialogTitle className="text-xl leading-snug first-letter:uppercase wrap-anywhere">
            {log.food_name}
          </DialogTitle>
          <Total calories={log.calories} marked={marked} />
          <p className="text-sm text-muted-foreground">
            {parts.length === 1 && only?.amount && `${only.amount} · `}
            {t.nutrition.macroLine(
              Math.round(log.protein),
              Math.round(log.carbs),
              Math.round(log.fat)
            )}
          </p>
        </div>
      </div>

      {draft && <p className="pt-3 text-[15px] font-semibold">{draft.reason}</p>}
      {source && (
        <p className="pt-2 text-sm leading-snug text-muted-foreground wrap-anywhere">{source}</p>
      )}
      {note && (
        <div className="flex flex-wrap items-center gap-x-3 pt-1 text-sm text-muted-foreground">
          <p className="py-1 wrap-anywhere">{text.note(note)}</p>
          {stored && photo.putNoteBack && (
            <button
              type="button"
              disabled={busy}
              onClick={notAbout}
              aria-label={t.dashboard.photoResult.notAboutAria}
              className={cn(linkButton, 'text-sm')}
            >
              {t.dashboard.photoResult.notAbout}
            </button>
          )}
        </div>
      )}
      {stored && <MovedLine {...stored} words={note} entries={entries} disabled={busy} />}
      <div className="flex flex-wrap items-center gap-x-2 text-[15px]">
        <span className="text-muted-foreground">{text.wrong}</span>
        {photo.sent && (
          <button
            type="button"
            disabled={busy}
            aria-expanded={telling === 'meal'}
            onClick={() => setTelling(telling === 'meal' ? null : 'meal')}
            className={cn(linkButton, 'mr-2')}
          >
            {text.tell.open}
          </button>
        )}
        <button type="button" disabled={busy} onClick={onEditNumbers} className={linkButton}>
          {photo.sent ? text.byHand : t.amounts.editNumbers}
        </button>
      </div>
      {telling === 'meal' && tellAi()}

      <section className="on-panel mt-1 rounded-3xl bg-panel p-3">
        <h3 className="px-1 pb-2 text-[17px] font-bold">{t.amounts.howMuch}</h3>
        <PortionPicker
          name={log.food_name}
          value={whole}
          onChange={(portion: Portion) => change(() => meal.setWhole(portion))}
          shared={parts.length >= SHARED_FROM}
          disabled={busy}
        />
      </section>

      {parts.length > 1 && (
        <section className="pt-5">
          <h3 className="text-[17px] font-bold">{text.inMeal}</h3>
          <ul className="divide-y divide-border">
            {parts.map((part, i) => {
              const portion = portions[i]!
              return (
                <FoodRow
                  key={i}
                  name={part.name}
                  detail={[part.amount, portion !== 1 && t.amounts.portions[portion]]
                    .filter(Boolean)
                    .join(' · ')}
                  calories={calories[i]!}
                  removed={portion === 0}
                  disabled={busy}
                  open={row.open === i}
                  onTap={() => {
                    if (telling !== 'meal') setTelling(null)
                    row.toggle(i)
                  }}
                  onRemove={
                    left > 1
                      ? () => {
                          row.close()
                          change(() => meal.setPortion(i, 0))
                        }
                      : undefined
                  }
                  onPutBack={() => change(() => meal.setPortion(i, 1))}
                >
                  <PortionPicker
                    name={part.name}
                    value={portion}
                    onChange={(next: Portion) => change(() => meal.setPortion(i, next))}
                    disabled={busy}
                  />
                  {photo.sent && telling !== i && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setTelling(i)}
                      className={cn(linkButton, 'h-auto min-h-11 w-full text-left wrap-anywhere')}
                    >
                      {text.tell.notThis(part.name)}
                    </button>
                  )}
                  {telling === i && tellAi(part.name)}
                </FoodRow>
              )
            })}
          </ul>
        </section>
      )}

      {stored && (
        <TimeLine
          date={stored.date}
          loggedAt={log.logged_at}
          disabled={busy}
          onEdit={stored.onEditTime}
        />
      )}
    </MealFrame>
  )
}

function TimeLine({
  date,
  loggedAt,
  disabled,
  onEdit,
}: {
  date: string
  loggedAt: string
  disabled: boolean
  onEdit: () => void
}) {
  const t = useT()
  const text = t.dashboard.mealPage
  const time = clockLabel(minutesOfDay(loggedAt))
  return (
    <div className="flex items-center justify-between gap-3 pt-3 text-[15px]">
      <span className="text-muted-foreground">
        {date === getTodayDate()
          ? text.today(time)
          : text.onDay(formatDayLabel(date, t.common.locale), time)}
      </span>
      <button
        type="button"
        disabled={disabled}
        onClick={onEdit}
        aria-label={text.changeTimeAria}
        className={linkButton}
      >
        {text.changeTime}
      </button>
    </div>
  )
}
