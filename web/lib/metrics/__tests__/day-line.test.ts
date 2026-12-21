import { describe, expect, it } from 'vitest'
import { buildDayLine, clockLabel } from '../day-line'

const at = (hour: number, calories: number, id = String(hour)) => ({ id, minutes: hour * 60, calories })

describe('buildDayLine', () => {
  it('steps up at each entry, in time order, and reports what is left', () => {
    const line = buildDayLine([at(12, 600), at(8, 400)], 2000, 14 * 60)
    expect(line.steps.map((s) => s.id)).toEqual(['8', '12'])
    expect(line.steps[1].y).toBeGreaterThan(line.steps[0].y)
    expect(line.total).toBe(1000)
    expect(line.left).toBe(1000)
    expect(line.nowY).toBe(line.steps[1].y)
    expect(line.goalY).toBeCloseTo(line.nowY * 2)
  })

  it('is flat at zero on an empty day', () => {
    const line = buildDayLine([], 2000, 9 * 60)
    expect(line.steps).toEqual([])
    expect(line.nowY).toBe(0)
    expect(line.left).toBe(2000)
  })

  it('keeps both the goal and the total inside the plot when over goal', () => {
    const line = buildDayLine([at(12, 2600)], 2000, 14 * 60)
    expect(line.left).toBe(-600)
    expect(line.goalY).toBeLessThan(line.nowY)
    expect(line.nowY).toBeLessThan(100)
  })

  it('stretches the axis for entries outside waking hours and stays within 0-100', () => {
    const line = buildDayLine([at(2, 300), at(23.5, 200)], 2000, 23.75 * 60)
    for (const x of [...line.steps.map((s) => s.x), line.nowX, ...line.ticks.map((t) => t.x)]) {
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x).toBeLessThanOrEqual(100)
    }
  })

  it('never puts "now" before the latest entry', () => {
    const line = buildDayLine([at(15, 300)], 2000, 14 * 60 + 58)
    expect(line.nowX).toBe(line.steps[0].x)
  })

  it('handles a missing goal without dividing by zero', () => {
    expect(buildDayLine([], 0, 9 * 60).goalY).toBe(0)
  })
})

describe('clockLabel', () => {
  it.each([
    [0, '12 am'],
    [390, '6:30 am'],
    [720, '12 pm'],
    [1325, '10:05 pm'],
  ])('%i → %s', (minutes, label) => expect(clockLabel(minutes)).toBe(label))
})
