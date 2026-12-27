import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getWorkoutToEdit } from '@/app/actions/editWorkoutSets'
import { getExerciseHistory } from '@/app/actions/training-history'
import { getWorkoutHistory } from '@/app/actions/history'
import type { CurrentPlan, TodayWorkoutInfo, WorkoutLogItem } from '@/app/actions/types'
import { UnitsProvider } from '@/components/units/units-context'
import type { PlanDay } from '@/lib/plans/types'
import { workoutsRangeKey } from '@/lib/queries/history'
import { HomePlanSection } from '../home-plan-section'

vi.mock('@/app/actions/editWorkoutSets', () => ({ getWorkoutToEdit: vi.fn(), editWorkoutSets: vi.fn() }))
vi.mock('@/app/actions/training-history', () => ({ getExerciseHistory: vi.fn() }))
vi.mock('@/app/actions/history', () => ({ getNutritionRange: vi.fn(), getWorkoutHistory: vi.fn() }))
vi.mock('@/app/actions/generatePlan', () => ({
  previewWorkoutPlan: vi.fn(), confirmWorkoutPlan: vi.fn(), generateWorkoutPlan: vi.fn(),
}))
vi.mock('@/app/actions/plans', () => ({
  deletePlan: vi.fn(), updatePlanStructure: vi.fn(), createCustomPlan: vi.fn(), setCurrentPlan: vi.fn(),
}))
vi.mock('@/app/actions/dashboard', () => ({ getDashboardData: vi.fn() }))
vi.mock('@/components/training/training-mode', () => ({ TrainingMode: () => <p>training</p> }))

const rest: PlanDay = { name: 'Rest', rest_day: true, exercises: [] }
const push: PlanDay = {
  name: 'Push', rest_day: false,
  exercises: [
    { name: 'Bench press', sets: 4, reps_min: 6, reps_max: 8, weight: 70 },
    { name: 'Dips', sets: 3, reps_min: 10, reps_max: 10, weight: null },
  ],
}
const pull: PlanDay = {
  name: 'Pull', rest_day: false,
  exercises: [{ name: 'Barbell row', sets: 3, reps_min: 8, reps_max: 10, weight: 60 }],
}

/** Thursday, 14 May 2026. */
const infoOf = (day: PlanDay): TodayWorkoutInfo => ({
  plan: { id: 'plan-1', name: 'My plan' },
  todayDay: { id: 'd', name: day.name, isRestDay: day.rest_day },
  exercises: day.exercises.map((ex, i) => ({
    id: `${i}`, text: ex.name, exerciseName: ex.name, sets: ex.sets ?? undefined,
    repsMin: ex.reps_min ?? undefined, repsMax: ex.reps_max ?? undefined, weight: ex.weight ?? undefined,
  })),
})
const planOf = (days: PlanDay[]): CurrentPlan => ({
  id: 'plan-1', name: 'My plan', description: null, structure: { days },
})
const logged = (change: Partial<WorkoutLogItem> = {}): WorkoutLogItem => ({
  id: 'w1', workout_name: 'Push', sets: 7, duration_minutes: 41, calories_burned: 300,
  plan_id: 'plan-1', logged_at: '2026-05-14T17:00:00.000Z', ...change,
})

function show(
  day: PlanDay,
  { week = [rest, pull, rest, day, rest, pull, rest], logs = [] as WorkoutLogItem[], client = new QueryClient(), lb = false } = {}
) {
  render(
    <QueryClientProvider client={client}>
      <UnitsProvider choice={{ body: lb ? 'imperial' : 'metric', gym: null }}>
        <HomePlanSection info={infoOf(day)} currentPlan={planOf(week)} todayWorkoutLogs={logs} userId="user-1" />
      </UnitsProvider>
    </QueryClientProvider>
  )
  return within(screen.getByRole('region', { name: 'Training' }))
}

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-05-14T18:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
  expect(getExerciseHistory).not.toHaveBeenCalled()
  expect(getWorkoutHistory).not.toHaveBeenCalled()
})

