/**
 * Geometry of the Day Line, the chart on Today: time runs across, calories step
 * up at each entry, and the gap to the goal is what is left. Pure, so the chart
 * component only draws. All positions are percentages of the plot area.
 */

export interface DayLineEntry {
  id: string
  /** Minutes past midnight in the app time zone (`minutesOfDay`). */
  minutes: number
  calories: number
}

export interface DayLineStep {
  id: string
  x: number
  /** Height from the bottom after this entry. */
  y: number
}

export interface DayLineModel {
  total: number
  /** Positive while under the goal, negative once over it. */
  left: number
  steps: DayLineStep[]
  nowX: number
  nowY: number
  goalY: number
  ticks: { minutes: number; x: number }[]
}

/** The axis runs from 6 am to midnight and only stretches for something earlier. */
const DAY_START = 6 * 60
const DAY_END = 24 * 60
const TICK = 4 * 60
/** Headroom above the taller of goal and total, so neither line touches the top edge. */
const HEADROOM = 1.06

export function buildDayLine(
  entries: DayLineEntry[],
  goal: number,
  nowMinutes: number
): DayLineModel {
  const sorted = [...entries].sort((a, b) => a.minutes - b.minutes)
  const total = sorted.reduce((sum, e) => sum + e.calories, 0)
  // An entry can be a moment ahead of the clock that drew the chart.
  const now = Math.max(nowMinutes, sorted.at(-1)?.minutes ?? 0)

  const start = Math.min(DAY_START, Math.floor(Math.min(now, sorted[0]?.minutes ?? now) / 60) * 60)
  const end = DAY_END
  const x = (minutes: number) => ((minutes - start) / (end - start)) * 100

  const top = Math.max(goal, total, 1) * HEADROOM
  const y = (calories: number) => (calories / top) * 100

  let running = 0
  const steps = sorted.map((e) => {
    running += e.calories
    return { id: e.id, x: x(e.minutes), y: y(running) }
  })

  const ticks: DayLineModel['ticks'] = []
  for (let m = DAY_START - TICK; m <= end; m += TICK) {
    if (m >= start) ticks.push({ minutes: m, x: x(m) })
  }

  return {
    total,
    left: goal - total,
    steps,
    nowX: x(now),
    nowY: y(total),
    goalY: y(goal),
    ticks,
  }
}

/** `390` → `6:30 am`, `720` → `12 pm`; minutes are dropped on the hour. */
export function clockLabel(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24
  const m = minutes % 60
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'am' : 'pm'}`
}
