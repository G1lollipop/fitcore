import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { DietLogItem, WorkoutLogItem } from '@/app/actions/types'
import { NutritionTargetsDialog } from '@/components/dashboard/nutrition-targets-dialog'
import { StoredMealPage } from '@/components/meal/stored-meal-page'
import { WorkoutDetailSheet } from '@/components/history/workout-detail-sheet'
import { DietLogEditDialog } from '@/components/log-form/diet-log-edit-dialog'
import { MealPhotoProvider } from '@/components/meal/meal-photo-context'
import { WorkoutLogEditDialog } from '@/components/log-form/workout-log-edit-dialog'
import { PlanDetailSheet } from '@/components/plans/plan-detail-sheet'
import { SettingsSheet } from '@/components/settings/settings-sheet'
import { WorkoutEditSheet } from '@/components/training/workout-edit-sheet'
import { en } from '@/lib/i18n/dictionaries/en'

const { settings } = vi.hoisted(() => ({
  settings: {
    gender: 'female',
    age: 41,
    height: 168,
    weight: 72,
    activity_level: 'light',
    target_calories: 2000,
    target_protein: 150,
    target_carbs: 200,
    target_fat: 70,
  },
}))
vi.mock('@/app/actions/onboarding', () => ({ getUserSettings: async () => settings }))
vi.mock('@/app/actions/settings', () => ({ updateDietPlan: vi.fn(), updateUserSettings: vi.fn() }))
vi.mock('@/app/actions/demo', () => ({ getDemoStatus: async () => ({ isGuest: false }) }))
vi.mock('@/app/actions/auth', () => ({ signOut: vi.fn() }))
vi.mock('@/app/actions/estimateFood', () => ({ estimateFood: vi.fn() }))
vi.mock('@/app/actions/food-log', () => ({
  updateDietLog: vi.fn(),
  saveDietLog: vi.fn(),
  deleteDietLog: vi.fn(),
  restoreDietLog: vi.fn(),
}))
vi.mock('@/app/actions/workout-log', () => ({
  createWorkoutLog: vi.fn(),
  updateWorkoutLog: vi.fn(),
  deleteWorkoutLog: vi.fn(),
  restoreWorkoutLog: vi.fn(),
}))
vi.mock('@/app/actions/generatePlan', () => ({ previewWorkoutPlan: vi.fn() }))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: vi.fn() }))
vi.mock('@/app/actions/history', () => ({
  getNutritionByDate: vi.fn(),
  getNutritionRange: vi.fn(),
  getWorkoutHistory: vi.fn(),
}))
vi.mock('@/app/actions/parseFoodFromPhoto', () => ({ parseFoodFromPhoto: vi.fn() }))
const sets = [{ exercise_name: 'Bench press', set_number: 1, weight_kg: 70, reps: 8 }]
vi.mock('@/app/actions/editWorkoutSets', () => ({
  editWorkoutSets: vi.fn(),
  getWorkoutToEdit: async () => ({ revision: 1, sets }),
}))
vi.mock('@/app/actions/training-history', () => ({
  getExerciseHistory: vi.fn(),
  getProgress: vi.fn(),
  getWorkoutSets: async () => sets,
}))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }))
vi.mock('@/components/layout/theme-toggle', () => ({ ThemeToggle: () => null }))

const now = new Date().toISOString()
const food: DietLogItem = {
  id: 'f1',
  food_name: 'Ramen',
  calories: 650,
  protein: 28,
  carbs: 75,
  fat: 26,
  logged_at: now,
}
const part = { calories: 325, protein: 14, carbs: 37.5, fat: 13, portion: 1 as const }
const meal: DietLogItem = {
  ...food,
  meal: {
    name: 'Ramen',
    portion: 1,
    foods: [
      { name: 'Noodles', ...part },
      { name: 'Broth', ...part },
    ],
  },
}
const workout: WorkoutLogItem = {
  id: 'w1',
  workout_name: 'Push',
  sets: 1,
  duration_minutes: 41,
  calories_burned: 300,
  logged_at: now,
}
const day = {
  name: 'Push',
  rest_day: false,
  exercises: [{ name: 'Bench press', sets: 4, reps_min: 6, reps_max: 8, weight: 70 }],
}
const plan = { id: 'p1', name: 'My plan', structure: { days: Array.from({ length: 7 }, () => day) } }

