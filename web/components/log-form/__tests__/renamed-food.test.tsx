import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'
import { DietLogEditDialog } from '../diet-log-edit-dialog'

const mocks = vi.hoisted(() => ({ estimateFood: vi.fn(), updateDietLog: vi.fn(), toast: vi.fn() }))
vi.mock('@/app/actions/estimateFood', () => ({ estimateFood: mocks.estimateFood }))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: mocks.updateDietLog }))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: vi.fn() }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }))

const text = en.amounts.renamed
const log = {
  id: 'f1',
  food_name: 'Ramen',
  calories: 650,
  protein: 28,
  carbs: 75,
  fat: 26,
  logged_at: new Date().toISOString(),
}
const soup = { calories: 180, protein: 4, carbs: 24, fat: 7 }
const name = () => screen.getByLabelText(en.logForm.edit.foodName)
const calories = () => screen.getByLabelText<HTMLInputElement>(en.logForm.edit.calories).value
const ask = () => screen.queryByRole('button', { name: text.update })
const save = () => screen.getByRole('button', { name: en.logForm.edit.save })

async function rename(to: string) {
  const user = userEvent.setup({ delay: null })
  const onClose = vi.fn()
  const { rerender } = render(<DietLogEditDialog log={null} startByHand onClose={onClose} />)
  rerender(<DietLogEditDialog log={log} startByHand onClose={onClose} />)
  await user.clear(name())
  await user.type(name(), to)
  return user
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.estimateFood.mockResolvedValue({ success: true, data: soup })
  mocks.updateDietLog.mockResolvedValue({ success: true })
})

