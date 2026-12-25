import type { Citation } from "@/lib/ai/types"

/**
 * The model marks a sentence with the number of the work it rests on: "[1]" or "[1, 3]".
 * Also "[2-4]", but not "[8-12]", which is more likely reps. That only tells the app
 * which works an answer used. The user never sees one, because a sentence can say more
 * than its work (docs/coach-research-eval.md).
 */
const NUMBERS = String.raw`\[(?:\d{1,2}(?:\s*[,;]\s*\d{1,2})*|\d\s*[-–]\s*\d)\]`
/** Also "([1])", "**[1]**" and "[1](link)", as a whole, so that nothing is left of it. */
const ONE = String.raw`(?:\(${NUMBERS}\)|\*\*${NUMBERS}\*\*|(?<!!)${NUMBERS}(?:\([^\s()]*\))?)`
const MARKERS = new RegExp(String.raw`([^\S\n]*)${ONE}(?:[^\S\n]*[,;]?[^\S\n]*${ONE})*([^\S\n]*)`, "g")
/** Where no space belongs in front. */
const CLOSES = /^(?:[.,;:!?)\]。，；：！？）]|$|\n)/

/** The numbers of the works `text` marks, each once. */
export function markedWorks(text: string): number[] {
  const numbers = (text.match(new RegExp(NUMBERS, "g")) ?? []).flatMap((marker) => {
    const [first, last] = (marker.match(/\d+/g) ?? []).map(Number)
    if (!/[-–]/.test(marker)) return (marker.match(/\d+/g) ?? []).map(Number)
    return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i)
  })
  return [...new Set(numbers)]
}

/** `text` as the user reads it: without a marker, and without a double space where one stood. */
export const withoutMarkers = (text: string) =>
  text.replace(MARKERS, (all: string, before: string, after: string, at: number) => {
    const starts = at === 0 || text[at - 1] === "\n"
    const rest = text.slice(at + all.length)
    // What follows can still be on its way, so a space at the very end is kept.
    return starts ? before : rest && CLOSES.test(rest) ? "" : after || (rest ? before : "")
  })

/** The markers a text begins with. They belong to the sentence before it. */
export const leadingMarkers = (text: string) =>
  new RegExp(String.raw`^(?:\s*${ONE})+[^\S\n]*`).exec(text)?.[0] ?? ""

/** A text that broke off inside a marker, "[1" or "[1, ". */
export const withoutOpenMarker = (text: string) => text.replace(/\s*[(*]*\[(?:\d[\d\s,;–-]*)?$/, "")

/** Case, punctuation and kinds of quotation marks do not matter. Padded, to find whole words only. */
const phrase = (text: string) =>
  ` ${(text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `

/** A single word is also said in passing. */
const MIN_TITLE_WORDS = 2

/**
 * The works an answer used, in the order they were given to the model: those it marked
 * (`marked`, "1" is `offered[0]`) and those it names by their complete title.
 */
export function usedWorks(answer: string, marked: ReadonlySet<number>, offered: Citation[]): Citation[] {
  const text = phrase(answer)
  return offered.filter(({ title }, i) => {
    const whole = phrase(title)
    return marked.has(i + 1) || (whole.trim().split(" ").length >= MIN_TITLE_WORDS && text.includes(whole))
  })
}

const WORKS_HEADING =
  /^\s*(?:#{1,6}[^\S\n]+)?[*_]*(works? used|sources?|references?|related research)[*_]*[^\S\n]*(?::[*_]*|(?=\n|$))/i
const LIST_ITEM = /^\s*(?:[-*+•]|\d{1,2}[.)])\s/

/** Whether a list of works may begin here: "Works used:", "**Sources**" or "## References". */
export const beginsWorksList = (text: string) => WORKS_HEADING.test(text)

/**
 * Whether `text` is only such a heading and works. The app shows its own list, so this
 * one is left out. "Sources:" can also head foods, so there each line has to name a work.
 */
export function isWorksList(text: string, offered: Citation[]): boolean {
  const heading = WORKS_HEADING.exec(text)
  if (!heading) return false
  const names = (line: string) => {
    const words = phrase(withoutMarkers(line).replace(LIST_ITEM, ""))
    if (!words.trim() || leadingMarkers(line.replace(LIST_ITEM, ""))) return true
    return offered.some(({ title }) => {
      const whole = phrase(title)
      // Models also shorten a title.
      return words.includes(whole) || (words.trim().split(" ").length >= 3 && whole.includes(words))
    })
  }
  const clear = !/^source/i.test(heading[1])
  const [first, ...lines] = text.slice(heading[0].length).split("\n")
  return names(first) && lines.every((line) => names(line) || (clear && LIST_ITEM.test(line)))
}
