'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Loader2, XIcon } from 'lucide-react'
import type { ParsedMealPhoto } from '@/app/actions/parseFoodFromPhoto'
import type { DietLogItem } from '@/app/actions/types'
import type { DayEntry } from '@/components/dashboard/entry-row'
import { PastDayOffer } from '@/components/dashboard/quick-log-result'
import { useMealPhoto, useMealTurn } from '@/components/log-form/meal-photo-context'
import type { PhotoResult } from '@/components/log-form/meal-photo-upload'
import { PortionPicker } from '@/components/log-form/portion-picker'
import { TellAi } from '@/components/dashboard/tell-ai'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogBox,
  DialogClose,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from '@/components/ui/dialog'
import { useDeleteEntry } from '@/hooks/use-delete-entry'
import { useMealParts } from '@/hooks/use-meal-parts'
import { pressEscape } from '@/hooks/use-record-visit'
import { useToast } from '@/hooks/use-toast'
import { useTakeBack } from '@/hooks/use-undo-log'
import { useT } from '@/lib/i18n/provider'
import { clockLabel } from '@/lib/metrics/day-line'
import { shownCalories, type Portion } from '@/lib/metrics/meal-parts'
import { cn } from '@/lib/utils'
import { holdTaps } from '@/lib/utils/hold-taps'
import { addDays, formatDayLabel, getTodayDate, minutesOfDay } from '@/lib/utils/date'
import { pastDayHint } from '@/lib/utils/past-day'
import { saysHowMuch } from '@/lib/utils/said-amount'

const kcal = (value: number) => Math.round(value).toLocaleString('en-US')

/** From here on a meal is often shared, so "A little" is offered too. */
const SHARED_FROM = 4

const linkButton =
  'h-11 shrink-0 rounded-lg text-[15px] font-semibold underline underline-offset-4 disabled:opacity-50'

interface MealFrameProps {
  id: string
  open: boolean
  /** Close, Escape. */
  onClose: () => void
  /** Something open inside the page, which Escape closes first. */
  onEscape?: () => void
  /** The browser's Back does not close it (`useBackAsks`). */
  asksBack?: boolean
  /** At the end of the top line. */
  action?: ReactNode
  /** Always in sight, whatever is scrolled. */
  footer: ReactNode
  children: ReactNode
}

/**
 * The whole screen on phones, a box in the middle on wide ones. The middle is the only
 * thing that scrolls; Close stays at the top and the main button under the thumb.
 */
function MealFrame({ id, open, onClose, onEscape, asksBack, action, footer, children }: MealFrameProps) {
  const text = useT().dashboard.mealPage
  const shown = useMealTurn(id, open)
  useEffect(() => (shown ? holdTaps : undefined), [shown])
  return (
    <Dialog open={shown} onOpenChange={(next) => !next && onClose()}>
      <DialogPortal>
        <DialogOverlay />
        <DialogBox
          aria-describedby={undefined}
          data-meal-page
          data-asks-back={asksBack || undefined}
          // A tap that was meant for the page before must not close it.
          onInteractOutside={(e) => e.preventDefault()}
          onEscapeKeyDown={(e) => {
            if (!onEscape) return
            e.preventDefault()
            onEscape()
          }}
          className={cn(
            'fixed inset-0 z-50 flex h-dvh flex-col bg-background text-foreground outline-none',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 duration-200',
            'md:inset-auto md:top-1/2 md:left-1/2 md:h-auto md:max-h-[calc(100dvh-2rem)] md:w-full md:max-w-lg md:-translate-x-1/2 md:-translate-y-1/2 md:overflow-hidden md:rounded-3xl md:border md:border-border'
          )}
        >
          <div className="animate-arrive flex min-h-0 flex-1 flex-col">
            <div className="flex h-14 shrink-0 items-center justify-between pt-[env(safe-area-inset-top)] pr-2 pl-1.5 box-content md:px-3.5">
              <DialogClose
                aria-label={text.close}
                className="flex size-11 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                <XIcon size={22} aria-hidden />
              </DialogClose>
              {action}
            </div>
            <div
              data-meal-scroll
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 md:px-6"
            >
              {children}
            </div>
            <div className="shrink-0 border-t border-border px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:px-6">
              {footer}
            </div>
          </div>
        </DialogBox>
      </DialogPortal>
    </Dialog>
  )
}

/** The meal's calories: yellow, with a word beside it, until somebody has checked them. */
function Total({ calories, marked }: { calories: number; marked: boolean }) {
  const t = useT()
  return (
    <p className="text-xl leading-snug font-bold" data-testid="meal-total">
      {marked ? (
        <>
          <mark className="rounded-full bg-mark px-2.5 py-0.5 text-mark-foreground">
            {kcal(calories)} {t.common.kcal}
          </mark>{' '}
          <span className="text-sm font-medium text-muted-foreground">
            {t.dashboard.mealPage.estimate}
          </span>
        </>
      ) : (
        <>
          {kcal(calories)} {t.common.kcal}
        </>
      )}
    </p>
  )
}

function MainButton({
  label,
  calories,
  busy,
  disabled,
  onClick,
}: {
  label: string
  calories: number
  busy?: boolean
  disabled: boolean
  onClick: () => void
}) {
  const t = useT()
  return (
    <Button
      className="h-14 w-full gap-2 text-lg font-bold md:h-14"
      disabled={disabled}
      onClick={onClick}
    >
      {busy && <Loader2 className="animate-spin" aria-hidden />}
      {label}{' '}
      <span className="font-medium">
        {kcal(calories)} {t.common.kcal}
      </span>
    </Button>
  )
}

