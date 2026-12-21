'use client'

import * as DialogPrimitive from '@radix-ui/react-dialog'
import { AnimatePresence, motion } from 'framer-motion'
import { CornerDownLeft, Mic, Sparkles, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useToast } from '@/hooks/use-toast'
import { useQuickLog } from '@/hooks/use-quick-log'
import { useT } from '@/lib/i18n/provider'
import { tError, type Dictionary } from '@/lib/i18n'
import { useDashboardActions } from '@/lib/queries/dashboard'
import { useHistoryActions } from '@/lib/queries/history'
import { useSpeechInput } from '@/hooks/use-speech-input'
import { getTodayDate } from '@/lib/utils/date'
import { cn } from '@/lib/utils'
import { takeRequestId } from '@/lib/utils/quick-log-request-id'
import {
  runSafely,
  sendQuickLog,
  startQuickLogAttempt,
  summarizeQuickLogItems,
  trackQuickLogSignedOut,
} from '@/lib/utils/quick-log-submit'

/**
 * Floating "⌘K" command bar.
 *
 * Behavior: the modal closes the instant the user submits — parsing runs
 * in the background and feedback is delivered via the toast manager. This
 * keeps the UI fluid even when the LLM call takes 2-5s; the user can keep
 * working (or queue another entry) without waiting on the dialog.
 */
