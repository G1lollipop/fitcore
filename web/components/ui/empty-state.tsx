import { cn } from '@/lib/utils'

/** A list with nothing in it yet: a plain statement and what to do next, between hairlines. */
export function EmptyState({
  title,
  description,
  className,
}: {
  title: string
  description: string
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-start border-y border-border py-6 text-left', className)}>
      <p className="font-display text-lg font-bold text-foreground">{title}</p>
      <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>
    </div>
  )
}
