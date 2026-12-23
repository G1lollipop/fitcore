import { describe, expect, it } from 'vitest'
import { pastDayHeadline, dayHeadline, dayVerdict } from '../day-headline'

const base = {
  entryCount: 3,
  calories: 1280,
  calorieGoal: 2680,
  protein: 104,
  proteinGoal: 168,
  nowMinutes: 15 * 60,
}

describe('dayHeadline', () => {
  it.each([
    [8, 'Nothing logged yet. Start with breakfast.'],
    [13, 'Nothing logged yet. Start with lunch.'],
    [20, 'Nothing logged yet. Add what you remember.'],
  ])('empty day at %i:00', (hour, text) =>
    expect(dayHeadline({ ...base, entryCount: 0, calories: 0, protein: 0, nowMinutes: hour * 60 })).toBe(text)
  )

  it('compares calories with the time of day', () => {
    expect(dayHeadline(base)).toBe('On pace. 64\u00a0g of protein to go.')
    expect(dayHeadline({ ...base, nowMinutes: 8 * 60 })).toBe('Ahead of pace. 64\u00a0g of protein to go.')
    expect(dayHeadline({ ...base, nowMinutes: 20 * 60 })).toBe('Plenty of room left. 64\u00a0g of protein to go.')
  })

  it('switches to calories once protein is covered or has no target', () => {
    expect(dayHeadline({ ...base, protein: 170 })).toBe('On pace. 1,400 calories left.')
    expect(dayHeadline({ ...base, proteinGoal: 0 })).toBe('On pace. 1,400 calories left.')
  })

  it('states a full or exceeded day plainly', () => {
    expect(dayHeadline({ ...base, calories: 2600 })).toBe('Calories are about full. 64\u00a0g of protein to go.')
    expect(dayHeadline({ ...base, calories: 2860, protein: 170 })).toBe(
      '180 calories over today. Protein is covered.'
    )
    expect(dayHeadline({ ...base, calories: 2860, proteinGoal: 0 })).toBe('180 calories over today.')
  })
})

describe('dayVerdict', () => {
  it.each([
    [{}, 'On pace'],
    [{ nowMinutes: 8 * 60 }, 'Ahead of pace'],
    [{ nowMinutes: 20 * 60 }, 'Plenty left'],
    [{ calories: 2600 }, 'About full'],
    // The number in the panel already says these.
    [{ calories: 2860 }, null],
    [{ calories: 0 }, null],
    [{ calorieGoal: 0 }, null],
  ])('%o reads %s', (change, text) => expect(dayVerdict({ ...base, ...change })).toBe(text))
})

describe('pastDayHeadline', () => {
  const day = { meals: 3, workouts: 0, calories: 2000, calorieGoal: 2500, protein: 120, proteinGoal: 150 }
  it.each([
    [{}, '500 calories under goal. 30\u00a0g short on protein.'],
    [{ calories: 2450, protein: 150 }, 'Calories on goal. Protein goal met.'],
    [{ calories: 2740 }, '240 calories over goal. 30\u00a0g short on protein.'],
    [{ proteinGoal: 0 }, '500 calories under goal.'],
    [{ meals: 0, calories: 0 }, 'Nothing logged this day.'],
    [{ meals: 0, calories: 0, workouts: 1 }, 'Trained, but no meals logged.'],
  ])('%o', (patch, text) => {
    expect(pastDayHeadline({ ...day, ...patch })).toBe(text)
  })
})
