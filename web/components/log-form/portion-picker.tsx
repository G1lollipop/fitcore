'use client'

import { useT } from '@/lib/i18n/provider'
import { PORTIONS, type Portion } from '@/lib/metrics/meal-parts'
import { cn } from '@/lib/utils'

interface PortionPickerProps {
  /** What the portion is of, for screen readers. */
  name: string
  value: Portion
  /** Always against the values it began with, never against the last choice. */
  onChange: (portion: Portion) => void
  /** What a screen reader calls 1. Default: the entry as it was. */
  asWas?: string
  disabled?: boolean
}

/** ½ · 1 · 1½ · 2: how much was eaten, against what is written down. */
export function PortionPicker({ name, value, onChange, asWas, disabled }: PortionPickerProps) {
  const t = useT()
  const { portions } = t.dashboard.photoResult
  return (
    <div role="group" aria-label={t.amounts.portionOf(name)} className="flex flex-1 gap-1.5">
      {PORTIONS.map((portion) => (
        <button
          key={portion}
          type="button"
          disabled={disabled}
          aria-pressed={value === portion}
          aria-label={portion === 1 ? (asWas ?? t.amounts.asWas) : t.amounts.portionAria(portion)}
          onClick={() => onChange(portion)}
          className={cn(
            'h-11 min-w-11 flex-1 rounded-lg border bg-card text-[15px] transition-colors md:max-w-16',
            value === portion
              ? 'border-primary bg-secondary font-bold text-foreground ring-1 ring-primary'
              : 'border-input text-muted-foreground hover:text-foreground'
          )}
        >
          {portions[portion]}
        </button>
      ))}
    </div>
  )
}
