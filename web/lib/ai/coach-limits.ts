/** Size limits of a coach turn, shared by the chat route and the coach window. */

/** Longest question the coach accepts, in characters. */
export const COACH_MESSAGE_MAX_LENGTH = 2000

/**
 * Most research text one answer may be given, in characters, over all its
 * searches. Passages average about 720 characters and are at most 1,000 with the
 * RAG service's default settings, so the largest usual search (8) fits whole.
 */
export const RESEARCH_MAX_CHARS = 12_000

/**
 * Time limits of a coach turn, in milliseconds. They nest: planning, a search
 * and the answer all have to fit before the first word is due.
 */

/** From the question to the first word of the answer. After it the turn ends with a message. */
export const COACH_FIRST_WORD_MS = 30_000
/** The whole turn, also while the answer is being written. */
export const COACH_TURN_MS = 60_000
/** Choosing the tools: a short reply, so one model gets as long as in Quick Log. */
export const COACH_PLAN_ATTEMPT_MS = 8_000
export const COACH_PLAN_MS = 15_000
/** What one model gets to start its answer before the next is tried. */
export const COACH_ANSWER_ATTEMPT_MS = 10_000
/**
 * One search of the knowledge base. Its free host sleeps when idle and then
 * needs 41 to 59 s to answer (ten keep-alive runs, December 20-22, 2026), while
 * an awake one answers its health check in about half a second. Waiting longer
 * than this would delay the answer without making the search succeed.
 */
export const RESEARCH_WAIT_MS = 8_000
/** Reading earlier training, when the model asks for it. An indexed read of the user's own rows. */
export const HISTORY_WAIT_MS = 4_000
/** The most workouts that read brings back (the API's own limit per request). */
export const HISTORY_MAX_WORKOUTS = 1000
/**
 * The page gives up when nothing has arrived for this long, not even progress.
 * Longer than the server's own limit, so it only ends a dead connection.
 */
export const COACH_SILENCE_MS = COACH_FIRST_WORD_MS + 5_000
