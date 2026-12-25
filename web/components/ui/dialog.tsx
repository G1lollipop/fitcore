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

/** Of the box that opened last and is still open, what to go back to: the nearest first. */
let lastOpeners: Element[] = []

function openersNow(): Element[] {
  const from = document.activeElement
  // The button that led here can be gone already, with the box it was in.
  if (!from || from === document.body) return [...lastOpeners]
  return from.closest('[role=dialog]') ? [from, ...lastOpeners] : [from]
}

/**
 * The box of every dialog and sheet.
 *
 * Opening puts the focus on the box itself, where a screen reader reads the title and Tab
 * goes on to the first control. Radix would take that first control, which is often a field,
 * and a phone would open its keyboard. A view that is there only to type something new says
 * so with `autoFocus` on its field.
 *
 * Closing gives focus back to what had it when the box opened: Radix does so for a
 * trigger only, and most dialogs here open from state. A box that took the place of
 * another one gives it back to where that one was opened from.
 */
function DialogBox({
  onOpenAutoFocus,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content>) {
  // Read while rendering: a field with autoFocus has the focus right after.
  const [openers] = React.useState(openersNow)
  React.useEffect(() => {
    lastOpeners = openers
  }, [openers])
  return (
    <DialogPrimitive.Content
      onOpenAutoFocus={(event) => {
        onOpenAutoFocus?.(event)
        if (event.defaultPrevented) return
        event.preventDefault()
        ;(event.currentTarget as HTMLElement).focus({ preventScroll: true })
      }}
      onCloseAutoFocus={(event) => {
        onCloseAutoFocus?.(event)
        if (lastOpeners === openers) lastOpeners = openers.slice(1)
        const openedFrom = openers.find((one) => one.isConnected)
        if (event.defaultPrevented || !(openedFrom instanceof HTMLElement)) return
        // Back in a field, a phone would open its keyboard.
        if (openedFrom.matches('input, textarea') && window.matchMedia?.('(pointer: coarse)').matches) return
        event.preventDefault()
        openedFrom.focus({ preventScroll: true })
      }}
      {...props}
    />
  )
}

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
