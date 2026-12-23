import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { en } from '@/lib/i18n/dictionaries/en'

const { create, update, toast } = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), toast: vi.fn() }))
vi.mock('@/app/actions/saveDietLog', () => ({ saveDietLog: (item: { id: string }) => create(item.id, item) }))
vi.mock('@/app/actions/updateDietLog', () => ({ updateDietLog: update }))
vi.mock('@/app/actions/logWorkout', () => ({ createWorkoutLog: create, updateWorkoutLog: update }))
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }))

import { DietLogEditDialog } from '../diet-log-edit-dialog'
import { WorkoutLogEditDialog } from '../workout-log-edit-dialog'

const text = en.logForm
const lost = () => Promise.reject(new TypeError('Failed to fetch'))
const refused = { success: false, error: 'DB_INSERT_FAILED' }
const logged_at = '2026-07-07T17:00:00Z'

const onSuccess = vi.fn()
const onUnconfirmed = vi.fn()

const kinds = [
  {
    kind: 'food',
    label: text.edit.foodName,
    field: 'food_name',
    Dialog: DietLogEditDialog,
    log: { id: 'f1', food_name: 'Rice', calories: 200, protein: 4, carbs: 45, fat: 1, logged_at },
  },
  {
    kind: 'workout',
    label: text.edit.workoutName,
    field: 'workout_name',
    Dialog: WorkoutLogEditDialog,
    log: { id: 'w1', workout_name: 'Rice', sets: 3, duration_minutes: 30, calories_burned: 200, logged_at },
  },
]

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe.each(kinds)('the $kind form without a connection', ({ kind, Dialog: AnyDialog, label, field, log }) => {
  const Dialog = AnyDialog as typeof DietLogEditDialog

  function open(mode: 'create' | 'edit') {
    function Host() {
      const [shown, setShown] = useState(true)
      return (
        <>
          <button onClick={() => setShown(true)}>open</button>
          <Dialog
            {...(mode === 'edit' ? { log: shown ? (log as never) : null } : { mode, open: shown })}
            dateStr="2026-07-07"
            onClose={() => setShown(false)}
            onSuccess={onSuccess}
            onUnconfirmed={onUnconfirmed}
          />
        </>
      )
    }
    // The dialogs always mount closed.
    const user = userEvent.setup({ delay: null })
    function Page() {
      const [mounted, setMounted] = useState(false)
      return mounted ? <Host /> : <button onClick={() => setMounted(true)}>mount</button>
    }
    render(<Page />)
    return user
  }

  /** Close and open again, since the form fills itself when it opens. */
  async function start(mode: 'create' | 'edit') {
    const user = open(mode)
    await user.click(screen.getByText('mount'))
    await user.keyboard('{Escape}')
    await user.click(screen.getByText('open'))
    if (kind === 'food' && mode === 'edit') {
      await user.click(screen.getByRole('button', { name: en.amounts.editNumbers }))
    }
    vi.clearAllMocks()
    return user
  }
  const name = () => screen.getByLabelText(label)
  const save = (mode: 'create' | 'edit') => screen.getByRole('button', { name: text[mode].save })

  it('unlocks an edit, keeps what was typed and says what happened', async () => {
    update.mockImplementation(lost)
    const user = await start('edit')
    await user.type(name(), ' pudding')
    await user.click(save('edit'))

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        variant: 'destructive',
        title: text.edit.updateFailed,
        description: en.errors.NO_ANSWER,
      })
    )
    expect(name()).toHaveValue('Rice pudding')
    expect(name()).toBeEnabled()
    expect(save('edit')).toBeEnabled()

    // It may have been saved, so the day is read again on the way out.
    await user.click(screen.getByRole('button', { name: en.common.cancel }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(onUnconfirmed).toHaveBeenCalledTimes(1)
    expect(onSuccess).not.toHaveBeenCalled()
  })

  it('sends a new entry again under the same id, and a later one under another', async () => {
    create.mockImplementationOnce(lost).mockResolvedValue({ success: true })
    const user = await start('create')
    await user.type(name(), 'Soup')
    await user.click(save('create'))
    await waitFor(() => expect(save('create')).toBeEnabled())
    expect(toast.mock.calls[0]![0].description).toContain(en.resilience.retrySafe)
    expect(name()).toHaveValue('Soup')

    await user.click(save('create'))
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1))
    const [first, second] = create.mock.calls.map(([id]) => id)
    expect(first).toMatch(/^[0-9a-f-]{36}$/)
    expect(second).toBe(first)
    expect(onUnconfirmed).not.toHaveBeenCalled()

    await user.click(screen.getByText('open'))
    await user.type(name(), 'Soup')
    await user.click(save('create'))
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(2))
    expect(create.mock.calls[2]![0]).not.toBe(first)
  })

  it('brings the stored entry up to date when the form changed after a lost answer', async () => {
    create.mockImplementationOnce(lost).mockResolvedValue(refused)
    update.mockResolvedValue({ success: true })
    const user = await start('create')
    await user.type(name(), 'Soup')
    await user.click(save('create'))
    await waitFor(() => expect(save('create')).toBeEnabled())
    await user.type(name(), ' of the day')
    await user.click(save('create'))

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1))
    const id = create.mock.calls[0]![0]
    expect(update).toHaveBeenCalledWith(
      id,
      expect.objectContaining({ [field]: 'Soup of the day' }),
      { from: '2026-07-07', date: '2026-07-07', time: '12:00' }
    )
    // Noon in Chicago, as the server dates an entry added to an earlier day.
    expect(onSuccess.mock.calls[0]![0]).toMatchObject({ id, [field]: 'Soup of the day', logged_at: '2026-07-07T17:00:00.000Z' })
  })

  it('does not touch a stored entry when the server simply refused', async () => {
    create.mockResolvedValue(refused)
    const user = await start('create')
    await user.type(name(), 'Soup')
    await user.click(save('create'))
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: en.errors.DB_INSERT_FAILED })))
    await user.click(save('create'))
    await waitFor(() => expect(toast).toHaveBeenCalledTimes(2))
    expect(update).not.toHaveBeenCalled()
  })

  it('suggests signing in again after an answer that is not one', async () => {
    update.mockRejectedValue(new Error('An unexpected response was received from the server.'))
    const user = await start('edit')
    await user.click(save('edit'))
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringMatching(/sign in again/) }))
    )
  })
})

