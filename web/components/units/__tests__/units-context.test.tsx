import { renderToString } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { TodayWorkoutInfo } from '@/app/actions/types'
import { TodayPlanCard } from '@/components/dashboard/today-plan-card'
import type { UnitChoice } from '@/lib/units'
import { UnitsProvider } from '../units-context'

const info: NonNullable<TodayWorkoutInfo> = {
  plan: { id: 'p', name: 'Plan' },
  todayDay: { id: 'd', name: 'Legs', isRestDay: false },
  exercises: [{ id: 'e', text: 'Squat', exerciseName: 'Squat', sets: 3, repsMin: 5, weight: 60 }],
}

it.each<[string, UnitChoice | undefined, string]>([
  ['metric for someone who never chose', undefined, '60 kg'],
  ['lb with the body', { body: 'imperial', gym: null }, '130 lb'],
  ['kg chosen for the gym', { body: 'imperial', gym: 'kg' }, '60 kg'],
])('is in the HTML the server sends: %s', (_who, choice, weight) => {
  const html = renderToString(
    <UnitsProvider choice={choice}>
      <TodayPlanCard info={info} />
    </UnitsProvider>
  )
  expect(html).toContain(weight)
})
