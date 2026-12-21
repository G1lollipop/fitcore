'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Check, CornerDownLeft, Loader2, Mic, PencilLine, RotateCcw } from 'lucide-react'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import { useDashboardActions } from '@/lib/queries/dashboard'
import { useHistoryActions } from '@/lib/queries/history'
import { useMealPhoto } from '@/components/log-form/meal-photo-context'
import { DietLogEditDialog } from '@/components/log-form/diet-log-edit-dialog'
import { getTodayDate } from '@/lib/utils/date'
import { useSpeechInput } from '@/hooks/use-speech-input'
import type { DietLogItem } from '@/app/actions/types'
import { cn } from '@/lib/utils'
import {
  takeFailedRequest,
  takeRequestId,
  useCanRetry,
} from '@/lib/utils/quick-log-request-id'
import {
  runSafely,
  sendQuickLog,
  startQuickLogAttempt,
  summarizeQuickLogItems,
  trackQuickLogSignedOut,
} from '@/lib/utils/quick-log-submit'
interface HomeLogBarProps {
  userId?: string
  /** Background reconcile after a successful optimistic patch. */
  onLogged?: () => void
  className?: string
}

type Feedback =
  | { kind: 'success'; text: string }
  /** Neutral: nothing went wrong and nothing was saved (e.g. "Nothing to log"). */
  | { kind: 'info'; text: string }
  | { kind: 'error'; text: string; retry?: { text: string; requestId: string } }

/**
 * Always-visible natural-language logging bar for the home tab — the product's
 * primary action ("logging is the protagonist").
 *
 * Submitting is fully non-blocking: the input clears and stays usable while an
 * optimistic `pending: true` placeholder is dropped into today's History cache
 * (mirroring the meal-timeline pattern). `quickLog` runs in the background; on
 * success the placeholder is swapped for the parsed food/workout rows and the
 * dashboard rings are patched, on failure it's removed and a retry is offered.
 *
 * A camera button reuses the existing meal-photo picker.
 */