describe('how much of a saved food was eaten', () => {
  const log = { id: 'f1', food_name: 'Rice', calories: 205, protein: 5, carbs: 45, fat: 1, logged_at }
  const portion = (n: number) =>
    screen.getByRole('button', { name: n === 1 ? en.amounts.asWas : en.amounts.portionAria(n) })
  const save = () => screen.getByRole('button', { name: text.edit.save })

  function open(marked = false) {
    const user = userEvent.setup({ delay: null })
    const dialog = (shown: boolean) => (
      <DietLogEditDialog
        log={shown ? log : null}
        marked={marked}
        dateStr="2026-07-07"
        onClose={() => {}}
        onSuccess={onSuccess}
      />
    )
    const { rerender } = render(dialog(false))
    rerender(dialog(true))
    return user
  }

  it('scales every number from the values it opened with, and saves only then', async () => {
    update.mockResolvedValue({ success: true })
    const user = open()
    for (const n of [0.5, 1.5, 0.5, 2, 0.5]) await user.click(portion(n))
    expect(portion(0.5)).toHaveAttribute('aria-pressed', 'true')
    expect(update).not.toHaveBeenCalled()
    await user.click(save())
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1))
    // Without a day or time, so the entry stays where it is.
    expect(update.mock.calls).toEqual([
      ['f1', { ...log, calories: 103, protein: 3, carbs: 23, fat: 1 }],
    ])
  })

  it('goes back to exactly the opened values with 1', async () => {
    update.mockResolvedValue({ success: true })
    const user = open()
    await user.click(portion(1.5))
    await user.click(portion(1))
    await user.click(save())
    await waitFor(() => expect(update).toHaveBeenCalledWith('f1', log))
  })

  it('is sent together with a new time', async () => {
    update.mockResolvedValue({ success: true })
    const user = open()
    await user.click(portion(2))
    fireEvent.change(screen.getByLabelText(en.entryTime.time), { target: { value: '09:30' } })
    expect(screen.getByText(en.nutrition.countsAs.breakfast)).toBeInTheDocument()
    await user.click(save())
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    expect(update.mock.calls[0]![1]).toMatchObject({ calories: 410 })
    expect(update.mock.calls[0]![2]).toEqual({ from: '2026-07-07', date: '2026-07-07', time: '09:30' })
  })

  it('keeps the choice after a failure, and trying again does not scale it twice', async () => {
    update.mockResolvedValueOnce({ success: false, error: 'DB_UPDATE_FAILED' }).mockResolvedValue({ success: true })
    const user = open()
    await user.click(portion(2))
    await user.click(save())
    await waitFor(() => expect(save()).toBeEnabled())
    expect(onSuccess).not.toHaveBeenCalled()
    expect(portion(2)).toHaveAttribute('aria-pressed', 'true')
    await user.click(save())
    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1))
    expect(update.mock.calls.map(([, sent]) => sent.calories)).toEqual([410, 410])
  })

  it('fills the detailed form, which then takes over', async () => {
    const user = open()
    await user.click(portion(2))
    await user.click(screen.getByRole('button', { name: en.amounts.editNumbers }))
    expect(screen.getByLabelText(text.edit.calories)).toHaveValue(410)
    expect(screen.queryByRole('group', { name: en.amounts.portionOf('Rice') })).not.toBeInTheDocument()
  })

  it('shows an unchecked estimate as one, also after a portion was chosen', async () => {
    const user = open(true)
    await user.click(portion(2))
    expect(screen.getByText(/^410/)).toHaveTextContent(en.dashboard.overview.estimated)
  })
})
