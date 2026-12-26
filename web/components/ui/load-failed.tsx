'use client'

import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useT } from '@/lib/i18n/provider'
import { cn } from '@/lib/utils'

interface LoadFailedProps {
  message: string
  onRetry: () => void
  retrying?: boolean
  /** Reading again has to wait. */
  disabled?: boolean
  className?: string
}

/**
 * A read failed: say which, and offer to read it again. For something that is
 * really empty use `EmptyState`; the two must never look alike.
 */
export function LoadFailed({ message, onRetry, retrying = false, disabled = false, className }: LoadFailedProps) {
  const t = useT()
  return (
    <div role="alert" className={cn('flex items-center justify-between gap-3 text-[15px]', className)}>
      <p className="min-w-0">{message}</p>
      <Button
        type="button"
        variant="outline"
        onClick={onRetry}
        disabled={retrying || disabled}
        className="h-11 shrink-0 md:h-11"
      >
        {retrying && <Loader2 className="animate-spin" />}
        {t.common.tryAgain}
      </Button>
    </div>
  )
}
