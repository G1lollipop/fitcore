'use client'

import { ArrowUp, Loader2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n/provider'
import { isComposing } from '@/lib/utils/composing'
import { isRequestTooLong, RequestTooLong } from './plan-sheet-parts'

interface PlanRequestFieldProps {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  busy: boolean
  /** The AI is working on it. */
  sending: boolean
  /** Nothing else on the sheet is waiting to be saved. */
  main: boolean
}

/** Changing the plan in words: the first way to do it, near the thumb and growing with the text. */
export function PlanRequestField({ value, onChange, onSend, busy, sending, main }: PlanRequestFieldProps) {
  const t = useT()
  const text = t.plans.detail
  const ref = useRef<HTMLTextAreaElement>(null)

  // Safari and Firefox before `field-sizing`.
  useLayoutEffect(() => {
    const field = ref.current
    if (!field || window.CSS?.supports?.('field-sizing', 'content')) return
    field.style.height = 'auto'
    if (value) field.style.height = `${field.scrollHeight}px`
  }, [value])

  // The field is off while the AI works, which drops the focus. Not on phones: the
  // keyboard would come up over the answer.
  const sent = useRef(false)
  useEffect(() => {
    if (
      sent.current &&
      !sending &&
      document.activeElement === document.body &&
      !window.matchMedia?.('(pointer: coarse)').matches
    ) {
      ref.current?.focus({ preventScroll: true })
    }
    sent.current = sending
  }, [sending])

  return (
    <div>
      <label htmlFor="plan-ai-instruction" className="block pb-1.5 text-[15px] font-bold">
        {text.aiTitle}
      </label>
      <div className="flex items-end gap-1 rounded-[1.375rem] border-[1.5px] border-input bg-card py-1.5 pr-1.5 pl-4 transition-shadow has-[textarea:focus]:ring-[3px] has-[textarea:focus]:ring-ring/60">
        <textarea
          ref={ref}
          id="plan-ai-instruction"
          rows={1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || isComposing(e)) return
            e.preventDefault()
            if (!e.repeat) onSend()
          }}
          disabled={busy}
          enterKeyHint="send"
          placeholder={text.aiPlaceholder}
          aria-describedby="plan-ai-note"
          aria-invalid={isRequestTooLong(value)}
          className="my-2.5 max-h-24 min-w-0 flex-1 resize-none bg-transparent text-base leading-6 text-foreground outline-none [field-sizing:content] placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap placeholder:text-muted-foreground disabled:opacity-60"
        />
        <Button
          type="button"
          onClick={onSend}
          disabled={busy || isRequestTooLong(value) || !value.trim()}
          variant={main ? 'default' : 'secondary'}
          aria-label={sending ? text.aiAdjusting : text.aiAdjust}
          className="size-11 shrink-0 rounded-2xl p-0 md:size-11"
        >
          {sending ? <Loader2 className="animate-spin" /> : <ArrowUp className="size-5" />}
        </Button>
      </div>
      <RequestTooLong id="plan-ai-note" text={value} className="px-1 pt-1 empty:hidden" />
    </div>
  )
}
