import { claimsToWrite, isWhole, READ_ONLY_REPLY, splitSentences } from "@/lib/ai/coach-guard"
import { hasVisibleText } from "@/lib/ai/visible-text"

/**
 * The answer on its way to the user. It shows whole sentences only, each checked
 * before it is shown, because a word that is on the screen cannot be taken back.
 */
export function createAnswerText(asksToWrite: boolean, onToken: (text: string) => void) {
  let shown = ""
  let held = ""
  let corrected = false

  const release = (sentences: string[]) => {
    let out = ""
    for (const sentence of sentences) {
      if (!claimsToWrite(sentence, asksToWrite)) {
        out += sentence
        continue
      }
      console.warn("[coach] replaced a false claim to have changed data")
      // Said once; every further claim is only left out.
      if (!corrected) out += READ_ONLY_REPLY + (/\s+$/.exec(sentence)?.[0] ?? "")
      corrected = true
    }
    if (!out) return
    shown += out
    onToken(out)
  }

  return {
    get shown() {
      return shown
    },
    push(token: string) {
      held += token
      if (!hasVisibleText(held)) return
      const sentences = splitSentences(held)
      held = isWhole(sentences.at(-1) ?? "") ? "" : (sentences.pop() ?? "")
      release(sentences)
    },
    /** The reply has ended: show what is left of it, or forget it when nothing in it can be seen. */
    finish() {
      if (hasVisibleText(held)) release(splitSentences(held))
      held = ""
    },
  }
}
