'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { parseFoodFromPhoto, type ParsedMealPhoto } from '@/app/actions/parseFoodFromPhoto'
import type { PhotoResult } from '@/components/log-form/meal-photo-upload'
import { DemoSignUp } from '@/components/demo/sign-up'
import { Button, buttonVariants } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ActionError, isDemoLimit } from '@/lib/errors'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import type { MealPart } from '@/lib/metrics/meal-parts'
import { cn } from '@/lib/utils'
import { settle } from '@/lib/utils/settle'

interface TellAiProps {
  /** The form's id, for a main button outside it that sends the words. */
  id: string
  photo: PhotoResult
  /** What the user wrote about the meal with the photo, unless it was not about it. */
  note: string
  /** The food that is wrong. Without it the text is about the whole meal. */
  about?: string
  /** The foods as they are now: the ones that are right should keep their numbers. */
  parts: readonly MealPart[]
  /** While the AI is asked, nothing else may change the meal. */
  onAsking: (asking: boolean) => void
  /** Whether there are words the AI has not been asked about. */
  onUnsent: (unsent: boolean) => void
  /** The meal as the AI sees it now, and the words. Answers false if it could not be saved. */
  onAnswer: (parsed: ParsedMealPhoto, words: string) => Promise<boolean>
  /** The answer is being stored: too late to cancel. */
  storing: boolean
  onClose: () => void
}

/**
 * Corrects a wrong guess in words: the same photo is read again with what the user says it
 * is. Until there is a usable answer the meal stays as it was, and closing this drops one
 * that is still on its way.
 */
export function TellAi({
  id,
  photo,
  note,
  about,
  parts,
  onAsking,
  onUnsent,
  onAnswer,
  storing,
  onClose,
}: TellAiProps) {
  const t = useT()
  const text = t.dashboard.mealPage.tell
  const [words, setWords] = useState('')
  const [asking, setAsking] = useState(false)
  const [demoOver, setDemoOver] = useState(false)
  const [failed, setFailed] = useState<string>()
  /** An answer that was read but not saved: trying again only has to save it. */
  const [unsaved, setUnsaved] = useState<{ words: string; parsed: ParsedMealPhoto }>()
  const errorId = useId()

  // The entry can change while the AI reads, and the box can go away.
  const page = useRef<{
    onAnswer: TellAiProps['onAnswer']
    onAsking: TellAiProps['onAsking']
    onUnsent: TellAiProps['onUnsent']
  } | null>(null)
  useEffect(() => {
    page.current = { onAnswer, onAsking, onUnsent }
  })
  // In a food's row it can open under the main button.
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    // Without a `return`: new browsers answer with a promise, which is no cleanup.
    form.current?.scrollIntoView?.({ block: 'nearest' })
  }, [])
  useEffect(
    () => () => {
      page.current?.onAsking(false)
      page.current?.onUnsent(false)
      page.current = null
    },
    []
  )

  const said = words.trim()
  const busy = (on: boolean) => {
    setAsking(on)
    page.current?.onAsking(on)
  }

  const send = async () => {
    if (!said || asking || !photo.sent) return
    setFailed(undefined)
    busy(true)
    // Also after a failure: the user has seen it, and can be done without the AI.
    onUnsent(false)
    let parsed = unsaved?.words === said ? unsaved.parsed : undefined
    if (!parsed) {
      const fd = new FormData()
      fd.append('photo', photo.sent, 'meal.jpg')
      if (note) fd.append('caption', note)
      fd.append('correction', said)
      if (about) fd.append('about', about)
      fd.append('first', JSON.stringify(parts))
      const result = await settle(parseFoodFromPhoto(fd))
      if (!page.current) return
      if (!result.success || !result.data || result.data.problems.length > 0) {
        setDemoOver(isDemoLimit(result.error))
        setFailed(
          result.success
            ? text.unusable
            : result.error === ActionError.AI_UNAVAILABLE
              ? t.amounts.aiBusy
              : tError(t, result.error)
        )
        busy(false)
        return
      }
      parsed = result.data
    }
    const saved = await page.current?.onAnswer(parsed, said)
    if (!page.current) return
    busy(false)
    if (saved) onClose()
    else setUnsaved({ words: said, parsed })
  }

  return (
    <form
      id={id}
      ref={form}
      className="w-full space-y-2 pb-3"
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
    >
      <label className="block space-y-1.5">
        <span className="block text-[15px] font-semibold wrap-anywhere">
          {about ? text.whatIsPart(about) : text.whatIsIt}
        </span>
        <Input
          autoFocus
          value={words}
          onChange={(e) => {
            setWords(e.target.value)
            onUnsent(!!e.target.value.trim())
          }}
          maxLength={300}
          // Not `disabled`, which would take the keyboard away from here.
          readOnly={asking}
          placeholder={about ? text.placeholderPart : text.placeholder}
          enterKeyHint="send"
          autoComplete="off"
          aria-invalid={!!failed}
          aria-describedby={failed ? errorId : undefined}
          className="h-12 text-base md:h-12 md:text-base"
        />
      </label>
      {failed && (
        <p id={errorId} role="alert" className="text-sm font-medium text-destructive">
          {failed} {text.unchanged}
        </p>
      )}
      <div className="flex gap-2">
        {failed && demoOver ? (
          <DemoSignUp className={cn(buttonVariants(), 'h-11 px-5 md:h-11')} />
        ) : (
        <Button type="submit" className="h-11 px-5 md:h-11" disabled={!said || asking}>
          {asking && <Loader2 className="animate-spin" aria-hidden />}
          <span aria-live="polite">
            {storing ? text.saving : asking ? text.asking : failed || unsaved ? t.common.tryAgain : text.send}
          </span>
        </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          className="h-11 px-4 md:h-11"
          disabled={storing}
          onClick={onClose}
        >
          {t.common.cancel}
        </Button>
      </div>
    </form>
  )
}
