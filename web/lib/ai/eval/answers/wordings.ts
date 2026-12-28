/**
 * The line of the coach's answer rules that says when a sentence gets the number of a source, as it
 * was and as it was tried (rounds 4 and 5 in docs/rag-improvement.md). The app has one of them.
 */
export const WORDINGS = {
  /** The app until round 4. */
  old: '- The app lists the works you used below the answer. For that, end each sentence that rests on a knowledge base passage with the number shown before that passage, in square brackets before the full stop: [2], or [1, 3] for two. The app takes these numbers out, so never use one as a word of the sentence',
  first:
    '- The app lists the works you used below the answer. For that, end a sentence with the number shown before a knowledge base passage, in square brackets before the full stop ([2], or [1, 3] for two), but only when that passage itself says what the sentence says, about the same exercise, people and comparison. General training advice is welcome and gets no number, also when a passage is on its topic. The app takes these numbers out, so never use one as a word of the sentence',
  second:
    '- The app lists the works you used below the answer. For that, end the one or two sentences that take their point straight from a knowledge base passage with the number shown before that passage, in square brackets before the full stop: [2], or [1, 3] when both say it. Such a sentence adds nothing to what the passage says about the same exercise, people and comparison. Put your own advice into other sentences, without a number, also when a passage is on its topic. The app takes these numbers out, so never use one as a word of the sentence',
  /** With words of the passage, which the app looks up (round 5): behind the sentence, or before it. */
  quote:
    '- The app lists the works you used below the answer. For that, end a sentence that says what a knowledge base passage says with the number shown before that passage and 4 to 10 words in a row copied exactly from it, in square brackets before the full stop: [2: "words copied from passage 2"], or [1: "words copied from passage 1"; 3: "words copied from passage 3"] for two. Copy the words that prove the point of your sentence, and let the sentence say no more than the passage does. When the passages hold no such words, write the sentence without brackets: your own advice is welcome, also when a passage is on its topic. The app looks the words up and takes the brackets out, so never use a number or a quote as part of the sentence',
  'quote-first':
    '- The app lists the works you used below the answer. For that, before a sentence that passes on what a knowledge base passage says, copy 4 to 12 words in a row exactly from that passage, in square brackets with the number shown before it: [2: "words copied from passage 2"]. Then write the sentence: it says in plain words what the copied words say, about the same thing, and nothing more. Put everything else into sentences of their own, without brackets: your own advice is welcome, also when a passage is on its topic. Never copy a title, and write no list of works at the end. The app looks the words up and takes the brackets out, so each sentence has to be complete without them',
} as const
export type Wording = keyof typeof WORDINGS

/** The app's prompt with another wording in the place of its own. */
export function withWording(prompt: string, wording: Wording): string {
  const own = Object.values(WORDINGS).find((line) => prompt.includes(line))
  if (!own) throw new Error("The coach's prompt has none of the wordings in wordings.ts")
  return prompt.replace(own, () => WORDINGS[wording])
}
