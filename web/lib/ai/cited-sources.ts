import type { Citation } from "@/lib/ai/types"

/** "[1]" or "[1, 3]", with the space before it. Not a Markdown link, and not a range such as "[2-4]". */
const MARKER = /([^\S\n]*)(?<!!)\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\](?!\()/g
const numbersIn = (inside: string) => inside.split(",").map(Number)

/** The source numbers that stand in `text`, each once. */
export const markerNumbers = (text: string) =>
  [...new Set([...text.matchAll(MARKER)].flatMap((m) => numbersIn(m[2])))]

/** `text` with only the numbers from 1 to `last`: any other points at nothing. */
export const keepMarkers = (text: string, last: number) =>
  text.replace(MARKER, (marker, space: string, inside: string) => {
    const numbers = numbersIn(inside)
    const known = numbers.filter((n) => n >= 1 && n <= last)
    if (known.length === numbers.length) return marker
    return known.length > 0 ? `${space}[${known.join(", ")}]` : ""
  })

/** For a text that is shown or sent without its list of sources. */
export const withoutMarkers = (text: string) => keepMarkers(text, 0)

/** The markers a text begins with. They belong to the sentence before it. */
export const leadingMarkers = (text: string) =>
  /^(?:\s*\[\d{1,2}(?:\s*,\s*\d{1,2})*\](?!\())+\s*/.exec(text)?.[0] ?? ""

/** Case, punctuation and kinds of quotation marks do not matter. Padded, to find whole words only. */
const phrase = (text: string) =>
  ` ${(text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `

/** Shorter titles are also said in passing. */
const MIN_TITLE_WORDS = 3

/**
 * The works an answer uses, in the order of their numbers (`offered[0]` is "[1]"): exactly
 * those whose number stands in it. A model that writes no number can still name a work by
 * its complete title; such a work is listed without a number.
 */
export function citedSources(answer: string, offered: Citation[]): Citation[] {
  const marked = new Set(markerNumbers(answer))
  const numbered = offered.flatMap((work, i) => (marked.has(i + 1) ? [{ ...work, number: i + 1 }] : []))
  if (numbered.length > 0) return numbered
  const text = phrase(answer)
  return offered.filter(({ title }) => {
    const whole = phrase(title)
    return whole.trim().split(" ").length >= MIN_TITLE_WORDS && text.includes(whole)
  })
}