interface FoodRowProps {
  name: string
  /** Grey, under the name. */
  detail?: string
  calories: number
  removed: boolean
  disabled: boolean
  /** What a tap does, for screen readers, when it does not open the row. */
  actionLabel?: string
  /** What opens under the row. Without it a tap only calls `onTap`. */
  children?: ReactNode
  open?: boolean
  onTap: () => void
  /** Missing when it is the last one: Undo or Discard takes the whole meal away. */
  onRemove?: () => void
  onPutBack: () => void
}

/** One food of the meal. Leaving it out keeps its row, so nothing moves under the finger. */
function FoodRow({
  name,
  detail,
  calories,
  removed,
  disabled,
  actionLabel,
  children,
  open,
  onTap,
  onRemove,
  onPutBack,
}: FoodRowProps) {
  const t = useT()
  const text = t.dashboard.photoResult
  /** The button that was tapped goes away; keep the keyboard on the row. */
  const row = useRef<HTMLLIElement>(null)
  const tapped = useRef(false)
  const stay = (change: () => void) => () => {
    tapped.current = true
    change()
  }
  // Not in the tap itself: a stored entry leaves the list a moment later.
  useEffect(() => {
    if (tapped.current) row.current?.querySelector('button')?.focus()
    tapped.current = false
  }, [removed])
  if (removed) {
    return (
      <li ref={row} className="flex min-h-14 items-center gap-2 py-1">
        <span className="min-w-0 flex-1 text-[17px] leading-snug text-muted-foreground line-through wrap-anywhere">
          {name}
        </span>
        <button
          type="button"
          disabled={disabled}
          aria-label={text.putBackAria(name)}
          onClick={stay(onPutBack)}
          className={linkButton}
        >
          {text.putBack}
        </button>
      </li>
    )
  }
  return (
    <li ref={row} className="py-1">
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={disabled}
          aria-expanded={children ? open : undefined}
          onClick={onTap}
          className="-ml-2 flex min-h-14 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1 text-left transition-colors hover:bg-secondary"
        >
          {actionLabel && <span className="sr-only">{actionLabel}: </span>}
          <span className="min-w-0 flex-1">
            <span className="block text-[17px] leading-snug wrap-anywhere">{name}</span>
            {detail && <span className="block text-sm text-muted-foreground">{detail}</span>}
          </span>
          <span className="shrink-0 text-base">
            {kcal(calories)} {t.common.kcal}
          </span>
          {children && (
            <ChevronDown
              size={16}
              aria-hidden
              className={cn('shrink-0 text-muted-foreground', open && 'rotate-180')}
            />
          )}
        </button>
        {onRemove ? (
          <button
            type="button"
            disabled={disabled}
            aria-label={text.removeAria(name)}
            onClick={stay(onRemove)}
            className="-mr-2 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <XIcon size={18} aria-hidden />
          </button>
        ) : (
          <span className="-mr-2 size-11 shrink-0" />
        )}
      </div>
      {open && children && (
        <div className="flex flex-wrap items-center gap-2 pt-1 pb-2">{children}</div>
      )}
    </li>
  )
}

/** Which row is open. */
function useOpenRow<T>() {
  const [open, setOpen] = useState<T | null>(null)
  return {
    open,
    toggle: (row: T) => setOpen(open === row ? null : row),
    close: () => setOpen(null),
  }
}

/**
 * The browser's Back asks first, like Close, instead of leaving with a meal that is not
 * saved. It needs an entry in the history to go back from. That one stays when the page
 * closes, and the next page uses it again.
 */
function useBackAsks(active: boolean, ask: () => void) {
  const latest = useRef(ask)
  useEffect(() => {
    latest.current = ask
  })
  useEffect(() => {
    if (!active) return
    const stay = () => {
      const { state } = window.history
      if (!state?.mealPage) window.history.pushState({ ...state, mealPage: true }, '')
    }
    const onBack = () => {
      stay()
      // The editor over the page closes first. What was opened last is last in the document.
      const top = [...document.querySelectorAll('[role=dialog], [role=alertdialog]')]
        .filter((box) => box.getAttribute('data-state') === 'open')
        .at(-1)
      if (top && !top.hasAttribute('data-meal-page')) pressEscape()
      else latest.current()
    }
    stay()
    window.addEventListener('popstate', onBack)
    return () => window.removeEventListener('popstate', onBack)
  }, [active])
}

/** What every page about stored entries needs. */
interface StoredProps {
  /** The day the entries are on. */
  date: string
  onMove: (entries: DayEntry[], date: string, time: string) => void
  moving: boolean
  /** See `onChanged` in the result panel. */
  onChanged: (patchedDate?: string) => void
}

/** The line said "last night". Under the name, before anything is chosen. */
function MovedLine({
  words,
  entries,
  disabled,
  date,
  onMove,
  moving,
}: { words: string; entries: DayEntry[]; disabled: boolean } & Omit<StoredProps, 'onChanged'>) {
  const t = useT()
  const hint = pastDayHint(words)
  if (!hint) return null
  return (
    <PastDayOffer
      entries={entries}
      day={formatDayLabel(addDays(date, -1), t.common.locale)}
      choose={hint.mixed && entries.length > 1}
      moving={moving}
      disabled={disabled}
      onMove={(chosen) => onMove(chosen, date, hint.time)}
    />
  )
}

/** Closes a page whose entries were deleted or moved elsewhere, so that Undo there does not reopen it. */
function useCloseWhenGone(open: boolean, gone: boolean, close: () => void) {
  // The entry reaches the page behind a moment after the page opens.
  const [seen, setSeen] = useState(!gone)
  if (!gone && !seen) setSeen(true)
  useEffect(() => {
    if (open && seen && gone) close()
  })
}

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
