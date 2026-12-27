'use client'

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Camera, Check, CornerDownLeft, Loader2, Mic, PencilLine, RotateCcw } from 'lucide-react'
import { useT } from '@/lib/i18n/provider'
import { tError } from '@/lib/i18n'
import { ActionError, isDemoLimit } from '@/lib/errors'
import { useDashboardActions } from '@/lib/queries/dashboard'
import { useHistoryActions } from '@/lib/queries/history'
import { useNowMinutes } from '@/hooks/use-now-minutes'
import { useFrequentFoods } from '@/lib/queries/frequent-foods'
import { useMealPhoto } from '@/components/log-form/meal-photo-context'
import { DemoSignUp } from '@/components/demo/sign-up'
import { FrequentFoods } from '@/components/dashboard/frequent-foods'
import { DietLogEditDialog } from '@/components/log-form/diet-log-edit-dialog'
import { withoutNote } from '@/lib/utils/photo-note'
import { getTodayDate } from '@/lib/utils/date'
import { micProblem, useSpeechInput } from '@/hooks/use-speech-input'
import type { QuickLogContextValue } from '@/hooks/use-quick-log'
import type { QuickLogResult } from '@/app/actions/quickLog'
import type { DietLogItem } from '@/app/actions/types'
import { cn } from '@/lib/utils'
import { takeFailedRequest, takeRequestId, useCanRetry } from '@/lib/utils/quick-log-request-id'
import {
  runSafely,
  sendQuickLog,
  startQuickLogAttempt,
  summarizeQuickLogItems,
  trackQuickLogSignedOut,
} from '@/lib/utils/quick-log-submit'
import { isComposing } from '@/lib/utils/composing'

interface HomeLogBarProps {
  userId?: string
  /** See `onLogged` in `QuickLogContextValue`. */
  onLogged?: QuickLogContextValue['onLogged']
  /**
   * Receives the typed line and the entries it became. A page that shows them
   * replaces this bar's own one-line confirmation.
   * `writing`: there are new words in the log bar by now.
   */
  onSaved?: (text: string, items: QuickLogResult[], writing: boolean) => void
  /**
   * One-tap examples, for a day with nothing in it yet. The user's own frequent
   * foods take their place, and stay for the whole day.
   */
  showExamples?: boolean
  /** Nothing was ever logged: one example that fills the bar, instead of the list. */
  firstLog?: boolean
  className?: string
}

type Feedback =
  | { kind: 'success'; text: string }
  /** Neutral: nothing went wrong and nothing was saved (e.g. "Nothing to log"). */
  | { kind: 'info'; text: string }
  | {
      kind: 'error'
      text: string
      /**
       * `byHand`: surely not saved, so adding it by hand cannot store it twice.
       * `demoOver`: a guest has no AI actions left, so signing up is the way on.
       */
      retry?: { text: string; requestId: string; byHand: boolean; demoOver: boolean }
    }

/**
 * Always-visible natural-language logging bar for the home tab — the product's
 * primary action ("logging is the protagonist").
 *
 * Submitting is fully non-blocking: the input clears and stays usable while an
 * optimistic `pending: true` placeholder is dropped into today's History cache
 * (mirroring the meal-timeline pattern). `quickLog` runs in the background; on
 * success the placeholder is swapped for the parsed food/workout rows and the
 * today's totals are patched, on failure it's removed and a retry is offered.
 *
 * The pencil opens manual entry and the camera the meal-photo picker.
 */
