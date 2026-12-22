/**
 * The sentence at the top of Today. Fixed rules, no model call: the same day
 * always reads the same way, and it costs nothing to show.
 */

export interface DayHeadlineInput {
  /** Meals and workouts logged today. */
  entryCount: number
  calories: number
  /** 0 means it is not known. */
  calorieGoal: number
  protein: number
  /** 0 or missing means the user has no protein target. */
  proteinGoal: number
  /** Minutes past midnight in the app time zone. */
  nowMinutes: number
}

/** Eating is assumed to be spread evenly over these hours. */
const EATING_START = 7 * 60
const EATING_END = 21 * 60
/**
 * Share of the daily goal the user may be off the even spread and still be "on pace".
 * About one dinner: before it, a normal day is that far behind.
 */
const PACE_TOLERANCE = 0.3
/** From this share of the goal on, the day's calories count as used up. */
const NEARLY_FULL = 0.95

const n = (value: number) => Math.round(value).toLocaleString('en-US')

export function dayHeadline(input: DayHeadlineInput): string {
  const { entryCount, calories, calorieGoal, protein, proteinGoal, nowMinutes } = input

  if (entryCount === 0) {
    if (nowMinutes < 11 * 60) return 'Nothing logged yet. Start with breakfast.'
    if (nowMinutes < 16 * 60) return 'Nothing logged yet. Start with lunch.'
    return 'Nothing logged yet. Add what you remember.'
  }

  const proteinLeft = Math.round(proteinGoal - protein)
  const proteinPart =
    proteinGoal <= 0 ? null : proteinLeft > 0 ? `${n(proteinLeft)} g of protein to go.` : 'Protein is covered.'

  if (calorieGoal <= 0) return join(`${n(calories)} calories so far.`, proteinPart)

  const left = Math.round(calorieGoal - calories)
  if (left < 0) return join(`${n(-left)} calories over today.`, proteinPart)

  const share = calories / calorieGoal
  if (share >= NEARLY_FULL) return join('Calories are about full.', proteinPart)

  const dayShare = Math.min(1, Math.max(0, (nowMinutes - EATING_START) / (EATING_END - EATING_START)))
  const pace =
    share > dayShare + PACE_TOLERANCE
      ? 'Ahead of pace.'
      : share < dayShare - PACE_TOLERANCE
        ? 'Plenty of room left.'
        : 'On pace.'

  // With protein still open, it is the more useful number; the chart shows calories.
  return join(pace, proteinPart && proteinLeft > 0 ? proteinPart : `${n(left)} calories left.`)
}

/** The same sentence for a day that is over: what it came to, not what is left. */
export function pastDayHeadline(
  input: Omit<DayHeadlineInput, 'entryCount' | 'nowMinutes'> & { meals: number; workouts: number }
): string {
  const { meals, workouts, calories, calorieGoal, protein, proteinGoal } = input
  if (meals === 0) return workouts > 0 ? 'Trained, but no meals logged.' : 'Nothing logged this day.'

  const short = Math.round(proteinGoal - protein)
  const proteinPart =
    proteinGoal <= 0 ? null : short > 0 ? `${n(short)} g short on protein.` : 'Protein goal met.'
  if (calorieGoal <= 0) return join(`${n(calories)} calories.`, proteinPart)

  const left = Math.round(calorieGoal - calories)
  const first =
    left < 0
      ? `${n(-left)} calories over goal.`
      : calories >= calorieGoal * NEARLY_FULL
        ? 'Calories on goal.'
        : `${n(left)} calories under goal.`
  return join(first, proteinPart)
}

function join(first: string, second: string | null): string {
  return second ? `${first} ${second}` : first
}
