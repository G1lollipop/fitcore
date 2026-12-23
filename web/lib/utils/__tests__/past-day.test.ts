import { describe, expect, it } from 'vitest'
import { pastDayHint } from '../past-day'

describe('pastDayHint', () => {
  it.each([
    ['last night I had 2 slices of pepperoni pizza', '19:00'],
    ['Pizza LAST  NIGHT', '19:00'],
    ['ran 5k yesterday', '12:00'],
    ['yesterday 2 eggs and toast', '12:00'],
    ['oatmeal for breakfast yesterday', '08:00'],
    ['yesterday morning: 30 min run', '08:00'],
    ['yesterday evening bench press 3x8', '19:00'],
    ['salmon for dinner yesterday', '19:00'],
    ['yesterday: eggs for breakfast, steak for dinner', '12:00'],
    ["last night's dinner was tacos", '19:00'],
    ['yesterday’s workout: 5k run', '12:00'],
    ['my run from yesterday, 5k', '12:00'],
    ['forgot to log yesterday: 2 eggs', '12:00'],
    ["didn't log yesterday's lunch, a burrito", '12:00'],
    // It could be about today, so it is only offered.
    ['leftover pizza last night', '19:00'],
    ['cooked pasta last night', '19:00'],
    ['what I cooked last night: pasta', '19:00'],
    ['chicken I grilled last night, ate it yesterday', '12:00'],
  ])('offers the day before for "%s"', (sentence, time) => {
    expect(pastDayHint(sentence)).toEqual({ mixed: false, time })
  })

  it.each([
    'pizza last night, eggs this morning',
    'ran 5k yesterday and 3k today',
    'just had a coffee, and pizza last night',
    'eggs for breakfast and pizza last night',
  ])('leaves the choice to the user for "%s"', (sentence) => {
    expect(pastDayHint(sentence)).toMatchObject({ mixed: true })
  })

  it.each([
    '2 eggs and toast',
    'leftovers from yesterday',
    'leftover pizza from last night for lunch today',
    "yesterday's curry",
    "last night's pizza for breakfast",
    "last night's dinner for lunch",
    "leftovers from last night's dinner",
    "finished yesterday's dinner",
    'chili I made yesterday',
    'the chicken we grilled last night with rice',
    'soup cooked yesterday',
    "a slice of Yesterday's Bread",
    'a Yesterday smoothie',
    'burger at Last Night Diner',
    'a "Yesterday" IPA',
    'same breakfast as yesterday',
    'big lunch, nothing since last night',
    'skipped dinner last night, had 3 eggs',
    'slept badly last night, 2 coffees',
    // Two days back, where "yesterday" would be wrong.
    'pizza the day before yesterday',
  ])('offers nothing for "%s"', (sentence) => {
    expect(pastDayHint(sentence)).toBeNull()
  })
})