export function HomeLogBar({
  userId,
  onLogged,
  onSaved,
  showExamples = true,
  firstLog = false,
  className,
}: HomeLogBarProps) {
  const t = useT()
  const { applyQuickLogItems, applyDietLog } = useDashboardActions()
  const history = useHistoryActions()
  const { openPicker, notesInUse, barRef: inputRef } = useMealPhoto()
  const noteHintId = useId()
  const cameraHintId = useId()
  const nowMinutes = useNowMinutes()
  const { foods: frequent, loading: frequentLoading } = useFrequentFoods(userId)
  const speechBaseRef = useRef('')
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  /**
   * `failedId`: the text is a failed entry put back here, not edited or sent since.
   * `fromExample`: it began as the example for someone new.
   */
  const [draft, setDraft] = useState<{ text: string; failedId?: string; fromExample?: boolean }>({
    text: '',
  })
  const { text } = draft
  const [pendingCount, setPendingCount] = useState(0)
  const [lastFeedback, setFeedback] = useState<Feedback | null>(null)
  /** The form for adding by hand, while it is open; `failed` is the entry it is for. */
  const [manual, setManual] = useState<{ failed?: { text: string; requestId: string } } | null>(
    null
  )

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

  /** `after`: what to go back to once this has been read. */
  const showFeedback = useCallback((fb: Feedback, after: Feedback | null = null) => {
    setFeedback(fb)
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current)
    // Keep an actionable retry visible until the user retries or submits
    // something else; an ambiguous server response can arrive after 5 seconds.
    if (fb.kind === 'error' && fb.retry) {
      feedbackTimer.current = null
      return
    }
    feedbackTimer.current = setTimeout(() => setFeedback(after), 5000)
  }, [])

  /** Put a failed entry back in the input — unless the user has typed something new since. */
  const restoreInput = useCallback((failedText: string, requestId: string) => {
    setDraft((current) =>
      current.text.trim() ? current : { text: failedText, failedId: requestId }
    )
  }, [])

  /** Words that were typed while an entry was being read. */
  const writing = useCallback(() => !!inputRef.current?.value.trim(), [inputRef])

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
      // without waiting for the model. A Retry or an example leaves words that
      // are not sent yet.
      setDraft((current) => (current.text.trim() === trimmed ? { text: '' } : current))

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
              text: tError(t, outcome.error),
              retry: {
                text: trimmed,
                requestId,
                // Without an answer, or when the database gave none, it may be saved.
                byHand:
                  outcome.kind === 'refused' && outcome.error !== ActionError.DB_INSERT_FAILED,
                demoOver: isDemoLimit(outcome.error),
              },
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
          const { stamp } = outcome
          const dashboardPatched = runSafely('dashboard patch', () =>
            applyQuickLogItems(outcome.items, stamp?.loggedAt)
          )
          const historyPatched = runSafely('history patch', () =>
            history.applyResolvedQuickLog(today, tempId, outcome.items, stamp?.loggedAt)
          )
          if (!historyPatched) {
            runSafely('remove placeholder', () => history.removeFood(today, tempId))
          }
          const exact = dashboardPatched && historyPatched && stamp?.date === today
          runSafely('onLogged callback', () => onLogged?.(exact ? today : undefined))
          if (onSaved && runSafely('result view', () => onSaved(trimmed, outcome.items, writing()))) return
          let feedbackText = t.logForm.quick.logged
          runSafely('summary formatting', () => {
            const summary = summarizeQuickLogItems(outcome.items, t)
            if (summary) feedbackText = `${t.logForm.quick.logged} · ${summary}`
          })
          runSafely('feedback update', () => showFeedback({ kind: 'success', text: feedbackText }))
        } finally {
          setPendingCount((c) => Math.max(0, c - 1))
        }
      })()
    },
    [userId, applyQuickLogItems, history, onLogged, onSaved, writing, showFeedback, restoreInput, t]
  )

  // Safari and Firefox before `field-sizing`.
  useLayoutEffect(() => {
    const input = inputRef.current
    if (!input || window.CSS?.supports?.('field-sizing', 'content')) return
    input.style.height = 'auto'
    if (text) input.style.height = `${input.scrollHeight}px`
  }, [text])

  const speech = useSpeechInput({
    lang: t.common.locale,
    onTranscript: (transcript) => {
      const base = speechBaseRef.current
      setDraft({ text: base ? `${base} ${transcript}` : transcript })
    },
    onError: (error) => {
      if (error === 'no-speech' || error === 'aborted') return
      showFeedback({ kind: 'error', text: micProblem(t, error) })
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

  // Words already sent with a photo being read go neither with another photo
  // nor through Enter: they would be logged a second time.
  const unsent = [...notesInUse]
    .reduce((rest, note) => withoutNote(rest, note) ?? rest, text)
    .trim()
  const partlySent = unsent !== text.trim()
  const submitText = () => {
    if (!unsent) return
    // Words heard after this would come back into the empty field.
    speech.cancel()
    submit(unsent)
    // The photo may still fail, so its words stay.
    if (partlySent) setDraft({ text: withoutNote(text, unsent) ?? '' })
  }

  // The note is what the user saw when tapping, not what is here once a photo is picked.
  const openCamera = () => {
    // Safari leaves the field focused, and the user has finished writing.
    inputRef.current?.blur()
    openPicker({
      note: unsent,
      onUsed: () =>
        setDraft((current) => {
          const rest = withoutNote(current.text, unsent)
          return rest === null ? current : { text: rest }
        }),
      putBack: (focus) => {
        if (inputRef.current?.value.trim()) return false
        setDraft({ text: unsent })
        if (focus) inputRef.current?.focus()
        return true
      },
    })
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !isComposing(e)) {
      e.preventDefault()
      submitText()
    }
  }

  // Manual structured food entry (secondary to the AI path). The dialog inserts
  // the row server-side for today; here we patch the dashboard rings + today's
  // History cache with it, so there is nothing to read back.
  const handleManualCreated = useCallback(
    (created?: DietLogItem) => {
      if (!created) return
      applyDietLog(created)
      const today = getTodayDate()
      history.addPendingFood(today, created)
      onLogged?.(today)
      const added: Feedback = { kind: 'success', text: t.logForm.create.foodAdded }
      const failed = manual?.failed
      if (failed) {
        // The failed entry is in the log now, so its words go and it cannot be retried.
        setDraft((current) => (current.failedId === failed.requestId ? { text: '' } : current))
        showFeedback(added)
      } else {
        // Another food: a failed entry still waits for its Retry.
        showFeedback(added, feedback?.kind === 'error' && feedback.retry ? feedback : null)
      }
    },
    [applyDietLog, history, onLogged, showFeedback, t, manual, feedback]
  )

  const busy = pendingCount > 0
  const sendingInBar = busy && !text && !speech.listening
  // Shares its line with what else is said there, so it takes no room from those.
  const showCameraHint = !text.trim() && !feedback && !busy
  const example = t.dashboard.firstStep.example(nowMinutes)

  const iconButton =
    'inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-secondary active:bg-accent active:opacity-100 active:duration-0'

  const feedbackButton =
    'inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg px-2 text-sm font-bold text-foreground hover:bg-secondary'

  // What became of the last entry.
  const message = feedback ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-1 px-1 text-[13px] font-medium">
          <p
            role={feedback.kind === 'error' ? 'alert' : 'status'}
            className={cn(
              'flex min-w-0 items-center gap-1 leading-snug',
              feedback.kind === 'error'
                ? 'text-destructive'
                : feedback.kind === 'info'
                  ? 'text-muted-foreground'
                  : 'text-foreground'
            )}
          >
            {feedback.kind === 'success' ? <Check size={14} className="shrink-0" /> : null}
            <span className="line-clamp-2 wrap-anywhere">{feedback.text}</span>
          </p>
          {feedback.kind === 'error' && feedback.retry ? (
            <span className="-ml-2 flex">
              {feedback.retry.demoOver ? (
                <DemoSignUp className={feedbackButton} />
              ) : (
                <button
                  type="button"
                  onClick={() => submit(feedback.retry!.text, feedback.retry!.requestId)}
                  className={feedbackButton}
                >
                  <RotateCcw size={14} aria-hidden />
                  {t.logForm.quick.retry}
                </button>
              )}
              {/* Needs no AI, so it is a way on when that failed or is used up. */}
              {feedback.retry.byHand && (
                <button
                  type="button"
                  onClick={() => setManual({ failed: feedback.retry })}
                  className={feedbackButton}
                >
                  <PencilLine size={14} aria-hidden />
                  {t.logForm.quick.manual}
                </button>
              )}
            </span>
          ) : null}
        </div>
      ) : busy ? (
        <p
          role="status"
          // Phones show it in the bar itself.
          className="flex items-center gap-1.5 px-1 text-[13px] font-medium text-muted-foreground max-md:sr-only"
        >
          <Loader2 size={13} className="animate-spin" />
          {t.logForm.quick.homeSubmitting}
        </p>
      ) : null

  return (
    <section className={cn('flex min-w-0 flex-col gap-1 [reading-flow:flex-visual]', className)}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          submitText()
        }}
        className="relative flex min-h-16 items-center gap-0.5 [reading-flow:flex-visual] rounded-[1.375rem] border-[1.5px] border-input bg-card pr-2 pl-4 max-[359px]:pl-3 md:min-h-18 md:pr-3 md:pl-5 transition-shadow has-[textarea:focus]:ring-[3px] has-[textarea:focus]:ring-ring/60"
      >
        {/* All of the bar's height is a way into the text. */}
        <label className="flex min-w-0 flex-1 cursor-text items-center self-stretch py-2">
          <textarea
            ref={inputRef}
            rows={1}
            value={text}
            onChange={(e) => {
              const next = e.target.value
              setDraft((current) => ({
                text: next,
                fromExample: current.fromExample && !!next.trim(),
              }))
            }}
            onKeyDown={onKeyDown}
            placeholder={
              speech.listening ? t.logForm.quick.micListening : t.logForm.quick.homeSubtitle
            }
            aria-label={t.logForm.quick.homeTitle}
            aria-describedby={text.trim() ? noteHintId : undefined}
            enterKeyHint="send"
            className={cn(
              // Three lines, then it scrolls. A field that cannot size itself is sized above.
              'max-h-18 w-full resize-none bg-transparent text-base leading-6 text-foreground outline-none [field-sizing:content] placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap placeholder:text-muted-foreground md:max-h-21 md:text-lg md:leading-7',
              sendingInBar && 'max-md:placeholder:text-transparent'
            )}
          />
        </label>
        {/* On phones a line below would lift the bar, and move the camera under the thumb. */}
        {sendingInBar && (
          <span
            aria-hidden
            className="pointer-events-none absolute left-4 flex items-center gap-1.5 text-muted-foreground max-[359px]:left-3 md:hidden"
          >
            <Loader2 size={15} className="animate-spin" />
            {t.logForm.quick.homeSubmitting}
          </span>
        )}
        <button
          type="button"
          onClick={() => setManual({})}
          aria-label={t.logForm.quick.manual}
          title={t.logForm.quick.manual}
          // The words need its room on a phone; it is back when they are sent.
          className={cn(iconButton, text.trim() && 'max-md:hidden')}
        >
          <PencilLine size={20} />
        </button>
        <button
          type="button"
          onClick={openCamera}
          aria-label={unsent ? t.logForm.photo.note.cameraWithNote : t.logForm.photo.note.camera}
          title={unsent ? t.logForm.photo.note.cameraWithNote : t.logForm.photo.note.camera}
          aria-describedby={showCameraHint ? cameraHintId : undefined}
          // The one strong control on Today, until there are words to send.
          className={cn(
            iconButton,
            !text.trim() &&
              'order-last bg-primary text-primary-foreground hover:bg-primary/85 active:bg-primary/65'
          )}
        >
          <Camera size={21} />
        </button>
        {speech.supported && (
          <button
            type="button"
            onClick={toggleMic}
            aria-label={speech.listening ? t.logForm.quick.micStop : t.logForm.quick.micStart}
            aria-pressed={speech.listening}
            className={cn(
              iconButton,
              speech.listening && 'bg-destructive text-destructive-foreground hover:bg-destructive'
            )}
          >
            <Mic size={20} className={speech.listening ? 'animate-pulse' : undefined} />
          </button>
        )}
        {text.trim() && (
          <button
            type="submit"
            disabled={!unsent}
            aria-label={t.logForm.quick.submit}
            className="ml-0.5 inline-flex h-11 min-w-11 shrink-0 items-center justify-center rounded-lg bg-primary text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/85 disabled:opacity-50 md:px-4"
          >
            <CornerDownLeft size={18} className="md:hidden" />
            <span className="max-md:hidden">{t.logForm.quick.submit}</span>
          </button>
        )}
      </form>

      {/* Right under the bar: any lower, a small window would not show it. */}
      {message}

      {text.trim() && (
        <p
          id={noteHintId}
          role="status"
          className={cn(
            'px-1 text-[13px] text-muted-foreground',
            // Phones show it where the one-tap foods were, so nothing moves while typing.
            feedback?.kind === 'error'
              ? 'max-md:sr-only'
              : 'max-md:order-first max-md:flex max-md:min-h-12.5 max-md:items-end max-md:pb-1.5'
          )}
        >
          {!unsent
            ? t.logForm.photo.note.inUse
            : partlySent
              ? t.logForm.photo.note.partlyInUse
              : !draft.fromExample
                ? t.logForm.photo.note.hint
                : null}
          {unsent && !partlySent && draft.fromExample && (
            <>
              <span className="md:hidden">{t.dashboard.firstStep.send}</span>
              <span className="max-md:hidden">{t.dashboard.firstStep.sendWide}</span>
            </>
          )}
        </p>
      )}

      {showCameraHint && (
        <p
          id={cameraHintId}
          // On phones only while the day is empty: after that the page needs the line.
          className={cn(
            'px-1 text-[13px] text-muted-foreground',
            !showExamples && 'max-md:sr-only'
          )}
        >
          {t.amounts.cameraHint}
        </p>
      )}

      {/* Its own row, so a message or an entry still being parsed never takes it away. */}
      {userId && frequent.length > 0 && (
        <FrequentFoods
          userId={userId}
          foods={frequent}
          onLogged={onLogged}
          // Words that are being typed come first.
          className={cn('max-md:order-first max-md:pb-1.5 md:mt-3', text.trim() && 'max-md:hidden')}
        />
      )}

      {message || frequent.length > 0 ? null : firstLog ? (
        // Not while there is text, which it would replace. On phones its row goes too:
        // it is above the bar, so nothing below moves, and a small screen needs the room.
        <div className={cn('max-md:order-first max-md:pb-1.5 md:mt-3', text && 'max-md:hidden')}>
          <button
            type="button"
            onClick={() => {
              setDraft({ text: example, fromExample: true })
              inputRef.current?.focus()
            }}
            className={cn(
              'flex h-11 max-w-full items-center rounded-lg bg-secondary px-3.5 text-[15px] text-foreground transition-colors hover:bg-card',
              text && 'invisible'
            )}
          >
            <span className="truncate">{t.dashboard.firstStep.tryExample(example)}</span>
          </button>
        </div>
      ) : frequentLoading ? (
        // Holds the row until it is known what goes in it, so nothing moves under a finger.
        <div className="h-11 max-md:order-first max-md:mb-1.5" aria-hidden />
      ) : showExamples ? (
        <div className="flex items-center gap-1.5 overflow-x-auto max-md:order-first max-md:pb-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {['2 eggs', 'chicken breast', 'protein shake', 'rice bowl'].map((food) => (
            <button
              key={food}
              type="button"
              onClick={() => submit(food)}
              className="h-11 shrink-0 rounded-lg bg-secondary px-3.5 text-[15px] text-foreground transition-colors hover:bg-card"
            >
              {food}
            </button>
          ))}
        </div>
      ) : null}

      <DietLogEditDialog
        mode="create"
        open={manual !== null}
        startName={manual?.failed?.text ?? ''}
        dateStr={getTodayDate()}
        onClose={() => setManual(null)}
        onSuccess={handleManualCreated}
      />
    </section>
  )
}
