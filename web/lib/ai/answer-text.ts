import { claimsToWrite, isWhole, readOnlyReply, splitSentences, type AskedToWrite } from "@/lib/ai/coach-guard"
import { hasVisibleText } from "@/lib/ai/visible-text"

/**
 * The answer on its way to the user. Text goes out as it comes. Only when the user
 * asked for a change (`asked`) does it show whole sentences, each looked at
 * before: a false "I've logged it" that is on the screen cannot be taken back.
 */
export function createAnswerText({
  asked,
  onText,
  onToken,
}: {
  asked: AskedToWrite
  /** The first visible text has arrived, though its sentence may still be held back. */
  onText?: () => void
  onToken: (text: string) => void
}) {
  let shown = ""
  let held = ""
  let started = false
  let corrected = false

  const show = (text: string) => {
    if (!text) return
    shown += text
    onToken(text)
  }

  const correct = (sentence: string): string => {
    console.warn("[coach] replaced a false claim to have changed data")
    // Said once; every further claim is only left out.
    const reply = corrected ? "" : readOnlyReply(sentence)
    corrected = true
    // Bold that began or ends in this sentence still has its other half elsewhere.
    const half = (sentence.split("**").length - 1) % 2 === 1
    const opens = half && /^\s*\*\*/.test(sentence)
    return (opens ? "**" : "") + reply + (half && !opens ? "**" : "") + (/\s+$/.exec(sentence)?.[0] ?? "")
  }

  const release = (sentences: string[]) =>
    show(sentences.map((sentence) => (claimsToWrite(sentence, asked) ? correct(sentence) : sentence)).join(""))

  return {
    get shown() {
      return shown
    },
    push(token: string) {
      held += token
      if (!started && !hasVisibleText(held)) return
      if (!started) onText?.()
      started = true
      if (!asked) {
        show(held)
        held = ""
        return
      }
      const sentences = splitSentences(held)
      held = isWhole(sentences.at(-1) ?? "") ? "" : (sentences.pop() ?? "")
      release(sentences)
    },
    /** The reply has ended: show what is left of it, or forget it when nothing of it can be seen. */
    finish() {
      if (started) release(splitSentences(held))
      held = ""
      started = false
    },
  }
}
