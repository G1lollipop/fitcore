/**
 * What a server action call becomes when it brought back no usable answer. Not
 * the same as a refusal: the server may still have done what was asked.
 */
export interface Unanswered {
  success: false
  /** A key of the dictionary's `errors`, so `tError` words it. */
  error: 'NO_ANSWER' | 'UNEXPECTED_ANSWER'
  unanswered: true
}

/**
 * Wait for a server action without ever throwing. A rejected action would
 * otherwise leave its form locked or, inside a transition, replace the page
 * with the error page.
 */
export async function settle<T>(request: Promise<T>): Promise<T | Unanswered> {
  try {
    return await request
  } catch (err) {
    console.error('[settle] No usable answer from the server:', err)
    // `fetch` rejects with a TypeError when the connection fails. Anything else
    // is an answer that is not an action's, such as the sign-in page's.
    const error = err instanceof TypeError ? 'NO_ANSWER' : 'UNEXPECTED_ANSWER'
    return { success: false, error, unanswered: true }
  }
}

export function isUnanswered(result: unknown): result is Unanswered {
  return typeof result === 'object' && result !== null && 'unanswered' in result
}
