'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Loader2, XIcon } from 'lucide-react'
import type { DayEntry } from '@/components/dashboard/entry-row'
import { PastDayOffer } from '@/components/dashboard/quick-log-result'
import { useMealTurn } from '@/components/log-form/meal-photo-context'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBox, DialogClose, DialogOverlay, DialogPortal } from '@/components/ui/dialog'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'
import { addDays, formatDayLabel } from '@/lib/utils/date'
import { holdTaps } from '@/lib/utils/hold-taps'
import { pastDayHint } from '@/lib/utils/past-day'

/**
 * What the two meal pages are made of: `photo-meal-page.tsx` and `typed-meal-page.tsx`.
 */

const kcal = (value: number) => Math.round(value).toLocaleString('en-US')

export const linkButton =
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
export function MealFrame({ id, open, onClose, onEscape, asksBack, action, footer, children }: MealFrameProps) {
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
export function Total({ calories, marked }: { calories: number; marked: boolean }) {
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

export function MainButton({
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
export function FoodRow({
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
export function useOpenRow<T>() {
  const [open, setOpen] = useState<T | null>(null)
  return {
    open,
    toggle: (row: T) => setOpen(open === row ? null : row),
    close: () => setOpen(null),
  }
}

/** What every page about stored entries needs. */
export interface StoredProps {
  /** The day the entries are on. */
  date: string
  onMove: (entries: DayEntry[], date: string, time: string) => void
  moving: boolean
  /** See `onChanged` in the result panel. */
  onChanged: (patchedDate?: string) => void
}

/** The line said "last night". Under the name, before anything is chosen. */
export function MovedLine({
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
export function useCloseWhenGone(open: boolean, gone: boolean, close: () => void) {
  // The entry reaches the page behind a moment after the page opens.
  const [seen, setSeen] = useState(!gone)
  if (!gone && !seen) setSeen(true)
  useEffect(() => {
    if (open && seen && gone) close()
  })
}
