/** What a finished workout comes to, for the message that says it is saved. */
export interface WorkoutSummary {
  /** Sets logged, and planned sets that were not. */
  done: number
  left: number
  /** `null`: the server did not say. */
  minutes: number | null
  /** Exercises with a set better than any before. */
  best: string[]
}
