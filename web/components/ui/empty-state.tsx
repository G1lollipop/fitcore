'use client'

import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export interface EmptyStateProps {
  /** Optional glyph above the title. */
  icon?: LucideIcon
  title: string
  description?: ReactNode
  size?: 'hero' | 'inset' | 'inline'
  /** Optional CTA / footnote rendered below the description. */
  children?: ReactNode
  className?: string
}

/**
 * What to show when there is nothing to show: a plain statement and what to do
 * next, set on the page between hairlines rather than in a dashed box.
 *
 *   • `hero`   — section-level, like "No workout plans yet"
 *   • `inset`  — inside another surface, like an empty day in Record
 *   • `inline` — terse line, like an empty list cell
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  size = 'hero',
  children,
  className,
}: EmptyStateProps) {
  if (size === 'inline') {
    return (
      <p
        className={cn(
          'border-y border-border px-1 py-3 text-sm text-muted-foreground',
          className,
        )}
      >
        {title}
        {description && <span className="ml-1">{description}</span>}
      </p>
    )
  }

  const isHero = size === 'hero'

  return (
    <div
      className={cn(
        'flex flex-col items-start border-y border-border text-left',
        isHero ? 'py-10' : 'py-6',
        className,
      )}
    >
      {Icon && (
        <Icon aria-hidden size={isHero ? 24 : 20} className="mb-3 text-muted-foreground" />
      )}
      <p className={cn('font-display font-bold text-foreground', isHero ? 'text-2xl' : 'text-lg')}>
        {title}
      </p>
      {description && (
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>
      )}
      {children && <div className="mt-4">{children}</div>}
    </div>
  )
}
