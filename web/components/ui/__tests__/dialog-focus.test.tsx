import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useEffect, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../dialog'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '../sheet'

/** Two views opened from state, the first of which can lead to the second. */
function Page({ typing = false }: { typing?: boolean }) {
  const [open, setOpen] = useState<'sheet' | 'dialog' | null>(null)
  const close = () => setOpen(null)
  return (
    <>
      <input aria-label="log bar" onKeyDown={(e) => e.key === 'Enter' && setOpen('dialog')} />
      <button onClick={() => setOpen('sheet')}>open sheet</button>
      <button onClick={() => setOpen('dialog')}>open dialog</button>
      <Sheet open={open === 'sheet'} onOpenChange={close}>
        <SheetContent>
          <SheetTitle>Sheet</SheetTitle>
          <SheetDescription>About it</SheetDescription>
          {open === 'sheet' && (
            <>
              <input aria-label="first field" />
              <button onClick={() => setOpen('dialog')}>go on</button>
            </>
          )}
        </SheetContent>
      </Sheet>
      <Dialog open={open === 'dialog'} onOpenChange={close}>
        <DialogContent>
          <DialogTitle>Dialog</DialogTitle>
          <DialogDescription>About it</DialogDescription>
          <input aria-label="first field" autoFocus={typing} />
        </DialogContent>
      </Dialog>
    </>
  )
}

const button = (name: string) => screen.getByRole('button', { name })
const user = userEvent.setup({ delay: null })
afterEach(() => vi.unstubAllGlobals())

describe('the focus of a dialog or sheet', () => {
  it.each([
    ['Sheet', 'open sheet'],
    ['Dialog', 'open dialog'],
  ])('%s: opens on the box, Tab goes on to its first field, and closing returns', async (name, opener) => {
    render(<Page />)
    await user.click(button(opener))
    expect(screen.getByRole('dialog', { name })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('textbox', { name: 'first field' })).toHaveFocus()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(button(opener)).toHaveFocus())
  })

  it('starts in a field that asks for it', async () => {
    render(<Page typing />)
    await user.click(button('open dialog'))
    expect(screen.getByRole('textbox', { name: 'first field' })).toHaveFocus()
  })

  it('returns to the page when one view led to another', async () => {
    render(<Page />)
    await user.click(button('open sheet'))
    await user.click(button('go on'))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Dialog' })).toHaveFocus())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(button('open sheet')).toHaveFocus())
  })

  it.each([
    [true, false],
    [false, true],
  ])('does not return to a field on a touch screen (touch: %s)', async (touch, returns) => {
    vi.stubGlobal('matchMedia', () => ({ matches: touch }))
    render(<Page />)
    const bar = screen.getByRole('textbox', { name: 'log bar' })
    await user.type(bar, '{Enter}')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await new Promise((done) => setTimeout(done))
    expect(document.activeElement === bar).toBe(returns)
  })

  it('gives the focus back one view at a time, and leaves nothing behind', async () => {
    function Nested() {
      const [open, setOpen] = useState(0)
      return (
        <>
          <button onClick={() => setOpen(1)}>open outer</button>
          <Dialog open={open >= 1 && open < 3} onOpenChange={() => setOpen(0)}>
            <DialogContent>
              <DialogTitle>Outer</DialogTitle>
              <DialogDescription>About it</DialogDescription>
              <button onClick={() => setOpen(2)}>open inner</button>
              <Dialog open={open === 2} onOpenChange={() => setOpen(1)}>
                <DialogContent>
                  <DialogTitle>Inner</DialogTitle>
                  <DialogDescription>About it</DialogDescription>
                </DialogContent>
              </Dialog>
            </DialogContent>
          </Dialog>
          <Late />
        </>
      )
    }
    render(<Nested />)
    await user.click(button('open outer'))
    await user.click(button('open inner'))
    await user.keyboard('{Escape}')
    await waitFor(() => expect(button('open inner')).toHaveFocus())
    await user.keyboard('{Escape}')
    await waitFor(() => expect(button('open outer')).toHaveFocus())
    await opensByItselfAndLeavesTheFocus()
  })

  it('leaves nothing behind when it is taken off the page while open', async () => {
    function Gone() {
      const [there, setThere] = useState(true)
      return (
        <>
          {there && <Page />}
          <button data-testid="away" onClick={() => setThere(false)} />
          <Late />
        </>
      )
    }
    render(<Gone />)
    // The page around it stays, so what it was opened from would still be there.
    await user.click(button('open dialog'))
    act(() => screen.getByTestId('away').click())
    await later()
    await opensByItselfAndLeavesTheFocus()
  })

  it('a sheet that fades out behind the view that replaced it does not touch the focus', async () => {
    // jsdom runs no animations: say that the closed sheet has one, and end it by hand.
    const real = window.getComputedStyle.bind(window)
    const style = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const found = real(el, pseudo)
      return new Proxy(found, {
        get: (from, key) => {
          if (key === 'animationName' && el.getAttribute('data-slot') === 'sheet-content')
            return el.getAttribute('data-state')
          const value = Reflect.get(from, key, from)
          return typeof value === 'function' ? value.bind(from) : value
        },
      })
    })
    render(<Page />)
    await user.click(button('open sheet'))
    const sheet = screen.getByRole('dialog', { name: 'Sheet' })
    await user.click(button('go on'))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Dialog' })).toHaveFocus())
    expect(sheet).toBeInTheDocument()

    const field = screen.getByRole('textbox', { name: 'first field' })
    await user.type(field, 'eggs')
    const back = vi.spyOn(screen.getByText('open sheet'), 'focus')
    const left = vi.fn()
    field.addEventListener('blur', left)
    act(
      () =>
        void sheet.dispatchEvent(
          Object.assign(new Event('animationend', { bubbles: true }), { animationName: 'closed' })
        )
    )
    await waitFor(() => expect(sheet).not.toBeInTheDocument())
    await later()
    expect(back).not.toHaveBeenCalled()
    expect(left).not.toHaveBeenCalled()
    expect(field).toHaveFocus()

    await user.keyboard('{Escape}')
    await waitFor(() => expect(button('open sheet')).toHaveFocus())
    style.mockRestore()
  })
})

/** Radix gives the focus back in a timer of its own. */
const later = () => act(() => new Promise<void>((done) => setTimeout(done, 20)))

let openLate: () => void
/** A dialog that opens without a tap, as a meal page does. */
function Late() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    openLate = () => setOpen(true)
  }, [])
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogTitle>Late</DialogTitle>
        <DialogDescription>About it</DialogDescription>
      </DialogContent>
    </Dialog>
  )
}

async function opensByItselfAndLeavesTheFocus() {
  act(() => (document.activeElement as HTMLElement).blur())
  act(() => openLate())
  expect(screen.getByRole('dialog', { name: 'Late' })).toHaveFocus()
  await user.keyboard('{Escape}')
  await later()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(document.body).toHaveFocus()
}
