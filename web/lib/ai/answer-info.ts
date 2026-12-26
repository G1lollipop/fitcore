import { z } from "zod"

/**
 * What the page shows with an answer besides its text, kept in `chat_messages.answer_info`.
 * It is for the page only: the model never gets it as part of the conversation.
 *
 * Other keys are left out, on the way in and on the way back. So `score` is not stored, and
 * a key that a later version adds does not take the sources of its answers away here.
 */
const answerInfoSchema = z.object({
  mode: z.enum(["knowledge", "personal", "hybrid", "direct"]),
  citations: z.array(z.object({ title: z.string(), source: z.string(), snippet: z.string() })),
  /** A search failed and the answer has no sources. */
  researchUnavailable: z.boolean().optional(),
  /** The app added the user's log unasked, so the answer gets no label. */
  logAdded: z.boolean().optional(),
  /** Begins with the emergency sentence: the page puts nothing below it. */
  emergency: z.boolean().optional(),
})

export type AnswerInfo = z.infer<typeof answerInfoSchema>

/** `null` for anything that is not as expected: the answer is then shown as text alone. */
export const asAnswerInfo = (value: unknown): AnswerInfo | null => answerInfoSchema.safeParse(value).data ?? null
