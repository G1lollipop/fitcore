import { COACH_FIRST_WORD_MS, COACH_TURN_MS } from "@/lib/ai/coach-limits"

/** The turn as a whole ran out of time, whichever step it was in. */
export class CoachTurnTimeoutError extends Error {
  constructor(limitMs: number) {
    super(`The coach turn did not finish within ${limitMs / 1000}s`)
    this.name = "CoachTurnTimeoutError"
  }
}

/** The user pressed Stop, closed the page or lost the connection. */
export class CoachTurnStoppedError extends Error {
  constructor() {
    super("The user is no longer waiting for this answer")
    this.name = "CoachTurnStoppedError"
  }
}

/**
 * One clock for a whole coach turn. `signal` is aborted when the user stops it,
 * when the first word is late, or when the turn takes too long in all; its reason
 * says which. `run` ends then too, also when the work itself never looks at the
 * signal (a database read, for instance).
 */
export function startCoachTurn(clientSignal: AbortSignal) {
  const controller = new AbortController()
  const startedAt = Date.now()
  const outOfTime = (ms: number) =>
    setTimeout(() => controller.abort(new CoachTurnTimeoutError(ms)), ms)
  const firstWordTimer = outOfTime(COACH_FIRST_WORD_MS)
  const turnTimer = outOfTime(COACH_TURN_MS)

  const stop = () => controller.abort(new CoachTurnStoppedError())
  if (clientSignal.aborted) stop()
  clientSignal.addEventListener("abort", stop, { once: true })

  return {
    signal: controller.signal,
    firstWordBy: startedAt + COACH_FIRST_WORD_MS,
    stop,
    /** Text is showing: only the limit of the whole turn still counts. */
    firstWord: () => clearTimeout(firstWordTimer),
    /** The outcome is known: nothing may cut the turn off any more. */
    end: () => {
      clearTimeout(firstWordTimer)
      clearTimeout(turnTimer)
      clientSignal.removeEventListener("abort", stop)
    },
    run: <T>(work: Promise<T>): Promise<T> => {
      const { signal } = controller
      return new Promise<T>((resolve, reject) => {
        const giveUp = () => reject(signal.reason)
        if (signal.aborted) giveUp()
        signal.addEventListener("abort", giveUp, { once: true })
        work.then(resolve, reject).finally(() => signal.removeEventListener("abort", giveUp))
      })
    },
  }
}