describe('a food whose name was changed', () => {
  it('can get new numbers, which only Save stores', async () => {
    const user = await rename('Tomato soup')
    expect(screen.getByText(text.ask)).toBeInTheDocument()
    await user.click(ask()!)
    await waitFor(() => expect(calories()).toBe('180'))
    expect(screen.getByText(text.updated)).toBeInTheDocument()
    expect(mocks.estimateFood).toHaveBeenCalledWith('Tomato soup')
    expect(mocks.updateDietLog).not.toHaveBeenCalled()
    await user.click(save())
    expect(mocks.updateDietLog).toHaveBeenCalledWith(
      'f1',
      expect.objectContaining({ id: 'f1', food_name: 'Tomato soup', ...soup })
    )
  })

  it('is only an offer: Save keeps the numbers without it', async () => {
    const user = await rename('Tomato soup')
    await user.click(save())
    expect(mocks.estimateFood).not.toHaveBeenCalled()
    expect(mocks.updateDietLog).toHaveBeenCalledWith(
      'f1',
      expect.objectContaining({ calories: 650 })
    )
  })

  it('does not save cleared calories as 0, but a typed 0', async () => {
    const user = await rename('Water')
    const field = screen.getByLabelText(en.logForm.edit.calories)
    await user.clear(field)
    expect(screen.queryByRole('alert')).toBeNull()
    await user.click(save())
    expect(screen.getByRole('alert')).toHaveTextContent(en.logForm.edit.noCalories)
    expect(mocks.updateDietLog).not.toHaveBeenCalled()
    await user.type(field, '0')
    expect(screen.queryByRole('alert')).toBeNull()
    await user.click(save())
    expect(mocks.updateDietLog).toHaveBeenCalledWith('f1', expect.objectContaining({ calories: 0 }))
  })

  it('asks once before it saves more than one entry can plausibly have', async () => {
    const user = await rename('Ramen')
    const field = screen.getByLabelText(en.logForm.edit.calories)
    const anyway = () => screen.queryByRole('button', { name: en.goals.saveAnyway })
    await user.clear(field)
    await user.type(field, '99999')
    await user.click(save())
    expect(screen.getByRole('alert')).toHaveTextContent('More than 5,000 kcal')
    expect(mocks.updateDietLog).not.toHaveBeenCalled()
    // Another number is another question.
    await user.type(field, '{Backspace}')
    expect(anyway()).toBeNull()
    await user.click(save())
    expect(mocks.updateDietLog).not.toHaveBeenCalled()
    await user.click(anyway()!)
    expect(mocks.updateDietLog).toHaveBeenCalledWith(
      'f1',
      expect.objectContaining({ calories: 9999 })
    )
  })

  it('is not offered for the same name, or once a number was typed', async () => {
    const user = await rename('ramen ')
    expect(ask()).toBeNull()
    await user.type(name(), 'x')
    expect(ask()).not.toBeNull()
    await user.type(screen.getByLabelText(en.logForm.edit.protein), '1')
    expect(ask()).toBeNull()
  })

  it('keeps the old numbers when the AI fails, and can be tried again', async () => {
    mocks.estimateFood.mockResolvedValueOnce({ success: false, error: 'AI_PARSE_EMPTY' })
    const user = await rename('Tomato soup')
    await user.click(ask()!)
    expect(await screen.findByRole('alert')).toHaveTextContent(en.errors.AI_PARSE_EMPTY!)
    expect(calories()).toBe('650')
    await user.click(screen.getByRole('button', { name: en.common.tryAgain }))
    await waitFor(() => expect(calories()).toBe('180'))
  })

  it('drops an answer about a name that was changed again', async () => {
    let answer!: (value: unknown) => void
    mocks.estimateFood.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const user = await rename('Tomato')
    await user.click(ask()!)
    await user.type(name(), ' salad')
    await act(async () => answer({ success: true, data: soup }))
    expect(calories()).toBe('650')
    expect(ask()).not.toBeNull()
  })

  it('drops an answer that comes when another food is open after Delete', async () => {
    let answer!: (value: unknown) => void
    mocks.estimateFood.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const user = userEvent.setup({ delay: null })
    const form = (food: typeof log | null) => (
      <DietLogEditDialog log={food} startByHand onClose={vi.fn()} onDelete={vi.fn()} />
    )
    const { rerender } = render(form(null))
    rerender(form(log))
    await user.type(name(), ' soup')
    await user.click(ask()!)
    await user.click(screen.getByRole('button', { name: en.deleteEntry.deleteFood }))
    rerender(form(null))
    rerender(form({ ...log, id: 'f2', food_name: 'Banana', calories: 95 }))
    await act(async () => answer({ success: true, data: soup }))
    expect(calories()).toBe('95')
    expect(screen.queryByText(text.updated)).toBeNull()
  })

  it('can be asked again when Save came first and failed', async () => {
    let answer!: (value: unknown) => void
    mocks.estimateFood.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    mocks.updateDietLog.mockResolvedValue({ success: false, error: 'DB_UPDATE_FAILED' })
    const user = await rename('Tomato soup')
    await user.click(ask()!)
    await user.click(save())
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled())
    await act(async () => answer({ success: true, data: soup }))
    expect(calories()).toBe('650')
    expect(screen.queryByText(text.asking)).toBeNull()
    await user.click(ask()!)
    await waitFor(() => expect(calories()).toBe('180'))
  })

  it('does not say that nothing was saved when the AI is busy: the entry is', async () => {
    mocks.estimateFood.mockResolvedValueOnce({ success: false, error: 'AI_UNAVAILABLE' })
    const user = await rename('Tomato soup')
    await user.click(ask()!)
    expect(await screen.findByRole('alert')).toHaveTextContent(en.amounts.aiBusy)
  })
})

describe('the name of a food that is edited', () => {
  it('cannot be saved empty, and is saved without the spaces around it', async () => {
    const user = await rename('  ')
    expect(save()).toBeDisabled()
    await user.type(name(), 'Udon ')
    await user.click(save())
    expect(mocks.updateDietLog).toHaveBeenCalledWith(
      'f1',
      expect.objectContaining({ food_name: 'Udon' })
    )
  })

  it.each([
    ['is not read again after a refusal that stored nothing', 'FOOD_NAME_TOO_LONG', 0],
    ['is read again when it may have been stored', 'DB_UPDATE_FAILED', 1],
  ])('%s', async (_, error, times) => {
    const onUnconfirmed = vi.fn()
    const { rerender } = render(
      <DietLogEditDialog log={null} startByHand onClose={vi.fn()} onUnconfirmed={onUnconfirmed} />
    )
    rerender(
      <DietLogEditDialog log={log} startByHand onClose={vi.fn()} onUnconfirmed={onUnconfirmed} />
    )
    mocks.updateDietLog.mockResolvedValue({ success: false, error })
    const user = userEvent.setup({ delay: null })
    await user.type(name(), ' x')
    await user.click(save())
    await waitFor(() => expect(mocks.toast).toHaveBeenCalled())
    await user.click(screen.getByRole('button', { name: en.common.cancel }))
    expect(onUnconfirmed).toHaveBeenCalledTimes(times)
  })
})
