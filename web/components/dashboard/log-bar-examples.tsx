'use client'

import { useNowMinutes } from '@/hooks/use-now-minutes'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'

const EXAMPLES = ['2 eggs', 'chicken breast', 'protein shake', 'rice bowl']
const BUTTON =
  'h-11 rounded-lg bg-secondary px-3.5 text-[15px] text-foreground transition-colors hover:bg-card'

interface LogBarExamplesProps {
  /** Nothing was ever logged: one example that fills the bar, instead of the list. */
  first: boolean
  /** Not known yet whether the user has frequent foods, which take this place. */
  loading: boolean
  show: boolean
  /** There is text in the bar, which the example would replace. */
  hidden: boolean
  onLog: (food: string) => void
  onFill: (example: string) => void
}

/** What to log, for someone who has no frequent foods yet. */
export function LogBarExamples({
  first,
  loading,
  show,
  hidden,
  onLog,
  onFill,
}: LogBarExamplesProps) {
  const text = useT().dashboard.firstStep
  const example = text.example(useNowMinutes())

  if (first) {
    return (
      // Not while there is text. On phones its row goes too: it is above the bar, so
      // nothing below moves, and a small screen needs the room.
      <div className={cn('max-md:order-first max-md:pb-1.5 md:mt-3', hidden && 'max-md:hidden')}>
        <button
          type="button"
          onClick={() => onFill(example)}
          className={cn(BUTTON, 'flex max-w-full items-center', hidden && 'invisible')}
        >
          <span className="truncate">{text.tryExample(example)}</span>
        </button>
      </div>
    )
  }
  if (loading) {
    // Holds the row until it is known what goes in it, so nothing moves under a finger.
    return <div className="h-11 max-md:order-first max-md:mb-1.5" aria-hidden />
  }
  if (!show) return null
  return (
    <div className="flex items-center gap-1.5 overflow-x-auto max-md:order-first max-md:pb-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {EXAMPLES.map((food) => (
        <button
          key={food}
          type="button"
          onClick={() => onLog(food)}
          className={cn(BUTTON, 'shrink-0')}
        >
          {food}
        </button>
      ))}
    </div>
  )
}
