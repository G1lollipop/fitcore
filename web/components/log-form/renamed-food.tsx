import { useCallback, useRef, useState } from 'react'
import { estimateFood } from '@/app/actions/estimateFood'
import type { NutritionEstimate } from '@/lib/ai/quick-log/quick-log-parser'
import { DemoSignUp } from '@/components/demo/sign-up'
import { ActionError, isDemoLimit } from '@/lib/errors'
import { tError } from '@/lib/i18n'
import { useT } from '@/lib/i18n/provider'
import { settle } from '@/lib/utils/settle'

const NUMBERS = ['calories', 'protein', 'carbs', 'fat'] as const
type NamedFood = { food_name: string } & Record<(typeof NUMBERS)[number], number>
const nameOf = (food: NamedFood) => food.food_name.trim().toLowerCase()

/**
 * New numbers from the AI for a food whose name was changed: with those of the old one it
 * is most likely not what was meant. They only fill the form, and Save stores them.
 */
export function useRenamedFood(onNumbers: (numbers: NutritionEstimate) => void) {
  const t = useT()
  /** The food the numbers belong to: the entry's own, or the one the AI was last asked about. */
  const [numbersOf, setNumbersOf] = useState<NamedFood | null>(null)
  const [state, setState] = useState<
    'asking' | 'updated' | { error: string; demoOver: boolean } | null
  >(null)
  /** Changes whenever the form does: an answer to what it was before is dropped. */
  const asked = useRef(0)

  /** Drop an answer that is still on its way. */
  const drop = useCallback(() => void asked.current++, [])

  return {
    state,
    drop,
    isRenamed: (food: NamedFood) =>
      numbersOf !== null &&
      nameOf(food) !== '' &&
      nameOf(food) !== nameOf(numbersOf) &&
      NUMBERS.every((field) => food[field] === numbersOf[field]),
    /** Call as the form opens, while rendering. */
    start: (food: NamedFood) => {
      setNumbersOf(food)
      setState(null)
    },
    /** The same, and say nothing more about it. */
    forget: () => {
      drop()
      setState(null)
    },
    ask: async (food: NamedFood) => {
      if (state === 'asking') return
      const mine = ++asked.current
      const food_name = food.food_name.trim()
      setState('asking')
      const result = await settle(estimateFood(food_name))
      if (asked.current !== mine) return
      if (!result.success) {
        setState({
          error:
            result.error === ActionError.AI_UNAVAILABLE
              ? t.amounts.aiBusy
              : tError(t, result.error),
          demoOver: isDemoLimit(result.error),
        })
        return
      }
      setNumbersOf({ food_name, ...result.data })
      onNumbers(result.data)
      setState('updated')
    },
  }
}

/** The offer to get them, how that went, and the way to try again. */
export function RenamedFood({
  state,
  onAsk,
  disabled,
}: {
  state: ReturnType<typeof useRenamedFood>['state']
  onAsk: () => void
  disabled: boolean
}) {
  const t = useT()
  const failed = typeof state === 'object' ? state : null
  return (
    <div className="-my-1 text-[15px]" aria-live="polite">
      {state === 'updated' ? (
        <p className="py-2 text-muted-foreground">{t.amounts.renamed.updated}</p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="text-muted-foreground">{t.amounts.renamed.ask}</span>
          {failed?.demoOver ? (
            <DemoSignUp className="h-11 font-semibold underline underline-offset-4" />
          ) : (
            <button
              type="button"
              onClick={onAsk}
              disabled={disabled}
              aria-disabled={state === 'asking'}
              className="h-11 font-semibold underline underline-offset-4 aria-disabled:opacity-50"
            >
              {state === 'asking'
                ? t.amounts.renamed.asking
                : state
                  ? t.common.tryAgain
                  : t.amounts.renamed.update}
            </button>
          )}
        </div>
      )}
      {failed && (
        <p role="alert" className="pb-1 text-sm font-medium text-destructive">
          {failed.error}
        </p>
      )}
    </div>
  )
}
