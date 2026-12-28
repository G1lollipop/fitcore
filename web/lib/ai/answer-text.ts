import { isWhole, splitSentences } from "@/lib/ai/coach-guard"
import { checkSentence, type GuardContext, type GuardRule } from "@/lib/ai/coach-safety-guard"
import {
  beginsWorksList,
  checkQuotes,
  isWorksList,
  leadingMarkers,
  markedWorks,
  withoutMarkers,
  withoutOpenMarker,
  type ReadPassage,
} from "@/lib/ai/cited-sources"
import type { Citation } from "@/lib/ai/types"
import { hasVisibleText } from "@/lib/ai/visible-text"

/** The sign that ends a sentence in any script, with what can follow it: closing marks, Markdown and emoji. */
const SENTENCE_END = /\p{Sentence_Terminal}[\p{Pe}\p{Pf}"'*_`\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}\s]*$/u

/**
 * Whether a reply that ended without a finish reason is whole all the same. The
 * text is asked only then: many languages and short answers end without a sign.
 */
export const endsWhole = (text: string) => SENTENCE_END.test(text)

/** Whether `text` uses such signs at all. Without them its end says nothing. */
export const hasSentenceEnds = (text: string) => /[。！？]|\p{Sentence_Terminal}(?:\s|$)/u.test(text)

/**
 * The answer on its way to the user. It shows whole sentences only, each checked
 * before it is shown, because a word that is on the screen cannot be taken back.
 */
export function createAnswerText({
  context,
  works = [],
  passagesOf = () => [],
  onText,
  onToken,
}: {
  context: GuardContext
  /** The works given to the model so far. A list of them at the end is left out. */
  works?: Citation[]
  /** The passages of a work, by its number, that the model has read: a marker has to quote one. */
  passagesOf?: (work: number) => readonly ReadPassage[]
  /** The first visible text has arrived, though its sentence may still be held back. */
  onText?: () => void
  onToken: (text: string) => void
}) {
  let started = false
  let shown = ""
  let held = ""
  /** A marker that has begun. Its quoted words can hold the end of a sentence. */
  let marker = ""
  /** What may be a list of works at the end, held back until that is clear. */
  let list = ""
  let leftOut = ""
  const marked = new Set<number>()
  const replaced = new Set<GuardRule>()
  let lastReplaced = false

  const start = () => {
    if (!started) onText?.()
    started = true
  }

  const show = (text: string) => {
    if (!text) return
    start()
    shown += text
    onToken(text)
  }

  const release = (parts: string[]) => {
    let out = ""
    for (const whole of parts) {
      // "[1] Take 3 g. Then rest.": the marker belongs to the sentence behind it, or with
      // nothing there to the one before. A sentence that was replaced used no work.
      const lead = leadingMarkers(whole)
      const part = withoutMarkers(whole.slice(lead.length))
      if (!part.trim() && !lastReplaced) markedWorks(lead).forEach((n) => marked.add(n))
      if (!part) continue
      const finding = checkSentence(part, context)
      lastReplaced = finding !== null
      if (!finding) {
        if (part.trim()) markedWorks(whole).forEach((n) => marked.add(n))
        out += part
        continue
      }
      const { rule, reply } = finding
      // The same correction once is enough; what it replaces is left out every time.
      // Bold that began or ends in this sentence still has its other half elsewhere.
      const half = (part.split("**").length - 1) % 2 === 1
      const opens = half && /^\s*\*\*/.test(part)
      const again = replaced.has(rule)
      const space = /\s+$/.exec(part)?.[0] ?? ""
      out += (opens ? "**" : "") + (again ? "" : reply) + (half && !opens ? "**" : "")
      if (!again || space.includes("\n")) out += space
      if (!again) console.warn(`[coach] a sentence was replaced (${rule})`)
      replaced.add(rule)
    }
    show(out)
  }

  /** Shows `parts`, but holds back a list of works for as long as it can be the end. */
  const pass = (parts: string[]) => {
    const ready: string[] = []
    for (const part of parts) {
      if (list || (hasVisibleText(shown + ready.join("")) && beginsWorksList(part.slice(leadingMarkers(part).length)))) {
        list += part
        const lines = list.slice(leadingMarkers(list).length)
        const complete = lines.slice(0, lines.lastIndexOf("\n") + 1)
        if (!complete || isWorksList(complete, works)) continue
        ready.push(...splitSentences(list))
        list = ""
      } else ready.push(part)
    }
    release(ready)
  }

  const endsInWorks = () => {
    const rest = list + held
    return hasVisibleText(shown) && isWorksList(withoutOpenMarker(rest.slice(leadingMarkers(rest).length)), works)
  }

  return {
    get shown() {
      return shown
    },
    /** The list of works at the end that was not shown, when only it tells which were used. */
    get leftOut() {
      return leftOut
    },
    /** A list of works has begun, below its heading: the answer itself is whole. */
    get endsInWorks() {
      return endsInWorks() && /\n\s*\S/.test((list + held).trimStart())
    },
    /** The text so far ends inside a marker. */
    get inMarker() {
      return marker !== ""
    },
    /** The numbers of the works that the shown sentences mark. */
    marked: marked as ReadonlySet<number>,
    push(token: string) {
      const checked = checkQuotes(marker + token, passagesOf)
      held += checked.text
      marker = checked.open
      if (!hasVisibleText(withoutMarkers(held))) return
      start()
      const parts = splitSentences(held)
      held = isWhole(parts.at(-1) ?? "") ? "" : (parts.pop() ?? "")
      pass(parts)
    },
    /** The reply is complete: show what is left of it. */
    finish() {
      held += checkQuotes(marker, passagesOf, true).text
      const rest = withoutOpenMarker(list + held)
      if (endsInWorks()) {
        // As in `release`: a marker in front belongs to the sentence before the list.
        const lead = leadingMarkers(rest)
        if (!lastReplaced) markedWorks(lead).forEach((n) => marked.add(n))
        // Beside marked sentences it could only add works that none of them uses.
        if (marked.size === 0) {
          leftOut += rest.slice(lead.length)
          markedWorks(leftOut).forEach((n) => marked.add(n))
        }
      } else if (hasVisibleText(rest)) release(splitSentences(rest))
      list = held = marker = ""
    },
    /** Forget the sentence that never ended. */
    dropUnfinished() {
      list = held = marker = ""
    },
    /** A break of our own, shown as it is. */
    say: show,
  }
}
