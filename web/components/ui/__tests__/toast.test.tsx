import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { ToastAction } from '@/components/ui/toast'
import { Toaster } from '@/components/ui/toaster'
import { toast } from '@/hooks/use-toast'

// jsdom has no pointer capture, which the message asks about on every tap.
Element.prototype.hasPointerCapture ??= () => false

it('Undo can be tapped when a sheet opens after the message, and the sheet stays', async () => {
  const undo = vi.fn()
  const onOpenChange = vi.fn()
  const page = (open: boolean) => (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent>
          <SheetTitle>Plan</SheetTitle>
          <SheetDescription>Week</SheetDescription>
        </SheetContent>
      </Sheet>
      <Toaster />
    </>
  )
  const { rerender } = render(page(false))
  act(() => void toast({ title: 'Plan applied', action: <ToastAction altText="Bring it back" onClick={undo}>Undo</ToastAction> }))
  await screen.findByText('Plan applied')
  rerender(page(true))
  await screen.findByRole('dialog')
  await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: 'Undo', hidden: true }))
  expect(undo).toHaveBeenCalledOnce()
  expect(onOpenChange).not.toHaveBeenCalled()
})
