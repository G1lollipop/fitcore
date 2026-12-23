/**
 * How a day is going, in words, for Today and Record. Fixed rules, no model call:
 * the same day always reads the same way, and it costs nothing to show.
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

type Pace = 'over' | 'full' | 'ahead' | 'behind' | 'on'

/** Calories against the time of day. Only for a day with entries and a goal. */
function paceOf({ calories, calorieGoal, nowMinutes }: DayHeadlineInput): Pace {
  if (Math.round(calorieGoal - calories) < 0) return 'over'
  const share = calories / calorieGoal
  if (share >= NEARLY_FULL) return 'full'
  const dayShare = Math.min(1, Math.max(0, (nowMinutes - EATING_START) / (EATING_END - EATING_START)))
  if (share > dayShare + PACE_TOLERANCE) return 'ahead'
  return share < dayShare - PACE_TOLERANCE ? 'behind' : 'on'
}

/**
 * The same judgment as {@link dayHeadline} in two or three words, to stand beside the
 * date on Today. `null` where the panel's number already says it all.
 */
export function dayVerdict(input: DayHeadlineInput): string | null {
  if (input.calories <= 0 || input.calorieGoal <= 0) return null
  return { over: null, full: 'About full', ahead: 'Ahead of pace', behind: 'Plenty left', on: 'On pace' }[
    paceOf(input)
  ]
}

/** For a day without entries, by the time of day. */
export function emptyDayLine(nowMinutes: number): string {
  if (nowMinutes < 11 * 60) return 'Nothing logged yet. Start with breakfast.'
  if (nowMinutes < 16 * 60) return 'Nothing logged yet. Start with lunch.'
  return 'Nothing logged yet. Add what you remember.'
}

export function dayHeadline(input: DayHeadlineInput): string {
  const { entryCount, calories, calorieGoal, protein, proteinGoal, nowMinutes } = input

  if (entryCount === 0) return emptyDayLine(nowMinutes)

  const proteinLeft = Math.round(proteinGoal - protein)
  const proteinPart =
    proteinGoal <= 0 ? null : proteinLeft > 0 ? `${n(proteinLeft)}\u00a0g of protein to go.` : 'Protein is covered.'

  if (calorieGoal <= 0) return join(`${n(calories)} calories so far.`, proteinPart)

  const left = Math.round(calorieGoal - calories)
  const pace = paceOf(input)
  if (pace === 'over') return join(`${n(-left)} calories over today.`, proteinPart)
  if (pace === 'full') return join('Calories are about full.', proteinPart)
  const sentence = { ahead: 'Ahead of pace.', behind: 'Plenty of room left.', on: 'On pace.' }[pace]

  // With protein still open, it is the more useful number; the chart shows calories.
  return join(sentence, proteinPart && proteinLeft > 0 ? proteinPart : `${n(left)} calories left.`)
}

/** The same sentence for a day that is over: what it came to, not what is left. */
export function pastDayHeadline(
  input: Omit<DayHeadlineInput, 'entryCount' | 'nowMinutes'> & { meals: number; workouts: number }
): string {
  const { meals, workouts, calories, calorieGoal, protein, proteinGoal } = input
  if (meals === 0) return workouts > 0 ? 'Trained, but no meals logged.' : 'Nothing logged this day.'

  const short = Math.round(proteinGoal - protein)
  const proteinPart =
    proteinGoal <= 0 ? null : short > 0 ? `${n(short)}\u00a0g short on protein.` : 'Protein goal met.'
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
