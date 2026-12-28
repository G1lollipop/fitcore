export interface SentencePart {
  text: string
  marked: boolean
  /** For a marked part, the index of the name it matched. */
  item?: number
}

/** Words that carry no identity, so matching on them alone would mark the wrong thing. */
const FILLER = new Set([
  'a',
  'an',
  'and',
  'the',
  'of',
  'with',
  'on',
  'in',
  'for',
  'to',
  'some',
  'my',
  'i',
  'had',
  'ate',
])

/** Lower-cased and without a plural "s", so "2 eggs" finds "egg". */
const stem = (word: string) => {
  const w = word.toLowerCase()
  return w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w
}

/**
 * Splits what the user typed into plain and marked runs, marking the words the
 * AI turned into entries. A name counts as found only when every meaningful
 * word of it is in the sentence, close together and not already claimed. If any
 * name is not found, returns `null`: a half-marked sentence would suggest the
 * rest was ignored, so the caller marks only the result rows.
 */
export function markSentence(sentence: string, names: string[]): SentencePart[] | null {
  const words = [...sentence.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({
    stem: stem(m[0]),
    start: m.index,
    end: m.index + m[0].length,
  }))
  const taken = new Array<boolean>(words.length).fill(false)
  const ranges: { start: number; end: number; item: number }[] = []

  for (const [item, name] of names.entries()) {
    const wanted = [...name.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => stem(m[0])).filter((w) => !FILLER.has(w))
    if (wanted.length === 0) return null

    const hits = findTogether(
      words.map((w) => w.stem),
      taken,
      wanted
    )
    if (!hits) return null
    const first = Math.min(...hits)
    const last = Math.max(...hits)
    for (let i = first; i <= last; i++) taken[i] = true
    ranges.push({ start: words[first].start, end: words[last].end, item })
  }

  ranges.sort((a, b) => a.start - b.start)
  const parts: SentencePart[] = []
  let at = 0
  for (const { start, end, item } of ranges) {
    if (start > at) parts.push({ text: sentence.slice(at, start), marked: false })
    parts.push({ text: sentence.slice(start, end), marked: true, item })
    at = end
  }
  if (at < sentence.length) parts.push({ text: sentence.slice(at), marked: false })
  return parts
}

/** Positions of all `wanted` words within one short window of free words. */
function findTogether(stems: string[], taken: boolean[], wanted: string[]): number[] | null {
  const window = wanted.length + 2
  for (let from = 0; from < stems.length; from++) {
    const hits: number[] = []
    for (const word of wanted) {
      let found = -1
      for (let i = from; i < Math.min(stems.length, from + window); i++) {
        if (taken[i]) break
        if (stems[i] === word && !hits.includes(i)) {
          found = i
          break
        }
      }
      if (found < 0) break
      hits.push(found)
    }
    if (hits.length === wanted.length) return hits
  }
  return null
}
