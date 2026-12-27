import type { UserContextPayload } from '@/lib/ai/types'

/** The invented user of the retrieval test: signed in, but nothing about them is set or logged. */
export const UNKNOWN_USER = {
  failed: [],
  now: { date: '2026-12-22', time: '17:30' },
  units: { body: 'metric', gym: null },
  goal: null,
  profile: {},
  targets: { custom: false },
  plan: null,
  today: {
    date: '2026-12-22',
    foods: 0,
    calories: 0,
    protein: 0,
    carbs: 0,
    fat: 0,
    burned: 0,
    minutes: 0,
    workouts: [],
  },
  earlierDays: [],
  logs: { dietLogs: [], workoutLogs: [] },
} as unknown as UserContextPayload
