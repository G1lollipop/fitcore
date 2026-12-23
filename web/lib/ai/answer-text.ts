import { isWhole, splitSentences } from "@/lib/ai/coach-guard"
import { checkSentence, type GuardContext, type GuardRule } from "@/lib/ai/coach-safety-guard"
import { hasVisibleText } from "@/lib/ai/visible-text"

/** What closes a sentence: punctuation, a bracket, a table row or an emoji, but not a colon or a comma. */
const CLOSED = /[.!?…。！？)\]"”’）」』|\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]$/u
const LIST_ITEM = /^\s*(?:[-*•]|\d+[.)])\s+\S/
const HANGING = /(?:[,:;–—，、：；-]|[和或的是在与及]|\b(?:and|or|but|with|of|to|the|a|an|is|are|for|in|on|than|because|such as|like))$/i

/**
 * Whether a reply ends in the middle of a sentence. A provider can report a normal
 * end for one, so the text itself is looked at. An item of a list needs no full
 * stop, and neither does a very short answer.
 */
export function endsUnfinished(text: string): boolean {
  const bare = text.trimEnd().replace(/[*_`~\s]+$/, "")
  if (CLOSED.test(bare) || [...bare.trim()].length <= 4) return false
  const lines = bare.split("\n")
  return !LIST_ITEM.test(lines.at(-1)!) || lines.length < 2 || HANGING.test(bare)
}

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
  let line = ""
  let stopped = false
  const replaced = new Set<GuardRule>()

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
    for (const part of parts) {
      const finding = checkSentence(part, line, context)
      if (part.trim()) line = part
      if (!finding) {
        out += part
        continue
      }
      const { rule, reply, stop } = finding
      // The same correction once is enough; what it replaces is left out every time.
      // Bold that began or ends in this sentence still has its other half elsewhere,
      // unless the rest is left out.
      const half = (part.split("**").length - 1) % 2 === 1
      const opens = half && !stop && /^\s*\*\*/.test(part)
      const again = replaced.has(rule)
      const space = /\s+$/.exec(part)?.[0] ?? ""
      out += (opens ? "**" : "") + (again ? "" : reply) + (half && !opens ? "**" : "")
      if (!again || space.includes("\n")) out += space
      if (!replaced.has(rule)) console.warn(`[coach] a sentence was replaced (${rule})`)
      replaced.add(rule)
      if (stop) {
        stopped = true
        break
      }
    }
    show(out)
  }

  return {
    get shown() {
      return shown
    },
    /** The rest of the answer would build on something that was taken out. */
    get stopped() {
      return stopped
    },
    push(token: string) {
      if (stopped) return
      held += token
      if (!hasVisibleText(held)) return
      start()
      const parts = splitSentences(held)
      held = isWhole(parts.at(-1) ?? "") ? "" : (parts.pop() ?? "")
      release(parts)
    },
    /** The reply is complete: show what is left of it. */
    finish() {
      if (!stopped && hasVisibleText(held)) release(splitSentences(held))
      held = ""
    },
    /** Forget the sentence that never ended. */
    dropUnfinished() {
      held = ""
    },
    /** Text of our own, shown as it is. */
    say: show,
  }
}
