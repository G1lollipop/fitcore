/**
 * Request ids for Quick Log submissions, shared by the home bar and the ⌘K bar.
 *
 * The server saves each request id once. An attempt that failed here may still
 * have been saved (only its response was lost), so sending the same text again
 * must reuse that attempt's id, or the entry is saved twice.
 */

/** After this long, the same text is more likely another portion than a retry. */
const RETRY_WINDOW_MS = 10 * 60 * 1000

let failedAttempts: { text: string; requestId: string; failedAt: number }[] = []

/** Remember a failed attempt, so that sending the same text again counts as its retry. */
export function rememberFailedRequest(text: string, requestId: string): void {
  failedAttempts.push({ text, requestId, failedAt: Date.now() })
}

/**
 * The id to submit `text` with: the failed attempt's own id for a retry, else a
 * new one. Pass `retryOf` when the caller already knows which attempt it repeats.
 */
export function takeRequestId(text: string, retryOf?: string): string {
  const recent = failedAttempts.filter((a) => Date.now() - a.failedAt < RETRY_WINDOW_MS)
  const retried = recent.find((a) => (retryOf ? a.requestId === retryOf : a.text === text))
  failedAttempts = recent.filter((a) => a !== retried)
  return retryOf ?? retried?.requestId ?? crypto.randomUUID()
}
