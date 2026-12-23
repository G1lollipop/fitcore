'use client'

import { Input } from '@/components/ui/input'
import { useT } from '@/lib/i18n/provider'
import { HEIGHT, joinFeet, splitFeet, textOf, typeInto, type BodyUnits, type Measure } from '@/lib/units'
import { cn } from '@/lib/utils'

/** Whole numbers only: what follows a decimal point is dropped, not joined on. */
const whole = (raw: string) => raw.replace(/[.,].*$/, '').replace(/\D/g, '').slice(0, 3)

/** A height in feet and inches; both are kept as one value. */
export function FeetInches({
  value,
  onChange,
  className,
}: {
  value: Measure<BodyUnits>
  onChange: (value: Measure<BodyUnits>) => void
  className?: string
}) {
  const { units: text } = useT()
  const [feet, inches] = splitFeet(textOf(HEIGHT, value, 'imperial'))
  const parts = [
    { label: text.feet, unit: 'ft', part: feet, join: (typed: string) => joinFeet(typed, inches) },
    { label: text.inches, unit: 'in', part: inches, join: (typed: string) => joinFeet(feet, typed) },
  ]
  return (
    <div role="group" aria-label={text.heightLabel} className="min-w-0 space-y-1.5">
      <p aria-hidden className="truncate text-sm leading-tight text-muted-foreground">
        {text.heightLabel}
      </p>
      <div className="flex gap-1.5">
        {parts.map(({ label, unit, part, join }) => (
          <div key={unit} className="relative min-w-0 flex-1">
            <Input
              type="text"
              inputMode="numeric"
              aria-label={label}
              value={part}
              onChange={(e) =>
                onChange(typeInto(HEIGHT, value, join(whole(e.target.value)), 'imperial'))
              }
              className={cn('pr-6 pl-2.5', className)}
            />
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-sm text-muted-foreground"
            >
              {unit}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
