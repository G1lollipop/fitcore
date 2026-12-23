'use client'

import { useId } from 'react'
import { Input } from '@/components/ui/input'
import { useT } from '@/lib/i18n/provider'
import { feetProblem, HEIGHT, joinFeet, splitFeet, textOf, typeInto, type BodyUnits, type Measure } from '@/lib/units'
import { cn } from '@/lib/utils'

/** Keeps the decimal point: dropping it would join the next digit on, 1.5 to 15. */
const digits = (raw: string) => {
  const [whole = '', ...rest] = raw.replace(/,/g, '.').replace(/[^\d.]/g, '').split('.')
  return (rest.length ? `${whole}.${rest.join('')}` : whole).slice(0, 5)
}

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
  const shown = textOf(HEIGHT, value, 'imperial')
  const [feet, inches] = splitFeet(shown)
  const problem = feetProblem(shown)
  const problemId = useId()
  const parts = [
    { label: text.feet, key: 'feet', unit: 'ft', part: feet, join: (typed: string) => joinFeet(typed, inches) },
    { label: text.inches, key: 'inches', unit: 'in', part: inches, join: (typed: string) => joinFeet(feet, typed) },
  ]
  return (
    <div role="group" aria-label={text.heightLabel} className="min-w-0 space-y-1.5">
      <p aria-hidden className="truncate text-sm leading-tight text-muted-foreground">
        {text.heightLabel}
      </p>
      <div className="flex gap-1.5">
        {parts.map(({ label, key, unit, part, join }) => (
          <div key={unit} className="relative min-w-0 flex-1">
            <Input
              type="text"
              inputMode={key === 'inches' ? 'decimal' : 'numeric'}
              aria-label={label}
              aria-invalid={problem === key}
              aria-describedby={problem === key ? problemId : undefined}
              value={part}
              onChange={(e) =>
                onChange(typeInto(HEIGHT, value, join(digits(e.target.value)), 'imperial'))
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
      {problem && (
        <p id={problemId} role="alert" className="text-sm font-medium text-destructive">
          {text.feetProblems[problem]}
        </p>
      )}
    </div>
  )
}
