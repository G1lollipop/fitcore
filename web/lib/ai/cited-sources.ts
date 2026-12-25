import type { Citation } from "@/lib/ai/types"

/** Case, punctuation, kinds of quotation marks and accents do not matter. */
const wordsOf = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/** Padded, so that a phrase is only found at whole words. */
const phrase = (text: string) => ` ${wordsOf(text).join(" ")} `

/** A part of a title counts as its name from this many words on: fewer are also said in passing. */
const MIN_WORDS = 5
const MIN_WORDS_QUOTED = 3

const QUOTED = /"([^"\n]+)"|[“„]([^”“\n]+)[”“]|《([^》\n]+)》|\*([^*\n]+)\*/g

/** The numbers in "[2]", "[1, 3]" and "[2-4]". */
function markedNumbers(text: string): Set<number> {
  const numbers = new Set<number>()
  for (const [, inside] of text.matchAll(/[[【](\d{1,2}(?:\s*[,，–-]\s*\d{1,2})*)[\]】]/g)) {
    for (const part of inside.split(/[,，]/)) {
      const [from, to = from] = part.split(/[–-]/).map(Number)
      for (let n = from; n <= to; n++) numbers.add(n)
    }
  }
  return numbers
}

/**
 * The sources an answer really uses: those it gives a "[n]" for, and those it names by
 * their title. A model shortens titles, so the part before or after a colon is enough
 * when no other source of this turn has it too. What is unclear is not listed.
 *
 * `offered` holds one entry for each passage, in the order of the numbers the model saw.
 * With a "[n]" in the answer each source keeps its number, because the text is already shown.
 */
export function citedSources(answer: string, offered: Citation[]): Citation[] {
  if (offered.length === 0) return []
  const marked = markedNumbers(answer)
  const text = phrase(answer)
  const sentences = answer.split(/[.!?。！？\n]+/).map(phrase)
  const quotes = [...answer.matchAll(QUOTED)].map((m) => phrase(m.slice(1).find(Boolean) ?? ""))
  const titles = [...new Set(offered.map((c) => phrase(c.title)))]

  const isNamed = (title: string) => {
    const whole = phrase(title)
    const only = (part: string) => titles.every((other) => other === whole || !other.includes(part))
    const count = (part: string) => part.trim().split(" ").length
    if (count(whole) >= MIN_WORDS_QUOTED && text.includes(whole)) return true
    const parts = title.split(/[:：?—]\s*/).map(phrase)
    if (parts.some((part) => count(part) >= MIN_WORDS && text.includes(part) && only(part))) return true
    // "The position stand of the society on protein": all parts, in one sentence.
    if (parts.length > 1 && parts.every((part) => count(part) >= MIN_WORDS_QUOTED) && sentences.some((s) => parts.every((part) => s.includes(part)))) return true
    // In quotation marks a few words of the title, or a short title, are its name too.
    return quotes.some((quote) => quote === whole || (count(quote) >= MIN_WORDS_QUOTED && whole.includes(quote) && only(quote)))
  }

  const numbered = offered.some((_, i) => marked.has(i + 1))
  return offered.flatMap((citation, i) =>
    marked.has(i + 1) || isNamed(citation.title) ? [numbered ? { ...citation, number: i + 1 } : citation] : []
  )
}
