'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Loader2, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useToast } from '@/hooks/use-toast'
import { elapsedLoggingMs, trackLoggingEvent } from '@/lib/analytics/logging-events'
import { ActionError } from '@/lib/errors'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import { formatDayLabel, getTodayDate } from '@/lib/utils/date'
import type { LogMove } from '@/lib/utils/log-when'
import { newId } from '@/lib/utils/new-id'
import { isUnanswered, settle, type Unanswered } from '@/lib/utils/settle'
import { useEntryWhen, type EntryDays } from './when-fields'

/** What the food form and the workout form are opened with. */
export interface EntryFormProps<Log> {
  /** The entry being edited; `null` keeps the dialog closed (edit mode). */
  log?: Log | null
  /** `'edit'` (default) starts from `log` and changes it; `'create'` stores a new entry. */
  mode?: 'edit' | 'create'
  /** Controls visibility in create mode (edit mode derives it from `log`). */
  open?: boolean
  /** The day (YYYY-MM-DD) a new entry goes to, or the one an edited entry is on. */
  dateStr?: string
  onClose: () => void
  /**
   * Receives the entry as it is stored now, so callers can patch caches. `days` comes
   * with an edit: the day it was on, and the one it is on now.
   */
  onSuccess?: (saved?: Log, days?: EntryDays) => void
  /**
   * The form was closed after a save that got no answer, or a failed edit, so the entry may or
   * may not have been stored: read the day again, or both days of a move.
   */
  onUnconfirmed?: (days?: EntryDays) => void
  /** Offers Delete in edit mode. The caller deletes, and closes the dialog. */
  onDelete?: (log: Log) => void
}

interface Answer {
  success: boolean
  error?: string
}

/** Saving an entry from its form: its day and time, trying again, and what is said about it. */
export function useEntryForm<Log extends { id: string; logged_at: string }>({
  log,
  mode = 'edit',
  open,
  dateStr,
  onClose,
  onUnconfirmed,
}: EntryFormProps<Log>) {
  const t = useT()
  const { toast } = useToast()
  const isCreate = mode === 'create'
  const isOpen = isCreate ? !!open : (log ?? null) !== null
  const when = useEntryWhen()
  const [saving, setSaving] = useState(false)
  const startedAt = useRef<number | null>(null)
  // One id for everything this opening of the form sends, so trying again after
  // a lost answer cannot store the entry twice. Made on the first save.
  const draftRef = useRef<{ id: string | null; unanswered: boolean }>({ id: null, unanswered: false })

  useEffect(() => {
    startedAt.current = isOpen ? performance.now() : null
    draftRef.current = { id: null, unanswered: false }
  }, [isOpen, log?.id])

  const reasonOf = (error?: string) => (error ? tError(t, error) : t.logForm.edit.tryLater)

  return {
    isCreate,
    isOpen,
    when,
    saving,
    /** The day a new entry goes to, when that is not today. */
    earlierDay:
      isCreate && dateStr && dateStr < getTodayDate()
        ? formatDayLabel(dateStr, t.common.locale)
        : null,

    /** Call as the form opens, while rendering. */
    start: () => {
      when.start(isCreate ? undefined : log?.logged_at, dateStr)
      setSaving(false)
    },

    close: () => {
      if (draftRef.current.unanswered) onUnconfirmed?.(isCreate ? undefined : when.days)
      onClose()
    },

    /** Store a new entry. `null`: it was not, and the user has been told. */
    create: async <T extends Answer>(
      insert: (id: string, date?: string, time?: string) => Promise<T>,
      update: (id: string, move?: LogMove) => Promise<Answer>
    ): Promise<{ id: string; result: T | Answer } | null> => {
      setSaving(true)
      const draft = draftRef.current
      const id = (draft.id ??= newId())
      const { chosen } = when
      let result: T | Answer | Unanswered = await settle(
        chosen ? insert(id, chosen.date, chosen.time) : insert(id, dateStr)
      )
      // Refused after a lost answer: the earlier try was stored and the form has
      // changed since, so bring the stored entry up to date.
      if (draft.unanswered && result.error === ActionError.DB_INSERT_FAILED) {
        const updated = await settle(chosen ? update(id, chosen) : update(id))
        if (updated.success || isUnanswered(updated)) result = updated
      }
      if (result.success) return { id, result }
      setSaving(false)
      const lost = isUnanswered(result)
      if (lost) {
        draft.unanswered = true
        when.unconfirmed()
      }
      const reason = reasonOf(result.error)
      toast({
        variant: 'destructive',
        title: t.logForm.create.createFailed,
        description: lost ? `${reason} ${t.resilience.retrySafe}` : reason,
      })
      return null
    },

    /**
     * Change the entry that is open. `false`: it was not, and the user has been told.
     * `refused` are the answers that say for sure that nothing was stored.
     */
    update: async (
      save: (move?: LogMove) => Promise<Answer>,
      refused: readonly (string | undefined)[] = []
    ): Promise<boolean> => {
      setSaving(true)
      const result = await settle(when.chosen ? save(when.chosen) : save())
      if (result.success) return true
      setSaving(false)
      // Also after most errors: the server may have stored it and then met one.
      if (!refused.includes(result.error)) {
        draftRef.current.unanswered = true
        when.unconfirmed()
      }
      toast({
        variant: 'destructive',
        title: t.logForm.edit.updateFailed,
        description: reasonOf(result.error),
      })
      return false
    },

    trackEdit: (log_type: 'food' | 'workout', changedFields: number) => {
      if (changedFields === 0 && !when.chosen) return
      trackLoggingEvent('FitCore Logging Correction', {
        source: 'record',
        entry_point: 'record_editor',
        changed_field_count: changedFields + (when.chosen ? 1 : 0),
        log_type,
        elapsed_ms: elapsedLoggingMs(startedAt.current ?? performance.now()),
      })
    },

    /** Says that an edit is saved, or where the entry is now. */
    sayUpdated: (description: string) =>
      toast({
        title: when.moved
          ? t.entryTime.movedTo(formatDayLabel(when.days.to, t.common.locale))
          : t.logForm.edit.updated,
        description,
      }),
  }
}

/** The dialog around an entry's fields: its title, Cancel and Save. */
export function EntryDialog({
  open,
  saving,
  title,
  description,
  children,
  saveLabel,
  canSave,
  onSave,
  onClose,
}: {
  open: boolean
  saving: boolean
  title: string
  description: string
  children: ReactNode
  saveLabel: string
  canSave: boolean
  onSave: () => void
  onClose: () => void
}) {
  const t = useT()
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !saving) onClose()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t.common.cancel}
          </Button>
          <Button onClick={onSave} disabled={saving || !canSave}>
            {saving && <Loader2 className="animate-spin" />}
            {saveLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function DeleteEntryButton({
  label,
  onClick,
  disabled,
}: {
  label: string
  onClick: () => void
  disabled: boolean
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      className="-mb-1 -ml-3 h-11 px-3 text-destructive hover:text-destructive md:h-11"
      onClick={onClick}
      disabled={disabled}
    >
      <Trash2 aria-hidden />
      {label}
    </Button>
  )
}
