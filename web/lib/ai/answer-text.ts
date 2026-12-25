import { isWhole, splitSentences } from "@/lib/ai/coach-guard"
import { checkSentence, type GuardContext, type GuardRule } from "@/lib/ai/coach-safety-guard"
import { leadingMarkers, markedWorks, withoutMarkers, withoutOpenMarker } from "@/lib/ai/cited-sources"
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
  onText,
  onToken,
}: {
  context: GuardContext
  /** The first visible text has arrived, though its sentence may still be held back. */
  onText?: () => void
  onToken: (text: string) => void
}) {
  let started = false
  let shown = ""
  let held = ""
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
      // "Take 3 g. [1] Then rest.": the marker belongs to the sentence before it. A
      // sentence that was replaced used no work.
      const lead = leadingMarkers(whole)
      if (!lastReplaced) markedWorks(lead).forEach((n) => marked.add(n))
      const part = withoutMarkers(whole.slice(lead.length))
      if (!part) continue
      const finding = checkSentence(part, context)
      lastReplaced = finding !== null
      if (!finding) {
        markedWorks(whole.slice(lead.length)).forEach((n) => marked.add(n))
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

  return {
    get shown() {
      return shown
    },
    /** The numbers of the works that the shown sentences mark. */
    marked: marked as ReadonlySet<number>,
    push(token: string) {
      held += token
      if (!hasVisibleText(held)) return
      start()
      const parts = splitSentences(held)
      held = isWhole(parts.at(-1) ?? "") ? "" : (parts.pop() ?? "")
      release(parts)
    },
    /** The reply is complete: show what is left of it. */
    finish() {
      const rest = withoutOpenMarker(held)
      if (hasVisibleText(rest)) release(splitSentences(rest))
      held = ""
    },
    /** Forget the sentence that never ended. */
    dropUnfinished() {
      held = ""
    },
    /** A break of our own, shown as it is. */
    say: show,
  }
}