describe('training on Today', () => {
  it.each([[false, '70 kg'], [true, '155 lb']])(
    'lists each exercise with sets, reps and weight in the unit of the user (lb: %s)',
    (lb, weight) => {
      const block = show(push, { lb })
      expect(block.getByRole('heading', { level: 2, name: 'Push' })).toBeInTheDocument()
      expect(block.getByText(/2 exercises/)).toHaveTextContent('2 exercises · 7 sets')
      const [bench, dips] = block.getAllByRole('listitem')
      expect(bench).toHaveTextContent(`Bench press4 × 6–8${weight}`)
      expect(dips).toHaveTextContent(/^Dips3 × 10$/)
    }
  )

  it('shows the reps when only the most are planned', () => {
    const block = show({ ...push, exercises: [{ name: 'Dips', sets: 3, reps_min: null, reps_max: 12, weight: null }] })
    expect(block.getByRole('listitem')).toHaveTextContent(/^Dips3 × 12$/)
  })

  it('starts the workout, and opens the week', async () => {
    const block = show(push)
    await userEvent.click(block.getByRole('button', { name: 'Change plan' }))
    expect(within(await screen.findByRole('dialog')).getAllByText(/Barbell row/).length).toBeGreaterThan(0)
    await userEvent.keyboard('{Escape}')
    await userEvent.click(block.getByRole('button', { name: /^Start/ }))
    expect(await screen.findByText('training')).toBeInTheDocument()
    // Tells a meal page that it may not open now.
    expect(document.querySelector('[data-covers-today]')).toBeInTheDocument()
  })

  it('says when it was last done, from the week that Record has loaded', () => {
    const client = new QueryClient()
    client.setQueryData([...workoutsRangeKey, '2026-05-08', '2026-05-14'], {
      '2026-05-09': [logged({ duration_minutes: 99 })],
      '2026-05-11': [logged({ id: 'w0', duration_minutes: 38 }), logged({ id: 'x', workout_name: 'Easy run' })],
      '2026-05-14': [logged({ workout_name: 'Other' })],
    })
    expect(show(push, { client }).getByText('Last time Mon, May 11: 7 sets in 38 min')).toBeInTheDocument()
  })

  // The same name alone says nothing about what was trained.
  const squats: PlanDay = {
    ...push, exercises: [{ name: 'Squat', sets: 9, reps_min: 5, reps_max: 5, weight: 100 }],
  }
  const heavier: PlanDay = { ...push, exercises: push.exercises.map((ex) => ({ ...ex, weight: 90 })) }
  it.each([
    ['another plan', { plan_id: 'plan-0' }, undefined],
    ['a line typed by hand', { plan_id: null }, undefined],
    ['a line without a plan field', { plan_id: undefined }, undefined],
    ['maybe another day of the plan with this name', {}, [squats, rest, rest, push, rest, pull, rest]],
    ['maybe a heavier day with this name', {}, [heavier, rest, rest, push, rest, pull, rest]],
  ])('says nothing about last time when that was %s', (_, change, week) => {
    const client = new QueryClient()
    client.setQueryData([...workoutsRangeKey, '2026-05-08', '2026-05-14'], { '2026-05-11': [logged(change)] })
    expect(show(push, { client, week }).queryByText(/Last time/)).not.toBeInTheDocument()
  })

  it('knows the workout when the plan has it twice a week', () => {
    const client = new QueryClient()
    client.setQueryData([...workoutsRangeKey, '2026-05-08', '2026-05-14'], {
      '2026-05-11': [logged()],
      '2026-05-13': [logged({ id: 'typed', plan_id: null, sets: 1 })],
    })
    const twice = [{ ...push }, rest, rest, push, rest, pull, rest]
    expect(show(push, { client, week: twice }).getByText('Last time Mon, May 11: 7 sets in 41 min')).toBeInTheDocument()
  })

  it('shows the result once it is done, and what is next', () => {
    const block = show(push, { logs: [logged()] })
    expect(block.getByText('7 sets in 41 min')).toBeInTheDocument()
    expect(block.getByText('Next: Pull, Saturday')).toBeInTheDocument()
    expect(block.getByText('Barbell row')).toBeInTheDocument()
    expect(block.queryByText('Bench press')).not.toBeInTheDocument()
    expect(block.queryByRole('button', { name: /again|start/i })).not.toBeInTheDocument()
  })

  it('offers to correct the finished workout, and never to train it a second time', async () => {
    vi.mocked(getWorkoutToEdit).mockResolvedValue({
      revision: 7,
      sets: [{ exercise_name: 'Bench press', weight_kg: 70, reps: 8 }],
    })
    const block = show(push, { logs: [logged()] })
    await userEvent.click(block.getByRole('button', { name: /edit workout/i }))
    const sheet = await screen.findByRole('dialog', { name: 'Edit Push' })
    expect(await within(sheet).findByRole('spinbutton', { name: 'Bench press, set 1, reps' })).toHaveValue(8)
    expect(getWorkoutToEdit).toHaveBeenCalledWith('w1')
    expect(screen.queryByText('training')).not.toBeInTheDocument()
  })

  it.each([
    ['tomorrow', [rest, pull, rest, rest, pull, rest, rest]],
    ['Monday', [pull, rest, rest, rest, rest, rest, rest]],
  ])('says on a rest day what comes next and when: %s', (when, week) => {
    const block = show(rest, { week })
    expect(block.getByRole('heading', { name: 'Rest day' })).toBeInTheDocument()
    expect(block.getByText(`Next: Pull, ${when}`)).toBeInTheDocument()
    expect(block.getByText('Barbell row')).toBeInTheDocument()
    expect(block.queryByRole('button', { name: /start/i })).not.toBeInTheDocument()
  })

  it('names the same weekday next week when a plan has one workout', () => {
    const block = show(push, { week: [rest, rest, rest, push, rest, rest, rest], logs: [logged()] })
    expect(block.getByText('Next: Push, next Thursday')).toBeInTheDocument()
  })

  it('has a week without workouts say so', () => {
    expect(show(rest, { week: [] }).getByText('No workouts in this plan')).toBeInTheDocument()
  })

  it.each([1, 4, 8, 12])('names every exercise and says how many there are: %s', (n) => {
    const exercises = Array.from({ length: n }, (_, i) => ({ ...push.exercises[0]!, name: `Exercise ${i + 1}` }))
    const block = show({ ...push, exercises })
    expect(block.getByText(new RegExp(`^${n} exercise`))).toBeInTheDocument()
    for (const { name } of exercises) expect(block.getByText(name)).toBeInTheDocument()
  })

  it('has today with sets, reps and weights in the week, one tap away', async () => {
    const block = show(push)
    await userEvent.click(block.getByRole('button', { name: 'Change plan' }))
    const today = (await screen.findByRole('button', { name: 'Edit Push' })).closest('li')!
    const [bench, dips] = within(today).getAllByRole('listitem')
    expect(bench).toHaveTextContent('Bench press4 × 6–8 · 70 kg')
    expect(dips).toHaveTextContent('Dips3 × 10')
  })
})
