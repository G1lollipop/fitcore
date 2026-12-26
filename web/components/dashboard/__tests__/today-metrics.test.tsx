import { render, screen } from '@testing-library/react'
import { MotionGlobalConfig } from 'framer-motion'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { TodayMetrics } from '../today-metrics'

beforeAll(() => {
  MotionGlobalConfig.skipAnimations = true
})
afterAll(() => {
  MotionGlobalConfig.skipAnimations = false
})

describe('TodayMetrics macro goal presentation', () => {
  it('names no goal when there is none, or one of 0, as on Today and in Trends', () => {
    const { rerender } = render(<TodayMetrics protein={42} carbs={80} fat={15} />)
    expect(screen.getAllByText('g')).toHaveLength(3)

    rerender(
      <TodayMetrics
        protein={42}
        proteinGoal={0}
        carbs={80}
        carbsGoal={0}
        fat={15}
        fatGoal={0}
      />
    )
    expect(screen.getAllByText('g')).toHaveLength(3)
    expect(screen.queryByText('/0g')).not.toBeInTheDocument()
  })

  it('renders configured macro goals directly', () => {
    render(
      <TodayMetrics
        protein={90}
        proteinGoal={180}
        carbs={120}
        carbsGoal={250}
        fat={40}
        fatGoal={70}
      />
    )
    expect(screen.getByText('/180g')).toBeInTheDocument()
    expect(screen.getByText('/250g')).toBeInTheDocument()
    expect(screen.getByText('/70g')).toBeInTheDocument()
  })

  it('never draws a macro above its goal as a failure', () => {
    const { container } = render(
      <TodayMetrics protein={161} proteinGoal={160} carbs={300} carbsGoal={200} fat={90} fatGoal={70} />
    )
    expect(container.innerHTML).not.toContain('destructive')
  })
})
