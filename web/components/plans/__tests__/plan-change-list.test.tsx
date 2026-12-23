import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { UnitsProvider } from '@/components/units/units-context'
import type { DayChanges } from '@/lib/plans/plan-changes'
import type { GymUnit } from '@/lib/units'
import { PlanChangeList } from '../plan-change-list'

const squat = { name: 'Squat', sets: 3, reps_min: 5, reps_max: 5, weight: 60 }
const changes: DayChanges = {
  wasCalled: null,
  nowRest: false,
  reordered: false,
  changes: [
    { kind: 'added', exercise: { ...squat, name: 'Row', weight: 20 } },
    { kind: 'changed', before: squat, after: { ...squat, sets: 4 } },
  ],
}

it.each<[GymUnit, string, string]>([
  ['kg', '3 × 5 · 20 kg', '3 × 5 · 60 kg → 4 × 5 · 60 kg'],
  ['lb', '3 × 5 · 45 lb', '3 × 5 · 130 lb → 4 × 5 · 130 lb'],
])('lists the weights of an adjustment in %s', (gym, added, changed) => {
  render(
    <UnitsProvider choice={{ body: 'metric', gym }}>
      <PlanChangeList day="Monday" changes={changes} />
    </UnitsProvider>
  )
  expect(screen.getByRole('list')).toHaveTextContent(added)
  expect(screen.getByRole('list')).toHaveTextContent(changed)
})
