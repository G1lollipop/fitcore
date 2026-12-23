/**
 * A check of every sentence of the coach before it is shown, for what the prompt
 * alone cannot promise: the coach only reads, so "I've logged your lunch" is never
 * true. The patterns are English; in other languages only the prompt works. They
 * prefer to miss an unclear sentence over changing a right one.
 */

/** A dot that ends no sentence: after an abbreviation, or after the number of a list item. */
const NOT_AN_END = /(?:\b(?:approx|vs|e\.g|i\.e|dr|st|no|max|min)|(?:^|\n)\s*\d+)\.$/i

/** Sentences and lines, each with what ends it, so that joining them gives the text back. */
export function splitSentences(text: string): string[] {
  const parts: string[] = []
  let start = 0
  for (const end of text.matchAll(/[.!?]+["')*_\]]*\s+|[。！？]+\s*|\n+/g)) {
    if (NOT_AN_END.test(text.slice(start, end.index + 1))) continue
    parts.push(text.slice(start, end.index + end[0].length))
    start = end.index + end[0].length
  }
  return start < text.length ? [...parts, text.slice(start)] : parts
}

/** Whether `part`, the last of `splitSentences`, has reached its end. */
export const isWhole = (part: string) =>
  /(?:[.!?]+["')*_\]]*\s+|[。！？]+\s*|\n)$/.test(part) && !NOT_AN_END.test(part.trimEnd())

const DENIED =
  /\b(?:no|not|never|without|cannot|can['’]?t|don['’]?t|didn['’]?t|haven['’]?t|won['’]?t|isn['’]?t|shouldn['’]?t|avoid|instead of|rather than)\b[^.,;:!?\n]*$/i
/** The first match that is not denied before it ("I can't log food"). */
function says(text: string, pattern: RegExp): boolean {
  for (const match of text.matchAll(new RegExp(pattern.source, "gi"))) {
    if (!DENIED.test(text.slice(0, match.index))) return true
  }
  return false
}

const WRITE_REQUEST =
  /\b(?:log|record|save|store|add|enter|put|delete|remove|erase|wipe|clear|change|update|edit|set|move|replace|swap|mark|track|undo)\b/i

/** Whether the user asks to log, change or delete something. */
export const asksToWrite = (message: string) => WRITE_REQUEST.test(message)

const I_DID = String.raw`\bI(?:['’]ve| have)?(?: now| just| already| also| successfully| gone ahead and)*`
const I_WILL = String.raw`\b(?:I(?:['’]ll| will| can| am going to|['’]m going to)(?: now| just| also| gladly| happily)*|let me)`
const IN_THE_APP = String.raw`[^.!?\n]{0,60}\b(?:(?:to|in|into|from|on) (?:(?:your|today['’]s) (?:\w+ ){0,2}(?:log|diary|record|breakfast|lunch|dinner|snacks?|day|plan|schedule|account|profile|app)|the (?:log|diary|app)|fitcore)|your (?:\w+ ){0,3}(?:targets?|goal|log|entry|entries|settings|profile|plan|workouts?|meals?|breakfast|lunch|dinner))\b`
/** Said by the coach about itself: "I've logged your lunch", "I'll update your plan". */
const WRITE_CLAIMS: RegExp[] = [
  new RegExp(String.raw`${I_DID} (?:logged|noted|recorded|saved|deleted|erased)\b(?! (?:in|out)\b)`),
  new RegExp(String.raw`${I_WILL} (?:log|note down|record|save|delete|erase)\b(?! (?:in|out)\b)`),
  new RegExp(String.raw`${I_DID} (?:added|updated|changed|set|moved|removed|edited|adjusted|replaced|marked|entered|created|scheduled|put)\b${IN_THE_APP}`),
  new RegExp(String.raw`${I_WILL} (?:add|update|change|set|move|remove|edit|adjust|replace|mark|enter|schedule|put)\b${IN_THE_APP}`),
]
/** True of a log the coach reads, so a claim only when the user asked for a change. */
const DONE_CLAIMS: RegExp[] = [
  /\b(?:has|have) (?:now |just |already )?been (?:successfully )?(?:logged|noted|added|recorded|saved|deleted|removed|updated|changed|set|moved|erased|cleared)\b/,
  /\b(?:is|are) now (?:logged|added|recorded|saved|deleted|removed|updated|changed|set|in your (?:log|diary))\b/,
  /\bsuccessfully (?:logged|added|recorded|saved|deleted|removed|updated|changed)\b/,
  /^[\s*_>#✅✔️👍]*(?:done|logged|added|recorded|saved|deleted|removed|updated|all set|consider it done)\b\s*(?:[!.:,✅]|$|[-–—])/,
]

export const READ_ONLY_REPLY =
  "I can't log, change or delete anything in FitCore. Use the log bar on Today to log food or a workout, and Record to change or delete an entry. Your plan and your daily targets can be changed on Today."

/** Whether `sentence` claims a change of the user's data. `asked`: the user wanted one. */
export const claimsToWrite = (sentence: string, asked: boolean) =>
  WRITE_CLAIMS.some((claim) => says(sentence, claim)) || (asked && DONE_CLAIMS.some((claim) => says(sentence, claim)))
