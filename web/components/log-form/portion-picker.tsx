'use client'

import { useT } from '@/lib/i18n/provider'
import type { Portion } from '@/lib/metrics/meal-parts'
import { cn } from '@/lib/utils'

interface PortionPickerProps {
  /** What the portion is of, for screen readers. */
  name: string
  value: Portion
  /** Always against the values it began with, never against the last choice. */
  onChange: (portion: Portion) => void
  /** Offers "A little" too: a shared table is rarely eaten by half. */
  shared?: boolean
  disabled?: boolean
}

const OFFERED: readonly Portion[] = [0.5, 0.75, 1, 2]

/** Half, Most, All of it, Double: how much was eaten, against what is written down. */
export function PortionPicker({ name, value, onChange, shared, disabled }: PortionPickerProps) {
  const { amounts } = useT()
  const offered: readonly Portion[] = shared ? [0.25, ...OFFERED] : OFFERED
  return (
    <div
      role="group"
      aria-label={amounts.howMuchOf(name)}
      className="flex min-w-0 flex-1 flex-wrap gap-0.5 rounded-2xl bg-secondary p-1"
    >
      {offered.map((portion) => (
        <button
          key={portion}
          type="button"
          disabled={disabled}
          aria-pressed={value === portion}
          onClick={() => onChange(portion)}
          className={cn(
            'h-11 min-w-11 flex-auto rounded-xl px-1.5 text-[15px] whitespace-nowrap transition-colors',
            value === portion
              ? 'bg-card font-bold text-foreground ring-1 ring-input'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {amounts.portions[portion]}
        </button>
      ))}
    </div>
  )
}
