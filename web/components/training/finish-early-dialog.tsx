'use client'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useT } from '@/lib/i18n/provider'

interface FinishEarlyDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Planned sets that are not logged, and logged ones. */
  left: number
  done: number
  onFinish: () => void
}

/** Asks before a workout ends with sets left. */
export function FinishEarlyDialog({
  open,
  onOpenChange,
  left,
  done,
  onFinish,
}: FinishEarlyDialogProps) {
  const t = useT()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>{t.training.mode.finishEarly(left)}</DialogTitle>
          <DialogDescription>{t.training.mode.finishEarlyDesc(done)}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" autoFocus onClick={() => onOpenChange(false)}>
            {t.training.mode.keepTraining}
          </Button>
          <Button onClick={onFinish}>{t.training.mode.finishAnyway}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
