/**
 * How long a finished in-app training session took, and what it burned.
 *
 * kcal = MET x body weight (kg) x hours of training, the usual way to turn a
 * MET value into calories. The weight on the bar is deliberately not part of
 * it: volume says little about energy used.
 */

/**
 * 2024 Adult Compendium of Physical Activities, code 02054: "Resistance
 * (weight) training, multiple exercises, 8-15 reps at varied resistance".
 * https://pacompendium.com/conditioning-exercise/
 */
const RESISTANCE_TRAINING_MET = 3.5

/** Used when the user's weight is missing or impossible. */
const DEFAULT_WEIGHT_KG = 70
/** The range onboarding accepts. */
const WEIGHT_RANGE_KG = { min: 20, max: 400 }

/**
 * The most training time the logged sets can account for: a generous five
 * minutes for each set with its rest, and ten to warm up and change over.
 */
const MINUTES_PER_SET = 5
const EXTRA_MINUTES = 10

/** Longer than this, the session was left open rather than trained. */
const MAX_PLAUSIBLE_MINUTES = 180
/** No more than this counts towards calories, however many sets there are. */
const MAX_CREDITED_MINUTES = 120
const MAX_CALORIES = 800

export function estimateSession({
  elapsedMinutes,
  setCount,
  weightKg,
}: {
  /** From opening the session to finishing it. */
  elapsedMinutes: number
  setCount: number
  weightKg: number | null
}): { durationMinutes: number; caloriesBurned: number } {
  const elapsed = Math.max(1, Math.round(elapsedMinutes))
  const accountedFor = setCount > 0 ? setCount * MINUTES_PER_SET + EXTRA_MINUTES : 0
  const credited = Math.min(elapsed, accountedFor, MAX_CREDITED_MINUTES)

  const weight =
    weightKg !== null && weightKg >= WEIGHT_RANGE_KG.min && weightKg <= WEIGHT_RANGE_KG.max
      ? weightKg
      : DEFAULT_WEIGHT_KG
  const calories = Math.round((RESISTANCE_TRAINING_MET * weight * credited) / 60)

  return {
    durationMinutes: elapsed > MAX_PLAUSIBLE_MINUTES ? Math.max(1, credited) : elapsed,
    caloriesBurned: Math.min(calories, MAX_CALORIES),
  }
}
