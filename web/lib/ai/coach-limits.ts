/** Size limits of a coach turn, shared by the chat route and the coach window. */

/** Longest question the coach accepts, in characters. */
export const COACH_MESSAGE_MAX_LENGTH = 2000

/**
 * Most research text one answer may be given, in characters, over all its
 * searches. Passages average about 720 characters and are at most 1,000 with the
 * RAG service's default settings, so the largest usual search (8) fits whole.
 */
export const RESEARCH_MAX_CHARS = 12_000
