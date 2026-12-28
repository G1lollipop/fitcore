/** Size limits of a coach turn, shared by the chat route and the coach window. */

/** Longest question the coach accepts, in characters. */
export const COACH_MESSAGE_MAX_LENGTH = 2000

/**
 * Most research one answer may be given over all its searches: characters and
 * passages. The passages in production average about 2,700 characters and are at
 * most 3,500 (4,064 passages, December 2026), so about eight fit, and mostly the
 * characters are the limit. Answers were a little better than with half the text,
 * and not later ("Round 3" in docs/rag-improvement.md).
 */
export const RESEARCH_MAX_CHARS = 24_000
export const RESEARCH_MAX_PASSAGES = 12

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
 * One search of the knowledge base: one short request to the embedding model,
 * usually about 0.3 s, and a few milliseconds in the app. Something is wrong when
 * it takes this long, so the coach answers without research instead.
 */
export const RESEARCH_WAIT_MS = 8_000
/** Reading earlier training, when the model asks for it. An indexed read of the user's own rows. */
export const HISTORY_WAIT_MS = 4_000
/** The reads about the user before the first request; one that is later counts as failed. */
export const CONTEXT_WAIT_MS = 5_000
/**
 * Longest answer of a personal tool, in characters. The lists in it have their own
 * limits, so only long names on every line come near it.
 */
export const TOOL_RESULT_MAX_CHARS = 12_000
/** Tool calls run in one round; the model rarely asks for more than two. */
export const MAX_TOOL_CALLS = 5
/** The most workouts that read brings back (the API's own limit per request). */
export const HISTORY_MAX_WORKOUTS = 1000
/**
 * The page gives up when nothing has arrived for this long, not even progress.
 * Longer than the server's own limit, so it only ends a dead connection.
 */
export const COACH_SILENCE_MS = COACH_FIRST_WORD_MS + 5_000
