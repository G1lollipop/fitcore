/** What a saved workout can hold. A plan has the same limits, because it is there to be trained. */
export const TRAINING_LIMITS = {
  exercises: 100,
  /** Characters of the name of a workout or an exercise. */
  nameLength: 200,
  /** Of one exercise. */
  sets: 200,
  reps: 10_000,
  weightKg: 2000,
} as const
