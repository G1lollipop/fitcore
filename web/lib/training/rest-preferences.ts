import { withStorage } from './session-state'

export const DEFAULT_REST_SECONDS = 90
export const REST_STEP = 15
const MAX_REST_SECONDS = 10 * 60

/** How this device rests: per exercise (by `exerciseKey`), and with or without sound. */
export interface RestPreferences {
  seconds: Record<string, number>
  muted: boolean
}

/** A rest that is running, or over and not yet acted on. */
export interface RunningRest {
  /** The exercise (`exerciseKey`) whose set started it. */
  exercise: string
  /** The full length, which is what gets remembered. */
  seconds: number
  /** Counted to a point in time, so a sleeping phone does not stretch it. */
  endsAt: number
}

const preferencesKey = (userId: string) => `fitcore-rest-preferences:${userId}`
const runningKey = (sessionId: string) => `fitcore-rest-running:${sessionId}`

const isRest = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= REST_STEP &&
  value <= MAX_REST_SECONDS

/** A length the preferences accept. */
export const clampRest = (seconds: number) =>
  Math.min(MAX_REST_SECONDS, Math.max(REST_STEP, seconds))

function parse(raw: string | null): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(raw ?? '{}')
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** Whatever part of the stored preferences makes sense; the defaults for the rest. */
export function loadRestPreferences(userId: string): RestPreferences {
  const stored = parse(withStorage(null, (storage) => storage.getItem(preferencesKey(userId))))
  const seconds = stored.seconds && typeof stored.seconds === 'object' ? stored.seconds : {}
  return {
    seconds: Object.fromEntries(Object.entries(seconds).filter(([, value]) => isRest(value))),
    muted: stored.muted === true,
  }
}

export function saveRestPreferences(userId: string, preferences: RestPreferences): void {
  withStorage(undefined, (storage) =>
    storage.setItem(preferencesKey(userId), JSON.stringify(preferences))
  )
}

export const restSeconds = (preferences: RestPreferences, exercise: string) =>
  Object.hasOwn(preferences.seconds, exercise)
    ? preferences.seconds[exercise]!
    : DEFAULT_REST_SECONDS

/** Keep a rest across Minimize; `null` forgets it. */
export function saveRunningRest(sessionId: string, rest: RunningRest | null): void {
  withStorage(undefined, (storage) =>
    rest
      ? storage.setItem(runningKey(sessionId), JSON.stringify(rest))
      : storage.removeItem(runningKey(sessionId))
  )
}

/** The rest this session was minimized with, unless it has ended since. */
export function loadRunningRest(sessionId: string, now = Date.now()): RunningRest | null {
  const { exercise, seconds, endsAt } = parse(
    withStorage(null, (storage) => storage.getItem(runningKey(sessionId)))
  )
  if (typeof exercise !== 'string' || !isRest(seconds) || typeof endsAt !== 'number') return null
  const left = endsAt - now
  // More time left than any rest has: the phone's clock was changed.
  return left > 0 && left <= 2 * MAX_REST_SECONDS * 1000 ? { exercise, seconds, endsAt } : null
}
