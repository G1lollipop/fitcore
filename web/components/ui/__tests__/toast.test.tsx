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
  act(
    () =>
      void toast({
        title: 'Plan applied',
        action: (
          <ToastAction altText="Bring it back" onClick={undo}>
            Undo
          </ToastAction>
        ),
      })
  )
  await screen.findByText('Plan applied')
  rerender(page(true))
  await screen.findByRole('dialog')
  await userEvent.setup({ delay: null }).click(screen.getByRole('button', { name: 'Undo', hidden: true }))
  expect(undo).toHaveBeenCalledOnce()
  expect(onOpenChange).not.toHaveBeenCalled()
})

// jsdom has no layout, so this holds the numbers: the top bar is 3rem, and the workout's name starts below it.
it('takes no more height than the top bar on a phone, with Undo or with two lines', async () => {
  render(<Toaster />)
  act(() => void toast({ title: 'Plan applied', action: <ToastAction altText="Bring it back">Undo</ToastAction> }))
  const message = (await screen.findByText('Plan applied')).closest('li')!
  // 0.125rem above it, 2.75rem for Undo, and a line at each side.
  expect(message.parentElement).toHaveClass('top-0', 'pt-[calc(0.125rem+env(safe-area-inset-top))]')
  expect(message).toHaveClass('max-sm:min-h-[2.875rem]')
  expect(message).not.toHaveClass('py-2.5')
  const undo = screen.getByRole('button', { name: 'Undo' })
  expect(undo).toHaveClass('h-11')
  // A name and its calories stay on one line, cut at its end.
  act(
    () =>
      void toast({
        title: 'Logged',
        description: (
          <span className="line-clamp-2">
            <bdi>Oats</bdi> · 350 kcal
          </span>
        ),
      })
  )
  expect((await screen.findByText('Oats')).closest('.text-sm')).toHaveClass(
    'max-sm:group-[:not(.destructive,.whole)]:line-clamp-1',
    'max-sm:group-[:not(.destructive,.whole)]:[&_*]:inline'
  )
})

it.each([
  ['a title with one line below it', 38, false],
  ['an error of several lines', 74, true],
])('gives space above and below to %s only when it is higher than its button', async (title, height, tall) => {
  const size = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(height)
  try {
    render(<Toaster />)
    act(
      () => void toast({ variant: 'destructive', title, action: <ToastAction altText="Try again">Retry</ToastAction> })
    )
    const message = (await screen.findByText(title)).closest('li')!
    expect(message).toHaveClass('max-sm:has-data-tall:py-2.5')
    expect(message.querySelector('[data-tall]') !== null).toBe(tall)
  } finally {
    size.mockRestore()
  }
})
