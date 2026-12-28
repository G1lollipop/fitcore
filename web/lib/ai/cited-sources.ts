import type { Citation } from "@/lib/ai/types"

/**
 * The model marks a sentence with the number of the work it rests on and a few exact words of
 * its passage: `[2: "twice a week is enough"] Train each muscle twice a week.` `checkQuotes` looks the words up and leaves the
 * short form that all else here reads: "[2]" or "[1, 3]".
 * A range is none: "Rest [2-4] minutes" is advice. A marker only tells the app which
 * works an answer used. The user never sees one, because a sentence can say more than
 * its work (docs/coach-research-eval.md).
 */
const NUMBERS = String.raw`\[\d{1,2}(?:\s*[,;]\s*\d{1,2})*\]`
/** Also "([1])", "**[1]**" and "[1](link)", as a whole, so that nothing is left of it. */
const ONE = String.raw`(?:\(${NUMBERS}\)|\*\*${NUMBERS}\*\*|(?<!!)${NUMBERS}(?:\([^\s()]*\))?)`
const MARKERS = new RegExp(String.raw`([^\S\n]*)${ONE}(?:[^\S\n]*[,;]?[^\S\n]*${ONE})*([^\S\n]*)`, "g")
/** Where no space belongs in front. */
const CLOSES = /^(?:[.,;:!?)\]。，；：！？）]|$|\n)/

/** The numbers of the works `text` marks, each once. */
export function markedWorks(text: string): number[] {
  const markers = text.match(new RegExp(`(?<!!)${NUMBERS}`, "g")) ?? []
  return [...new Set(markers.flatMap((marker) => (marker.match(/\d+/g) ?? []).map(Number)))]
}

/** `text` as the user reads it: without a marker, and without a double space where one stood. */
export const withoutMarkers = (text: string) =>
  text.replace(MARKERS, (all: string, before: string, after: string, at: number) => {
    const starts = at === 0 || text[at - 1] === "\n"
    const rest = text.slice(at + all.length)
    // What follows can still be on its way, so a space at the very end is kept.
    return starts ? before : rest && CLOSES.test(rest) ? "" : after || (rest ? before : "")
  })

/** The markers a text begins with. They belong to what follows, or with nothing behind them to the sentence before. */
export const leadingMarkers = (text: string) =>
  new RegExp(String.raw`^(?:\s*${ONE})+[^\S\n]*`).exec(text)?.[0] ?? ""

/** A text that broke off inside a marker, "[1" or "[1, ". */
export const withoutOpenMarker = (text: string) => text.replace(/\s*[(*]*\[(?:\d[\d\s,;]*)?$/, "")

/** Case, punctuation and kinds of quotation marks do not matter. Padded, to find whole words only. */
const phrase = (text: string) =>
  ` ${(text.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ")} `

const MARK = "[\"'`“”„‘’«»]"
/** "[2]", "[1, 3]" or how `[2: "` begins, but not "[16:8]". */
const MARKER_STARTS = /(?<!!)\[\s*\d{1,2}(?:\s*[,;]\s*\d{1,2})*\s*(?=[\]:])(?!:\d)/
/** Quoted words can hold brackets and quotation marks: they end where one is followed by the other. */
const WHOLE_MARKER = new RegExp(String.raw`^\[[\s\d,;]*(?:\]|:\s*(?:${MARK}[\s\S]*?${MARK}\s*\]|(?!${MARK}|\s)[^\]]*\]))`)
/** One that has no such end goes as far as its last quotation mark, else its bracket, else its line. */
const BROKEN_MARKER =
  /^\[[\s\d,;]*:\s*(?:(?:["“„«](?:(?!\n\s*\n)[^"“”„«»\]])*["”“»](?:\s*[,;]\s*\d{0,2}\s*:?\s*(?=["“„«]|$))?)+\]?|(?:(?!\n\s*\n)[^[\]])*\]|[^\n]*)/
/** The beginning of a marker at the end of a text: "[", "[2" or "[1, ". */
const MARKER_BEGINS = /\[[\s\d,;]*$/
/** A marker that is longer than this and still open never ends. */
const MAX_MARKER = 500
/** Fewer words are in any passage on the topic. */
const MIN_QUOTED_WORDS = 3

/** A passage that the model has read, with the title of its work. */
export interface ReadPassage {
  title: string
  text: string
}

/**
 * `text` with its markers in the short form. A work stays only when a passage of it holds words that
 * the marker quotes, and not only as its title; "[0]" is a marker without any, so a number alone counts for nothing.
 * `open`: a marker at the end that is still on its way. With `last` nothing more comes.
 */
export function checkQuotes(text: string, passagesOf: (work: number) => readonly ReadPassage[], last = false) {
  const checked = (marker: string) => {
    const parts = marker.slice(1).split(new RegExp(String.raw`(?<=${MARK})\s*[,;]\s*(?=\d{1,2}\s*[:\]]|${MARK})`))
    const quotes = parts
      .map((part) => phrase(part.replace(/^[\s\d,;]*(?::|\]$)/, "")))
      .filter((words) => words.trim().split(" ").length >= MIN_QUOTED_WORDS)
    const works = parts.flatMap((part) => /^[\s\d,;]*(?=[:\]])/.exec(part)?.[0].match(/\d+/g) ?? []).map(Number)
    const says = ({ title, text }: ReadPassage) =>
      quotes.some((words) => phrase(text).includes(words) && !phrase(title).includes(words))
    const held = works.filter((n) => passagesOf(n).some(says))
    return `[${[...new Set(held)].join(", ") || 0}]`
  }
  let done = ""
  let rest = text
  for (let start; (start = MARKER_STARTS.exec(rest)); ) {
    const from = rest.slice(start.index)
    let marker = WHOLE_MARKER.exec(from)?.[0]
    if (!marker && !last && from.length <= MAX_MARKER) return { text: done + rest.slice(0, start.index), open: from }
    marker ??= BROKEN_MARKER.exec(from)?.[0] ?? start[0]
    done += rest.slice(0, start.index) + checked(marker)
    rest = from.slice(marker.length)
  }
  const open = last ? "" : (MARKER_BEGINS.exec(rest)?.[0] ?? "")
  return { text: done + rest.slice(0, rest.length - open.length), open }
}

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
  /^\s*(?:(?:[-*+•]|#{1,6})[^\S\n]+)?[*_]*((?:fitcore )?works? used|works?|sources?|references?|related research)[*_]*[^\S\n]*(?::[*_]*|(?=\n|$))/i
const LIST_ITEM = /^\s*(?:[-*+•]|\d{1,2}[.)])\s/

/** Whether a list of works may begin here: "Works used:", "- Works:", "**Sources**" or "## References". */
export const beginsWorksList = (text: string) => WORKS_HEADING.test(text)

/**
 * Whether `text` is only such a heading and works. The app shows its own list, so this
 * one is left out. "Sources:" can also head foods and "Works:" muscles, so there each line has to name a work.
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
  const clear = !/^(?:sources?|works?)$/i.test(heading[1])
  const [first, ...lines] = text.slice(heading[0].length).split("\n")
  return names(first) && lines.every((line) => names(line) || (clear && LIST_ITEM.test(line)))
}
