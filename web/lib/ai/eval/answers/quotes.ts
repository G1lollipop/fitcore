/**
 * A marker with exact words of its passage, `[2: "twice a week is enough"]`, and the check that the
 * passage holds them. The app had this only in the trials of round 5 (docs/rag-improvement.md).
 */

/** Case, punctuation and kinds of quotation marks do not matter. Padded, to find whole words only. */
const phrase = (text: string) =>
  ` ${(text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(' ')} `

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
interface ReadPassage {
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