type View = (open: boolean, close: () => void) => ReactNode
const noop = () => {}
/** Each view, with something that is on it once it is ready. */
const views: Record<string, [View, () => Promise<unknown>]> = {
  'a food': [
    (open, close) => <DietLogEditDialog log={open ? food : null} onClose={close} />,
    () => screen.findByText(en.amounts.editNumbers),
  ],
  "a food's numbers": [
    (open, close) => <DietLogEditDialog startByHand log={open ? food : null} onClose={close} />,
    () => screen.findByLabelText(en.logForm.edit.foodName),
  ],
  'a photographed meal': [
    (open, close) =>
      open && (
        <StoredMealPage
          log={meal}
          date="2026-12-22"
          marked={false}
          onClose={close}
          onChecked={noop}
          onEdit={noop}
          onChanged={noop}
        />
      ),
    () => screen.findByText('Noodles'),
  ],
  'a workout': [
    (open, close) => <WorkoutLogEditDialog log={open ? workout : null} onClose={close} />,
    () => screen.findByLabelText(en.logForm.edit.workoutName),
  ],
  'the sets of a workout': [
    (open, close) => (
      <WorkoutEditSheet
        log={open ? workout : null}
        onClose={close}
        onSaved={noop}
        onUnconfirmed={noop}
        onEditDetails={noop}
      />
    ),
    () => screen.findAllByRole('spinbutton'),
  ],
  'a workout in Record': [
    (open, close) => <WorkoutDetailSheet log={open ? workout : null} onClose={close} onEdit={noop} onEditSets={noop} />,
    () => screen.findByText('Bench press'),
  ],
  'the plan': [
    (open, close) => <PlanDetailSheet plan={open ? plan : null} onOpenChange={close} onSave={async () => true} />,
    () => screen.findAllByRole('button', { name: /^Edit Push/ }),
  ],
  'the targets': [
    (open, close) => <NutritionTargetsDialog open={open} onOpenChange={close} />,
    () => screen.findByLabelText(en.plans.dietPlan.calories),
  ],
  'the settings, with age and weight': [
    (open, close) => <SettingsSheet open={open} onOpenChange={close} />,
    () => screen.findByLabelText(en.settings.age),
  ],
}

function Page({ view }: { view: View }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>edit</button>
      {view(open, () => setOpen(false))}
    </>
  )
}

function show(view: View) {
  // The settings are there already, as on the second opening: the fields come at once.
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
  render(
    <QueryClientProvider client={client}>
      <MealPhotoProvider>
        <Page view={view} />
      </MealPhotoProvider>
    </QueryClientProvider>
  )
  return userEvent.setup({ delay: null })
}
const edit = () => screen.getByRole('button', { name: 'edit' })

describe('opening something to edit it', () => {
  it.each(Object.entries(views))('%s: takes no field, and gives the focus back', async (_, [view, ready]) => {
    const user = show(view)
    // Twice, because what was read on the first opening is there at once on the second.
    for (let time = 0; time < 2; time++) {
      await user.click(edit())
      await ready()
      expect(screen.getByRole('dialog')).toHaveFocus()
      await user.keyboard('{Escape}')
      await waitFor(() => expect(edit()).toHaveFocus())
    }
  })

  it('"Edit name or numbers" shows the fields without going into one', async () => {
    const user = show(views['a food']![0])
    await user.click(edit())
    await user.click(screen.getByRole('button', { name: en.amounts.editNumbers }))
    expect(screen.getByLabelText(en.logForm.edit.foodName)).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('dialog')).toHaveFocus())
  })

  it('adding a food by hand still starts in its name', async () => {
    const user = show((open, close) => <DietLogEditDialog mode="create" open={open} onClose={close} />)
    await user.click(edit())
    expect(within(screen.getByRole('dialog')).getByLabelText(en.logForm.edit.foodName)).toHaveFocus()
  })
})
