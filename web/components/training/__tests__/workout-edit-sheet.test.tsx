import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { editWorkoutSets, getWorkoutToEdit } from '@/app/actions/editWorkoutSets'
import type { WorkoutLogItem } from '@/app/actions/types'
import { UnitsProvider } from '@/components/units/units-context'
import { en } from '@/lib/i18n/dictionaries/en'
import { WorkoutEditSheet } from '../workout-edit-sheet'

vi.mock('@/app/actions/editWorkoutSets', () => ({ getWorkoutToEdit: vi.fn(), editWorkoutSets: vi.fn() }))
vi.mock('@/app/actions/training-history', () => ({}))

const text = en.editWorkout
const read = vi.mocked(getWorkoutToEdit)
const send = vi.mocked(editWorkoutSets)
const log: WorkoutLogItem = {
  id: 'w1', workout_name: 'Push', sets: 3, duration_minutes: 48, calories_burned: 218,
  plan_id: 'plan-1', session_revision: 7, logged_at: '2026-12-23T18:00:00Z',
}
const saved = { id: 'w1', sets: 4, calories_burned: 218, session_revision: 1_000_008 }

async function open(lb = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const forget = vi.spyOn(client, 'invalidateQueries')
  const on = { onClose: vi.fn(), onSaved: vi.fn(), onUnconfirmed: vi.fn(), onEditDetails: vi.fn() }
  render(
    <QueryClientProvider client={client}>
      <UnitsProvider choice={{ body: lb ? 'imperial' : 'metric', gym: null }}>
        <WorkoutEditSheet log={log} {...on} />
      </UnitsProvider>
    </QueryClientProvider>
  )
  await screen.findByRole('region', { name: 'Bench Press' })
  return { ...on, forget, user: userEvent.setup({ delay: null }) }
}
const field = (name: string) => screen.getByRole('spinbutton', { name })
const button = (name: string) => screen.getByRole('button', { name })
const save = () => button(en.logForm.edit.save)

beforeEach(() => {
  read.mockReset().mockResolvedValue({
    revision: 7,
    sets: [
      { exercise_name: 'Bench Press 4 sets 6-8 reps 70kg', weight_kg: 70, reps: 8 },
      { exercise_name: 'Bench Press 4 sets 6-8 reps 70kg', weight_kg: 70, reps: 7 },
      { exercise_name: 'Dips', weight_kg: null, reps: 12 },
    ],
  })
  send.mockReset().mockResolvedValue({ success: true, data: saved })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

it('corrects, adds and removes, and sends the whole workout under its own id', async () => {
  const { user, onSaved, onClose, forget } = await open()
  expect(save()).toBeDisabled()

  await user.clear(field('Bench Press, set 1, weight in kg'))
  await user.type(field('Bench Press, set 1, weight in kg'), '72.5')
  await user.click(button(text.removeAria('Bench Press', 2)))
  await user.click(button(text.addSetAria('Dips')))
  await user.clear(field('Dips, set 2, reps'))
  await user.type(field('Dips, set 2, reps'), '9')
  await user.click(button(text.addExercise))
  await user.type(screen.getByRole('textbox', { name: text.exerciseName }), 'Plank')
  await user.type(field('Plank, set 1, reps'), '1')
  await user.click(save())

  expect(send).toHaveBeenCalledExactlyOnceWith({
    workoutLogId: 'w1',
    revision: 1_000_008,
    exercises: [
      // The name stays as it is stored, or "last time" would lose it.
      { name: 'Bench Press 4 sets 6-8 reps 70kg', sets: [{ weightKg: 72.5, reps: 8 }] },
      { name: 'Dips', sets: [{ weightKg: null, reps: 12 }, { weightKg: null, reps: 9 }] },
      { name: 'Plank', sets: [{ weightKg: null, reps: 1 }] },
    ],
  })
  expect(onSaved).toHaveBeenCalledExactlyOnceWith({ ...log, ...saved })
  expect(onClose).toHaveBeenCalled()
  // "Last time" and Trends must count the new numbers.
  expect(forget).toHaveBeenCalledWith({ queryKey: ['training-history'] })
  expect(forget).toHaveBeenCalledWith({ queryKey: ['progress'] })
})

it('leaves the stored kilos of a set alone that was only shown in lb', async () => {
  const { user } = await open(true)
  expect(field('Bench Press, set 1, weight in lb')).toHaveValue(154.5)
  await user.clear(field('Bench Press, set 1, reps'))
  await user.type(field('Bench Press, set 1, reps'), '6')
  await user.click(save())
  expect(send.mock.calls[0]![0].exercises[0]!.sets[0]).toEqual({ weightKg: 70, reps: 6 })
})

it('sends the same revision for a repeat, and a newer one for other numbers', async () => {
  send.mockRejectedValueOnce(new TypeError('offline')).mockRejectedValueOnce(new TypeError('offline'))
  const { user, onSaved, onClose } = await open()
  await user.click(button(text.addSetAria('Dips')))
  await user.click(save())
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(onClose).not.toHaveBeenCalled()
  await user.click(save())
  await waitFor(() => expect(save()).toBeEnabled())
  await user.click(button(text.addSetAria('Dips')))
  await user.click(save())
  expect(send.mock.calls.map(([sent]) => sent.revision)).toEqual([1_000_008, 1_000_008, 1_000_009])
  expect(onSaved).toHaveBeenCalledTimes(1)
})

it('asks before changes are lost, and says when a save may have been stored', async () => {
  const ask = vi.fn(() => false)
  vi.stubGlobal('confirm', ask)
  send.mockRejectedValue(new TypeError('offline'))
  const { user, onClose, onUnconfirmed } = await open()
  await user.click(button(text.addSetAria('Dips')))
  await user.click(save())
  await screen.findByRole('alert')
  await user.keyboard('{Escape}')
  expect(ask).toHaveBeenCalledWith(text.discard)
  expect(onClose).not.toHaveBeenCalled()
  ask.mockReturnValue(true)
  await user.keyboard('{Escape}')
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(onUnconfirmed).toHaveBeenCalledTimes(1)
  vi.unstubAllGlobals()
})

it('does not send an empty set, a nameless exercise or an empty workout', async () => {
  const { user } = await open()
  await user.click(button(text.addExercise))
  await user.click(save())
  expect(screen.getByRole('alert')).toHaveTextContent(text.needName)
  await user.type(screen.getByRole('textbox', { name: text.exerciseName }), 'Plank')
  await user.click(save())
  expect(screen.getByRole('alert')).toHaveTextContent(text.needValues)
  for (const [name, set] of [['Plank', 1], ['Dips', 1], ['Bench Press', 2], ['Bench Press', 1]] as const) {
    await user.click(button(text.removeAria(name, set)))
  }
  expect(screen.getByText(text.empty)).toBeInTheDocument()
  expect(save()).toBeDisabled()
  expect(send).not.toHaveBeenCalled()
})