export function QuickLogBar() {
  const { open, setOpen, userId, onLogged, onSaved } = useQuickLog()
  const { toast } = useToast()
  const t = useT()
  const { applyQuickLogItems } = useDashboardActions()
  const history = useHistoryActions()
  const inputRef = useRef<HTMLInputElement>(null)
  const speechBaseRef = useRef('')

  const [text, setText] = useState('')
  const [recents, setRecents] = useState<string[]>([])

  // Reset the input when the dialog opens — render-time sync instead of an
  // effect (recents persist for the page lifetime; intentionally not in DB).
  const [prevOpen, setPrevOpen] = useState(open)
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) setText('')
  }

  // Focus is a DOM side effect (no state), so it stays in an effect.
  useEffect(() => {
    if (open) requestAnimationFrame(() => inputRef.current?.focus())
  }, [open])

  const handleSubmit = useCallback(() => {
    const trimmed = text.trim()
    if (!trimmed) return
    const startedAt = startQuickLogAttempt('floating_quick_log')
    if (!userId) {
      trackQuickLogSignedOut('floating_quick_log', startedAt)
      toast({
        variant: 'destructive',
        title: t.logForm.quick.notLoggedIn,
        description: t.logForm.quick.loginFirst,
      })
      return
    }

    const requestId = takeRequestId(userId, trimmed)

    // Optimistic UX: close the dialog and stash the input into recents
    // immediately. Parsing happens off the critical path via the toast.
    setOpen(false)
    setRecents((prev) => [trimmed, ...prev.filter((r) => r !== trimmed)].slice(0, 5))

    const loading = toast({
      title: t.logForm.quick.parsing,
      description: t.logForm.quick.parsingDesc(trimmed),
    })

    void (async () => {
      const outcome = await sendQuickLog({
        userId,
        text: trimmed,
        requestId,
        entryPoint: 'floating_quick_log',
        startedAt,
      })
      runSafely('dismiss loading toast', () => loading.dismiss())
      if (outcome.kind === 'refused' || outcome.kind === 'lost') {
        runSafely('failure toast', () =>
          toast({
            variant: 'destructive',
            title: t.logForm.quick.logFailed,
            description:
              outcome.kind === 'refused'
                ? tError(t, outcome.error)
                : t.logForm.quick.tryLater,
          })
        )
        return
      }
      if (outcome.kind === 'nothingToLog') {
        runSafely('nothing-to-log toast', () =>
          toast({ title: t.logForm.quick.nothingToLog })
        )
        return
      }
      // Confirmed save (A4): downstream UI/cache/callback failures must never
      // reclassify this save as failed or restore its request id.
      runSafely('dashboard patch', () => applyQuickLogItems(outcome.items))
      runSafely('history patch', () =>
        history.applyResolvedQuickLog(getTodayDate(), undefined, outcome.items)
      )
      runSafely('result view', () => onSaved?.(trimmed, outcome.items))
      runSafely('onLogged callback', () => onLogged?.())
      let description: string | undefined
      runSafely('summary formatting', () => {
        description = summarizeQuickLogItems(outcome.items, t)
      })
      runSafely('toast update', () =>
        toast({ title: t.logForm.quick.logged, description })
      )
    })()
  }, [text, userId, toast, onLogged, onSaved, setOpen, t, applyQuickLogItems, history])

  const speech = useSpeechInput({
    lang: t.common.locale,
    onTranscript: (transcript) => {
      const base = speechBaseRef.current
      setText(base ? `${base} ${transcript}`.trim() : transcript)
    },
    onError: (error) => {
      if (error === 'no-speech' || error === 'aborted') return
      toast({
        variant: 'destructive',
        title: t.logForm.quick.micError,
        description:
          error === 'not-allowed' || error === 'service-not-allowed'
            ? t.logForm.quick.micDenied
            : undefined,
      })
    },
  })

  const toggleMic = useCallback(() => {
    if (speech.listening) {
      speech.stop()
      return
    }
    speechBaseRef.current = text.trim()
    speech.start()
    inputRef.current?.focus()
  }, [speech, text])

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSubmit()
    }
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <AnimatePresence>
        {open && (
          <DialogPrimitive.Portal forceMount>
            <DialogPrimitive.Overlay asChild forceMount>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                className="fixed inset-0 z-50 bg-black/45"
              />
            </DialogPrimitive.Overlay>

            <DialogPrimitive.Content asChild forceMount aria-describedby={undefined}>
              <motion.div
                initial={{ opacity: 0, y: 20, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12, scale: 0.97 }}
                transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                className={cn(
                  'fixed left-1/2 top-[max(1rem+env(safe-area-inset-top),12dvh)] z-50 max-h-[calc(88dvh-1rem)] w-[min(92vw,640px)] -translate-x-1/2',
                  'border border-border bg-popover overflow-y-auto rounded-2xl'
                )}
              >
                <DialogPrimitive.Title className="sr-only">
                  {t.logForm.quick.srTitle}
                </DialogPrimitive.Title>

                <Header onClose={() => setOpen(false)} t={t} />

                <InputRow
                  inputRef={inputRef}
                  value={text}
                  onChange={setText}
                  onSubmit={handleSubmit}
                  onKeyDown={onKeyDown}
                  disabled={!userId}
                  micSupported={speech.supported}
                  listening={speech.listening}
                  onToggleMic={toggleMic}
                  t={t}
                />

                <Body
                  recents={recents}
                  onPick={(s) => {
                    setText(s)
                    inputRef.current?.focus()
                  }}
                  t={t}
                />

                <Footer t={t} />
              </motion.div>
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        )}
      </AnimatePresence>
    </DialogPrimitive.Root>
  )
}

// ─── Subcomponents ──────────────────────────────────────────────────────────

function Header({ onClose, t }: { onClose: () => void; t: Dictionary }) {
  return (
    <div className="flex items-center justify-between border-b border-border/60 py-1.5 pl-4 pr-1.5">
      <div className="flex items-center gap-2">
        <span className="flex h-6 w-6 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Sparkles size={12} />
        </span>
        <p className="text-xs font-semibold text-muted-foreground">
          {t.logForm.quick.srTitle}
        </p>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label={t.logForm.quick.close}
        className="flex size-10 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
      >
        <X size={16} />
      </button>
    </div>
  )
}

interface InputRowProps {
  inputRef: React.RefObject<HTMLInputElement | null>
  value: string
  onChange: (v: string) => void
  onSubmit: () => void
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void
  disabled?: boolean
  micSupported?: boolean
  listening?: boolean
  onToggleMic?: () => void
  t: Dictionary
}

