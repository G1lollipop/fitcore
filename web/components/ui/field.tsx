'use client'

import { cloneElement, useId, type ReactElement } from 'react'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

/** A label tied to its single input by id, so the field is named for screen readers. */
export function Field({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: ReactElement<{ id?: string }>
}) {
  const id = useId()
  return (
    <div className={cn('min-w-0 space-y-1.5', className)}>
      <Label htmlFor={id} className="block truncate leading-tight font-normal text-muted-foreground">
        {label}
      </Label>
      {cloneElement(children, { id })}
    </div>
  )
}

/** Two or three short options in one soft track; the chosen one is raised, outlined and bold. */
export function ChoiceRow<T extends string>({
  label,
  options,
  value,
  onChange,
  hideLabel = false,
}: {
  label: string
  options: readonly { value: T; label: string }[]
  /** `null` while nothing has been chosen. */
  value: T | null
  onChange: (value: T) => void
  /** For options that say it themselves. Screen readers still get the label. */
  hideLabel?: boolean
}) {
  return (
    <div role="group" aria-label={label} className="space-y-1.5">
      {!hideLabel && (
        <p aria-hidden className="text-sm leading-tight text-muted-foreground">
          {label}
        </p>
      )}
      <div className="flex gap-1 rounded-2xl bg-secondary p-1">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
            className={cn(
              'h-11 min-w-0 flex-1 rounded-xl text-[15px] transition-colors',
              value === option.value
                ? 'bg-card font-bold text-foreground ring-1 ring-input'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}
