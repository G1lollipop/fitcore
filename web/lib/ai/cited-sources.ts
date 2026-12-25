import type { Citation } from "@/lib/ai/types"

/** "[1]" or "[1, 3]". Not a Markdown link, and not a range such as "[2-4]". */
const ONE = String.raw`(?<!!)\[\d{1,2}(?:\s*,\s*\d{1,2})*\](?!\()`
const MARKER = new RegExp(ONE, "g")
/** Markers that stand together, "[1][3]" or "[1], [3]", with the space around them. */
const MARKERS = new RegExp(String.raw`([^\S\n]*)(${ONE}(?:[^\S\n]*,?[^\S\n]*${ONE})*)([^\S\n]*)`, "g")
const numbersIn = (text: string) =>
  (text.match(MARKER) ?? []).map((marker) => marker.slice(1, -1).split(",").map(Number))

/** The source numbers that stand in `text`, each once. */
export const markerNumbers = (text: string) => [...new Set(numbersIn(text).flat())]

/** `text` with only the numbers from 1 to `last`: any other points at nothing. */
export const keepMarkers = (text: string, last: number) =>
  text.replace(MARKERS, (all: string, before: string, markers: string, after: string, at: number) => {
    const numbers = numbersIn(markers)
    const known = numbers.map((ns) => ns.filter((n) => n >= 1 && n <= last)).filter((ns) => ns.length > 0)
    if (known.flat().length === numbers.flat().length) return all
    if (known.length > 0) return `${before}${known.map((ns) => `[${ns.join(", ")}]`).join("")}${after}`
    // At the start of a line, what is left must not begin with a space.
    return at === 0 || text[at - 1] === "\n" ? before : after
  })

/** For a text that is shown or sent without its list of sources. */
export const withoutMarkers = (text: string) => keepMarkers(text, 0)

/** The markers a text begins with. They belong to the sentence before it. */
export const leadingMarkers = (text: string) =>
  new RegExp(String.raw`^(?:\s*${ONE})+[^\S\n]*`).exec(text)?.[0] ?? ""

/** Case, punctuation and kinds of quotation marks do not matter. Padded, to find whole words only. */
const phrase = (text: string) =>
  ` ${(text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `

/** A single word is also said in passing. */
const MIN_TITLE_WORDS = 2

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