function InputRow({
  inputRef,
  value,
  onChange,
  onSubmit,
  onKeyDown,
  disabled,
  micSupported,
  listening,
  onToggleMic,
  t,
}: InputRowProps) {
  return (
    <div className="relative px-4 pt-4 pb-3">
      <div
        className={cn(
          'relative flex items-center gap-1 rounded-xl border bg-card p-1 pl-3 transition-[border-color,box-shadow]',
          'focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/25',
          disabled ? 'opacity-60' : ''
        )}
      >
        <Sparkles size={16} className="shrink-0 text-primary" />
        <input
          ref={inputRef}
          data-quicklog-input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
          disabled={disabled}
          placeholder={listening ? t.logForm.quick.micListening : t.logForm.quick.placeholder}
          className="h-10 min-w-0 flex-1 text-ellipsis bg-transparent px-1 text-base text-foreground outline-none placeholder:text-muted-foreground"
        />
        {micSupported && onToggleMic && (
          <button
            type="button"
            onClick={onToggleMic}
            disabled={disabled}
            aria-label={listening ? t.logForm.quick.micStop : t.logForm.quick.micStart}
            aria-pressed={listening}
            className={cn(
              'inline-flex size-10 shrink-0 items-center justify-center rounded-lg transition-colors',
              listening
                ? 'bg-destructive/15 text-destructive'
                : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
            )}
          >
            <Mic size={18} className={listening ? 'animate-pulse' : undefined} />
          </button>
        )}
        <button
          type="button"
          onClick={onSubmit}
          disabled={disabled || !value.trim()}
          className={cn(
            'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-medium transition-colors',
            value.trim()
              ? 'bg-primary text-primary-foreground hover:bg-primary/90'
              : 'bg-secondary text-muted-foreground'
          )}
        >
          {t.logForm.quick.submit}
          <CornerDownLeft size={12} />
        </button>
      </div>
    </div>
  )
}

interface BodyProps {
  recents: string[]
  onPick: (s: string) => void
  t: Dictionary
}

function Body({ recents, onPick, t }: BodyProps) {
  return (
    <div className="px-4 pb-4">
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="space-y-3">
        {recents.length > 0 ? (
          <Section title={t.logForm.quick.recentTitle}>
            <ChipRow items={recents} onPick={onPick} />
          </Section>
        ) : (
          <Section title={t.logForm.quick.suggestTitle}>
            <ChipRow items={t.logForm.quick.suggestions} onPick={onPick} />
          </Section>
        )}
        <p className="pt-1 text-xs text-muted-foreground">{t.logForm.quick.hint}</p>
      </motion.div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-2 text-xs font-semibold text-muted-foreground">
        {title}
      </p>
      {children}
    </div>
  )
}

function ChipRow({ items, onPick }: { items: readonly string[]; onPick: (s: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {items.map((s) => (
        <button
          key={s}
          type="button"
          onClick={() => onPick(s)}
          className="inline-flex min-h-9 items-center rounded-full bg-secondary/70 px-3 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          {s}
        </button>
      ))}
    </div>
  )
}

function Footer({ t }: { t: Dictionary }) {
  return (
    // Keyboard hints: only useful where there is a keyboard.
    <div className="hidden items-center justify-between border-t border-border/60 bg-secondary/30 px-4 py-2.5 text-xs text-muted-foreground can-hover:flex">
      <div className="flex items-center gap-3">
        <span className="inline-flex items-center gap-1">
          <Kbd>↵</Kbd> {t.logForm.quick.footerSubmit}
        </span>
        <span className="inline-flex items-center gap-1">
          <Kbd>Esc</Kbd> {t.logForm.quick.footerClose}
        </span>
      </div>
      <span className="hidden items-center gap-1 sm:inline-flex">
        <Sparkles size={10} className="text-primary" /> {t.logForm.quick.footerAi}
      </span>
    </div>
  )
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-4 min-w-[1.1rem] items-center justify-center rounded border border-border bg-background px-1 text-[11px] font-medium text-foreground">
      {children}
    </kbd>
  )
}
