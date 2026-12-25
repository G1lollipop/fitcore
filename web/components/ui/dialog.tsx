'use client'

import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { XIcon } from 'lucide-react'

import { cn } from '@/lib/utils'

function Dialog({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return (
    <DialogPrimitive.Overlay
      data-slot="dialog-overlay"
      className={cn(
        'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50',
        className,
      )}
      {...props}
    />
  )
}

interface Box {
  /** What had the focus when it opened. */
  opener: Element | null
  /** Boxes that opened later have a higher one. */
  order: number
}
/** The boxes on the page now, also one that is still fading out. The newest is last. */
const boxes: Box[] = []
let opened = 0

/**
 * The box of every dialog and sheet.
 *
 * Opening puts the focus on the box itself, where a screen reader reads the title and Tab
 * goes on to the first control. Radix would take that first control, which is often a field,
 * and a phone would open its keyboard. A view that is there only to type something new says
 * so with `autoFocus` on its field.
 *
 * Closing gives the focus back to what had it: Radix does so for a trigger only, and most
 * dialogs here open from state. A box that another one took the place of touches no focus
 * when it is gone, which can be after the user is busy in the new one. It leaves what it was
 * opened from to that one, whose own opener went away with it.
 */
function DialogBox({
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content>) {
  // Read while rendering: a field with autoFocus has the focus right after.
  const [openedFrom] = React.useState(() => document.activeElement)
  const box = React.useRef<Box | null>(null)
  React.useEffect(() => {
    const self = (box.current = { opener: openedFrom, order: ++opened })
    boxes.push(self)
    return () => void boxes.splice(boxes.indexOf(self), 1)
  }, [openedFrom])
  return (
    <DialogPrimitive.Content
      onOpenAutoFocus={(event) => {
        onOpenAutoFocus?.(event)
        if (event.defaultPrevented) return
        event.preventDefault()
        ;(event.currentTarget as HTMLElement).focus({ preventScroll: true })
      }}
      // Runs once the box is off the page.
      onCloseAutoFocus={(event) => {
        onCloseAutoFocus?.(event)
        const self = box.current
        if (event.defaultPrevented || !self) return
        const newest = boxes.at(-1)
        if (newest && newest.order > self.order) {
          event.preventDefault()
          if (!canTakeFocus(newest.opener)) newest.opener = self.opener
          return
        }
        // Without one, Radix still knows the trigger, if there is one.
        if (!canTakeFocus(self.opener)) return
        event.preventDefault()
        // Back in a field, a phone would open its keyboard.
        if (self.opener.matches('input, textarea') && window.matchMedia?.('(pointer: coarse)').matches) return
        self.opener.focus({ preventScroll: true })
      }}
      {...props}
    />
  )
}

const canTakeFocus = (element: Element | null): element is HTMLElement =>
  element instanceof HTMLElement && element.isConnected && element !== document.body

function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean
}) {
  return (
    <DialogPortal data-slot="dialog-portal">
      <DialogOverlay />
      <DialogBox
        data-slot="dialog-content"
        className={cn(
          'bg-popover text-popover-foreground border border-border data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 fixed top-[50%] left-[50%] z-50 grid max-h-[calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] gap-4 overflow-y-auto overscroll-contain rounded-2xl p-5 outline-none duration-200 sm:p-6 sm:max-w-lg',
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className="focus-visible:ring-ring text-muted-foreground hover:bg-secondary hover:text-foreground absolute flex size-11 items-center justify-center rounded-lg transition-colors outline-none focus-visible:ring-2 disabled:pointer-events-none top-1.5 right-1.5 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
          >
            <XIcon />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogBox>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-header"
      className={cn('flex flex-col gap-1.5 pr-8 text-left', className)}
      {...props}
    />
  )
}

function DialogFooter({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        // Stays in view while a tall dialog scrolls; the negative offsets cover the
        // dialog's own padding, which sticky positioning otherwise keeps clear.
        'sticky -bottom-5 -mx-5 -mb-5 flex gap-2 border-t border-border bg-popover px-5 py-3 sm:-bottom-6 sm:-mx-6 sm:-mb-6 sm:px-6 [&>button]:h-12 [&>button]:flex-1 [&>button]:text-base [&>button]:font-bold',
        className,
      )}
      {...props}
    />
  )
}

function DialogTitle({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn('font-display text-2xl leading-tight font-bold', className)}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn('text-muted-foreground text-sm', className)}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogBox,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
