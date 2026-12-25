import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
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
  it.each([['Sheet', 'open sheet'], ['Dialog', 'open dialog']])(
    '%s: opens on the box, Tab goes on to its first field, and closing returns',
    async (name, opener) => {
      render(<Page />)
      await user.click(button(opener))
      expect(screen.getByRole('dialog', { name })).toHaveFocus()
      await user.tab()
      expect(screen.getByRole('textbox', { name: 'first field' })).toHaveFocus()
      await user.keyboard('{Escape}')
      await waitFor(() => expect(button(opener)).toHaveFocus())
    }
  )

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

  it.each([[true, false], [false, true]])(
    'does not return to a field on a touch screen (touch: %s)',
    async (touch, returns) => {
      vi.stubGlobal('matchMedia', () => ({ matches: touch }))
      render(<Page />)
      const bar = screen.getByRole('textbox', { name: 'log bar' })
      await user.type(bar, '{Enter}')
      await user.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
      await new Promise((done) => setTimeout(done))
      expect(document.activeElement === bar).toBe(returns)
    }
  )
})