export function HomeLogBar({ userId, onLogged, className }: HomeLogBarProps) {
  const t = useT()
  const { applyQuickLogItems, applyDietLog } = useDashboardActions()
  const history = useHistoryActions()
  const { openPicker } = useMealPhoto()
  const inputRef = useRef<HTMLInputElement>(null)
  const speechBaseRef = useRef('')
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  /** `failedId`: the text is a failed entry put back here, not edited or sent since. */
  const [draft, setDraft] = useState<{ text: string; failedId?: string }>({ text: '' })
  const { text } = draft
  const [pendingCount, setPendingCount] = useState(0)
  const [lastFeedback, setFeedback] = useState<Feedback | null>(null)
  const [manualOpen, setManualOpen] = useState(false)

  // The ⌘K bar can retry a failed entry too. Then hide our Retry (it returns if
  // that attempt fails as well) and empty the input, where Enter would log the
  // entry a second time.
  const retry = lastFeedback?.kind === 'error' ? lastFeedback.retry : undefined
  const canRetry = useCanRetry(userId, retry?.requestId)
  const feedback = retry && !canRetry ? null : lastFeedback
  const draftCanRetry = useCanRetry(userId, draft.failedId)
  if (draft.failedId && !draftCanRetry) setDraft({ text: '' })

  useEffect(
    () => () => {
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current)
    },
    []
  )

  const showFeedback = useCallback((fb: Feedback) => {
    setFeedback(fb)
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current)
    // Keep an actionable retry visible until the user retries or submits
    // something else; an ambiguous server response can arrive after 5 seconds.
    if (fb.kind === 'error' && fb.retry) {
      feedbackTimer.current = null
      return
    }
    feedbackTimer.current = setTimeout(() => setFeedback(null), 5000)
  }, [])

  /** Put a failed entry back in the input — unless the user has typed something new since. */
  const restoreInput = useCallback((failedText: string, requestId: string) => {
    setDraft((current) =>
      current.text.trim() ? current : { text: failedText, failedId: requestId }
    )
  }, [])

  const submit = useCallback(
    (raw: string, retryRequestId?: string) => {
      const trimmed = raw.trim()
      if (!trimmed) return
      const startedAt = startQuickLogAttempt('home_log_bar')
      if (!userId) {
        trackQuickLogSignedOut('home_log_bar', startedAt)
        showFeedback({ kind: 'error', text: t.logForm.quick.loginFirst })
        return
      }
      const requestId = retryRequestId
        ? takeFailedRequest(userId, retryRequestId)
        : takeRequestId(userId, trimmed)
      if (!requestId) return // already retried from the ⌘K bar

      setFeedback(null)
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current)

      // Clear + keep the input usable immediately — the user can log again
      // without waiting for the model.
      setDraft({ text: '' })

      const today = getTodayDate()
      const tempId = `pending-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      const placeholder: DietLogItem = {
        id: tempId,
        food_name: trimmed,
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
        logged_at: new Date().toISOString(),
        pending: true,
      }
      history.addPendingFood(today, placeholder)
      setPendingCount((c) => c + 1)

      void (async () => {
        try {
          const outcome = await sendQuickLog({
            userId,
            text: trimmed,
            requestId,
            entryPoint: 'home_log_bar',
            startedAt,
          })
          if (outcome.kind === 'refused' || outcome.kind === 'lost') {
            runSafely('remove placeholder', () => history.removeFood(today, tempId))
            restoreInput(trimmed, requestId)
            showFeedback({
              kind: 'error',
              text:
                outcome.kind === 'refused'
                  ? tError(t, outcome.error)
                  : t.logForm.quick.tryLater,
              retry: { text: trimmed, requestId },
            })
            return
          }
          if (outcome.kind === 'nothingToLog') {
            // A question, reminder or plan: drop the placeholder, touch no
            // totals, and say so without an error or a retry.
            runSafely('remove placeholder', () => history.removeFood(today, tempId))
            runSafely('feedback update', () =>
              showFeedback({ kind: 'info', text: t.logForm.quick.nothingToLog })
            )
            return
          }
          // Confirmed save (A4): downstream UI/cache/callback failures must
          // never reclassify this save as failed or restore its request id.
          runSafely('dashboard patch', () => applyQuickLogItems(outcome.items))
          const historyPatched = runSafely('history patch', () =>
            history.applyResolvedQuickLog(today, tempId, outcome.items)
          )
          if (!historyPatched) {
            runSafely('remove placeholder', () => history.removeFood(today, tempId))
          }
          runSafely('onLogged callback', () => onLogged?.())
          let feedbackText = t.logForm.quick.logged
          runSafely('summary formatting', () => {
            const summary = summarizeQuickLogItems(outcome.items, t)
            if (summary) feedbackText = `${t.logForm.quick.logged} · ${summary}`
          })
          runSafely('feedback update', () =>
            showFeedback({ kind: 'success', text: feedbackText })
          )
        } finally {
          setPendingCount((c) => Math.max(0, c - 1))
        }
      })()
    },
    [userId, applyQuickLogItems, history, onLogged, showFeedback, restoreInput, t]
  )

  const speech = useSpeechInput({
    lang: t.common.locale,
    onTranscript: (transcript) => {
      const base = speechBaseRef.current
      setDraft({ text: base ? `${base} ${transcript}` : transcript })
    },
    onError: (error) => {
      if (error === 'no-speech' || error === 'aborted') return
      showFeedback({ kind: 'error', text: t.logForm.quick.micError })
    },
  })

  const toggleMic = () => {
    if (speech.listening) {
      speech.stop()
      return
    }
    speechBaseRef.current = text.trim()
    speech.start()
    inputRef.current?.focus()
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      submit(text)
    }
  }

  // Manual structured food entry (secondary to the AI path). The dialog inserts
  // the row server-side for today; here we patch the dashboard rings + today's
  // History cache so it shows instantly, then reconcile.
  const handleManualCreated = useCallback(
    (created?: DietLogItem) => {
      if (!created) return
      applyDietLog(created)
      history.addPendingFood(getTodayDate(), created)
      onLogged?.()
      showFeedback({ kind: 'success', text: t.logForm.create.foodAdded })
    },
    [applyDietLog, history, onLogged, showFeedback, t]
  )

  const busy = pendingCount > 0

  return (
    <section
      className={cn(
        'glass glass-highlight relative flex flex-col gap-1.5 rounded-2xl border-primary/35 p-2.5',
        className
      )}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submit(text)
        }}
        className="relative flex flex-col gap-1.5"
      >
        {/* Line 1: Camera + Input + Send */}
        <div className="flex items-center gap-0.5 rounded-xl border border-border bg-card p-1 transition-[border-color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/25">
          <button
            type="button"
            onClick={openPicker}
            aria-label="Take meal photo"
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <Camera size={18} />
          </button>
          <input
            ref={inputRef}
            type="text"
            value={text}
            onChange={(e) => setDraft({ text: e.target.value })}
            onKeyDown={onKeyDown}
            placeholder={speech.listening ? t.logForm.quick.micListening : t.logForm.quick.homeSubtitle}
            aria-label={t.logForm.quick.homeTitle}
            className="h-10 min-w-0 flex-1 text-ellipsis bg-transparent px-1 text-base text-foreground outline-none placeholder:text-muted-foreground md:text-sm"
          />

          {speech.supported && (
            <button
              type="button"
              onClick={toggleMic}
              aria-label={speech.listening ? t.logForm.quick.micStop : t.logForm.quick.micStart}
              aria-pressed={speech.listening}
              className={cn(
                'inline-flex size-10 shrink-0 items-center justify-center rounded-lg transition-colors',
                speech.listening ? 'bg-destructive/15 text-destructive' : 'text-muted-foreground hover:bg-secondary'
              )}
            >
              <Mic size={18} className={speech.listening ? 'animate-pulse' : undefined} />
            </button>
          )}
          {text.trim() && (
            <button
              type="submit"
              aria-label={t.logForm.quick.submit}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground transition-colors hover:bg-primary/90"
            >
              <CornerDownLeft size={16} />
            </button>
          )}
        </div>

        {/* Line 2: Manual + quick-add suggestions */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setManualOpen(true)}
            className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          >
            <PencilLine size={13} />
            Manual
          </button>
          <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {['2 eggs', 'chicken breast', 'protein shake', 'rice bowl'].map((food) => (
              <button
                key={food}
                type="button"
                onClick={() => submit(food)}
                className="h-9 shrink-0 rounded-full bg-secondary/70 px-3 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              >
                {food}
              </button>
            ))}
          </div>
        </div>
      </form>

      {feedback ? (
        // The message truncates on its own so a long error cannot push Retry out.
        <p className="px-1 text-xs">
          <span
            className={cn(
              'flex min-w-0 items-center gap-1 font-medium',
              feedback.kind === 'success'
                ? 'text-primary'
                : feedback.kind === 'info'
                  ? 'text-muted-foreground'
                  : 'text-destructive'
            )}
          >
            {feedback.kind === 'success' ? <Check size={12} className="shrink-0" /> : null}
            <span className="truncate" title={feedback.text}>{feedback.text}</span>
            {feedback.kind === 'error' && feedback.retry ? (
              <button
                type="button"
                onClick={() => submit(feedback.retry!.text, feedback.retry!.requestId)}
                className="-my-2 ml-1 inline-flex h-9 shrink-0 items-center gap-1 rounded-lg px-2 font-semibold text-primary hover:bg-primary/10"
              >
                <RotateCcw size={12} />
                {t.logForm.quick.retry}
              </button>
            ) : null}
          </span>
        </p>
      ) : busy ? (
        <p className="truncate px-1 text-xs">
          <span className="inline-flex items-center gap-1 font-medium text-primary">
            <Loader2 size={11} className="animate-spin" />
            {t.logForm.quick.homeSubmitting}
          </span>
        </p>
      ) : null}

      <DietLogEditDialog
        mode="create"
        open={manualOpen}
        dateStr={getTodayDate()}
        onClose={() => setManualOpen(false)}
        onSuccess={handleManualCreated}
      />
    </section>
  )
}
